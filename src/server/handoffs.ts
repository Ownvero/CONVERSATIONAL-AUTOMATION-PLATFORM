import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { type Action, type Ctx, fail, hash, seal, unseal } from './core'
import { safeFetch } from './safe'

const common = {
  integrationId: z.uuid(),
  requestId: z.uuid(),
  approved: z.literal(true),
  contactId: z.uuid(),
  updatedAt: z.iso.datetime(),
}
const title = z.string().trim().min(1).max(180)
const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('ownvero_sign'), templateId: z.uuid(), title }),
  z.strictObject({
    ...common,
    kind: z.literal('service'),
    customer: z.uuid(),
    title,
    summary: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({ ...common, kind: z.literal('workforce') }),
])
type Request = z.infer<typeof requestSchema>
type Person = { id: string; name: string; email: string; company: string | null; updated_at: Date }
type Item = { kind: Request['kind']; url: string; secret: string; options: { agentId?: string } }
type Handoff = {
  id: string
  ciphertext: string
  approved_by: string
  contact_id: string
  created_at: Date
  status: string
  remote_id: string | null
}

async function contact(c: Ctx, id: string) {
  const [p] = await c.q<Person>(
    "select id,name,email,fields->>'company' company,updated_at from contacts where id=$1 and not suppressed for share",
    [id]
  )
  return p
}
function eligible(p: Person | undefined, input: Request) {
  return !!p && p.updated_at.toISOString() === input.updatedAt
}
async function load(c: Ctx, id: string) {
  const [record] = await c.q<Handoff & Item>(
    `select h.*,i.kind,i.url,i.secret,i.options from integration_handoffs h
     join integrations i on (h.workspace_id,h.integration_id)=(i.workspace_id,i.id)
     where h.id=$1 and h.version=1 for update of h for share of i`,
    [id]
  )
  return record
}

export const handoffs: Record<string, Action> = {
  'integrations/people': {
    role: 'admin',
    read: true,
    run: async (c, b) =>
      c.q(
        `select id,name,email,fields->>'company' company,updated_at from contacts
       where not suppressed and (strpos(lower(name),lower($1))>0 or strpos(lower(email),lower($1))>0)
       order by created_at desc,id limit 12`,
        [z.string().trim().min(2).max(120).parse(b.q)]
      ),
  },
  'integrations/handoff': {
    role: 'admin',
    run: async (c, b) => {
      if (c.demo || !c.uid) fail('Handoffs need a signed-in administrator in a live workspace.', 403)
      const input = requestSchema.parse(b)
      const [item] = await c.q('select id from integrations where id=$1 and kind=$2 for share', [
        input.integrationId,
        input.kind,
      ])
      if (!item) fail('Connection unavailable.', 404)
      const p = await contact(c, input.contactId)
      if (!eligible(p, input)) fail('Contact changed or unavailable. Review the request again.', 409)
      if (input.kind === 'ownvero_sign') {
        title.parse(p.name)
        z.email().parse(p.email)
      }
      if (input.kind === 'workforce') {
        if (p.email) z.email().max(254).parse(p.email)
        if (p.company) title.parse(p.company)
      }
      const body = JSON.stringify({ input, personDigest: hash(JSON.stringify(p)) })
      const fingerprint = hash(body)
      const [created] = await c.q(
        `insert into integration_handoffs(integration_id,request_id,contact_id,approved_by,fingerprint,ciphertext)
         values($1,$2,$3,$4,$5,$6) on conflict do nothing returning id,status`,
        [input.integrationId, input.requestId, input.contactId, c.uid, fingerprint, seal(body)]
      )
      if (!created) {
        const [prior] = await c.q(
          'select id,status from integration_handoffs where integration_id=$1 and request_id=$2 and fingerprint=$3 and approved_by=$4',
          [input.integrationId, input.requestId, fingerprint, c.uid]
        )
        if (!prior) fail('That request ID belongs to a different handoff.', 409)
        return prior
      }
      await c.job('integration', { handoffId: created.id }, 'handoff:' + created.id)
      await c.emit('audit.handoff_approved', { id: created.id, kind: input.kind })
      return created
    },
  },
  'integrations/check': {
    role: 'admin',
    run: async (c, b) =>
      reconcile(c, z.uuid().parse(b.id), safeFetch, z.uuid().optional().parse(b.envelopeId)),
  },
  'integrations/review': {
    role: 'admin',
    run: async (c, b) => {
      if (c.demo) fail('Review requires a live workspace.', 403)
      const [result] = await c.q(
        `update integration_handoffs set reviewed_by=$3 where id=$1 and result_digest=$2
         and remote_state='TASK_STATE_COMPLETED' and reviewed_by is null returning id`,
        [z.uuid().parse(b.id), z.string().length(64).parse(b.digest), c.uid]
      )
      if (!result) fail('The result changed or was already reviewed. Check it again.', 409)
      await c.emit('audit.handoff_reviewed', result)
      return result
    },
  },
}

function request(item: Item, id: string, input: Request, p: Person) {
  const secret = unseal(item.secret)
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Idempotency-Key': id }
  const base = new URL(item.url).origin
  let url: string, body: string
  if (input.kind === 'ownvero_sign') {
    url = base + '/api/v1/templates/' + input.templateId + '/envelopes'
    headers.Authorization = 'Bearer ' + secret
    body = JSON.stringify({
      title: input.title,
      signers: [{ name: p.name, email: p.email }],
      metadata: { ownveroRequest: id },
    })
  } else if (input.kind === 'service') {
    url = base + '/api/v1/commands'
    headers.Authorization = 'Bearer ' + secret
    body = JSON.stringify({
      op: 'create',
      subject: input.title,
      body: input.summary,
      channel: 'api',
      customer: input.customer,
    })
  } else {
    // The service principal may submit only signed tasks. Bind the admin's
    // approved CRM agent, connector and projection outside any model input.
    url = base + '/api/webhook'
    const { token, signingKey } = JSON.parse(secret)
    headers.Authorization = 'Bearer ' + token
    body = JSON.stringify({
      type: 'run',
      id: item.options.agentId,
      channel: 'hubspot',
      key: id,
      input: {
        results: [
          { id: p.id, archived: false, properties: { email: p.email || null, company: p.company || null } },
        ],
      },
    })
    const ts = String(Math.floor(Date.now() / 1000))
    headers['X-OV-Timestamp'] = ts
    headers['X-OV-Signature'] = createHmac('sha256', signingKey)
      .update(ts + '.' + body)
      .digest('hex')
  }
  return { url, opts: { method: 'POST', headers, body } }
}

const envelope = (id: string) =>
  z.object({
    object: z.literal('envelope'),
    id: z.uuid(),
    metadata: z.object({ ownveroRequest: z.literal(id) }),
    status: z.enum(['draft', 'sent', 'completed', 'declined', 'voided']),
  })

export async function dispatchHandoff(c: Ctx, id: string, send = safeFetch) {
  if (c.demo) return
  const row = await load(c, id)
  if (!row || row.status !== 'queued') return
  const finish = async (status: string, remoteId?: string) => {
    await c.q(
      "update integration_handoffs set status=$2,remote_id=$3,ciphertext='',checked_at=clock_timestamp() where id=$1",
      [id, status, remoteId]
    )
    await c.emit('outbox.handoff', { id, status })
  }
  // Ownvero Sign deduplicates a request for 24 hours. Never replay a stalled
  // reservation beyond the shortest supported retention window.
  if (Date.now() - row.created_at.getTime() > 23 * 3600000) return finish('uncertain')
  const approved = JSON.parse(unseal(row.ciphertext))
  const input = requestSchema.parse(approved.input)
  const p = await contact(c, row.contact_id)
  const [admin] = await c.q(
    "select user_id from members where user_id=$1 and role in ('owner','admin') for share nowait",
    [row.approved_by]
  )
  if (
    !admin ||
    !eligible(p, input) ||
    hash(JSON.stringify(p)) !== approved.personDigest ||
    input.kind !== row.kind
  )
    return finish('cancelled')
  const { url, opts } = request(row, id, input, p)
  let remote: string
  try {
    const r = await send(url, opts)
    if ([400, 401, 403, 404, 422].includes(r.status)) return finish('rejected')
    if (![200, 201].includes(r.status)) return finish('uncertain')
    const data: unknown = JSON.parse(r.body)
    remote =
      row.kind === 'ownvero_sign'
        ? envelope(id).parse(data).id
        : row.kind === 'service'
          ? z.object({ id: z.uuid() }).parse(data).id
          : z.object({ ok: z.literal(true), result: z.object({ id: z.uuid() }) }).parse(data).result.id
  } catch {
    return finish('uncertain')
  }
  await finish('accepted', remote)
}

const task = z.object({
  id: z.uuid(),
  status: z.object({
    state: z.enum([
      'TASK_STATE_SUBMITTED',
      'TASK_STATE_WORKING',
      'TASK_STATE_AUTH_REQUIRED',
      'TASK_STATE_COMPLETED',
      'TASK_STATE_FAILED',
      'TASK_STATE_CANCELED',
    ]),
  }),
  artifacts: z
    .array(
      z.object({
        parts: z
          .array(
            z.object({
              data: z.object({
                title: z.string().max(240),
                body: z.string().max(2400),
                evidence: z.array(z.string().max(512)).max(101),
              }),
            })
          )
          .length(1),
      })
    )
    .max(1),
})
const ticket = z.object({
  ticket: z.object({ id: z.uuid(), status: z.enum(['open', 'pending', 'snoozed', 'resolved']) }),
  commitments: z.array(z.object({ completed_at: z.string().nullable(), overdue: z.boolean() })),
})
export async function reconcile(c: Ctx, id: string, send = safeFetch, envelopeId?: string) {
  if (c.demo) fail('Checks require a live workspace.', 403)
  const row = await load(c, id)
  // An operator can supply a candidate envelope when a POST timed out. A
  // read can only bind it after matching both the ID and the request metadata.
  if (envelopeId && (row?.status !== 'uncertain' || row.kind !== 'ownvero_sign' || row.remote_id))
    fail('Only an uncertain Ownvero Sign draft can be linked.', 409)
  const remoteId = envelopeId || row?.remote_id
  if (!remoteId || (!envelopeId && row.status !== 'accepted')) fail('No accepted handoff found.', 404)
  const token = unseal(row.secret)
  const path =
    row.kind === 'ownvero_sign'
      ? '/api/v1/envelopes/'
      : row.kind === 'workforce'
        ? '/api/tasks/'
        : '/api/v1/ticket?id='
  const result = await send(new URL(row.url).origin + path + remoteId, {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + (row.kind === 'workforce' ? JSON.parse(token).token : token) },
  })
  if (result.status !== 200) fail('Check the connection and the remote record permissions.', 502)
  let status: string, review, commitments
  try {
    const data: unknown = JSON.parse(result.body)
    if (row.kind === 'ownvero_sign') {
      const record = envelope(id).parse(data)
      if (record.id !== remoteId) throw Error()
      status = record.status
      if (status === 'completed')
        z.object({ completedAt: z.iso.datetime(), files: z.object({ signed: z.string().min(1) }) }).parse(
          data
        )
    } else if (row.kind === 'workforce') {
      const record = task.parse(data)
      if (record.id !== remoteId) throw Error()
      status = record.status.state
      if (status === 'TASK_STATE_COMPLETED') review = record.artifacts[0]?.parts[0].data
    } else {
      const record = ticket.parse(data)
      if (record.ticket.id !== remoteId) throw Error()
      status = record.ticket.status
      commitments = {
        open: record.commitments.filter((x) => !x.completed_at).length,
        overdue: record.commitments.filter((x) => x.overdue).length,
      }
    }
  } catch {
    fail('Could not confirm the remote record. Check the provider directly.', 502)
  }
  const digest = review ? hash(JSON.stringify(review)) : null
  const [saved] = await c.q(
    `update integration_handoffs set remote_id=$4,status='accepted',remote_state=$2,checked_at=clock_timestamp(),result_digest=$3,
    reviewed_by=case when result_digest=$3 then reviewed_by end where id=$1 returning reviewed_by is not null reviewed`,
    [id, status, digest, remoteId]
  )
  await c.emit(envelopeId ? 'audit.handoff_recovered' : 'audit.handoff_checked', { id, status })
  return { status, review, digest, commitments, reviewed: saved.reviewed }
}
