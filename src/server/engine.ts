import { studioActions } from './studio'
import { z } from 'zod'
import { graphSchema, matches, validateGraph, type Block, type Graph, type Data } from '../shared/graph'
import { type Action, type Ctx, fail, hash, id } from './core'
import { secureURL } from './safe'
import {
  consume,
  control,
  lockRun,
  start,
  tick,
  versionOf,
  type FlowEvent,
  type Version,
} from './engine-runtime'

export { dead, mergeRuns, pauseConversation } from './engine-runtime'
export type { FlowEvent } from './engine-runtime'

type Flow = {
  id: string
  version: number
  revision: number
  status: 'draft' | 'live' | 'paused'
  draft: Graph
}
const triggerData = (g: Graph) => g.nodes.find((n) => n.type === 'trigger')!.data
const uuid = z.uuid().transform((v) => v.toLowerCase())
const identity = z.strictObject({ id: uuid })
const revision = z.number().int().positive()
const live = ` from flow_versions v
  join flows f on f.workspace_id=v.workspace_id and f.id=v.flow_id and f.version=v.version
  where f.workspace_id=$1 and f.status='live'`
const active = 'select v.flow_id,v.version,v.graph,v.bindings,f.policy' + live

async function recipient(c: Ctx, e: FlowEvent) {
  const [contact] = await c.q('select * from contacts where workspace_id=$1 and id=$2', [c.wid, e.contactId])
  if (!contact) fail('Contact not found', 404)
  if (!e.identityId) {
    if (e.conversationId) fail('Provide a matching identity')
    return { contact, blocked: false }
  }
  const [address] = await c.q(
    `select i.channel,i.consent,v.id,v.human from identities i
   left join conversations v on v.workspace_id=i.workspace_id and v.identity_id=i.id
   where i.workspace_id=$1 and i.id=$2 and i.contact_id=$3`,
    [c.wid, e.identityId, e.contactId]
  )
  if (
    !address ||
    (e.channel && address.channel !== e.channel) ||
    (e.conversationId && address.id !== e.conversationId)
  )
    fail('Identity does not match the contact and conversation', 400)
  e.channel = address.channel
  e.conversationId = address.id || undefined
  return {
    contact,
    blocked: !!(address.human || contact.suppressed || address.consent === 'revoked'),
  }
}

const flowPolicySchema = z
  .strictObject({
    collisionPolicy: z
      .enum(['allow_parallel', 'skip_if_active', 'cancel_previous'])
      .default('allow_parallel'),
    maxRunsPerContactHour: z.number().int().min(1).max(1000).default(200),
    maxActiveRunsPerContact: z.number().int().min(1).max(100).default(25),
    cooldownSeconds: z.number().int().min(0).max(86400).default(0),
  })
  .partial()

type FlowPolicy = z.infer<typeof flowPolicySchema>

// Locking existing runs alone leaves the first two concurrent events free
// to start together. Serialize admission per contact, including empty sets.
// Use a separate statement before counting so READ COMMITTED gets a fresh
// snapshot after any wait. Lock before consume() and its row locks.
async function lockAdmission(c: Ctx, contactId: string) {
  await c.q('select pg_advisory_xact_lock(hashtextextended($1,2))', [c.wid + ':' + contactId])
}
async function checkExecutionPolicy(
  c: Ctx,
  flowId: string,
  contactId: string,
  policy: FlowPolicy = {}
): Promise<boolean> {
  const collision = policy.collisionPolicy || 'allow_parallel'
  const maxHour = policy.maxRunsPerContactHour ?? 200
  const maxActive = policy.maxActiveRunsPerContact ?? 25
  const cooldown = policy.cooldownSeconds ?? 0

  if (cooldown > 0) {
    const [recent] = await c.q(
      `select 1 from flow_runs where workspace_id=$1 and flow_id=$2 and contact_id=$3
       and created_at > clock_timestamp() - make_interval(secs => $4) limit 1`,
      [c.wid, flowId, contactId, cooldown]
    )
    if (recent) {
      await c.emit('flow.collision', { flowId, contactId, reason: 'cooldown' })
      return false
    }
  }

  const [{ hourly }] = await c.q(
    `select count(*)::int as hourly from flow_runs
     where workspace_id=$1 and flow_id=$2 and contact_id=$3 and created_at > clock_timestamp() - interval '1 hour'`,
    [c.wid, flowId, contactId]
  )
  if (hourly >= maxHour) {
    await c.emit('flow.collision', { flowId, contactId, reason: 'rate_limit', limit: maxHour })
    return false
  }

  const activeRuns = await c.q<{ status: string }>(
    `select status from flow_runs where workspace_id=$1 and flow_id=$2 and contact_id=$3
     and status in ('running','waiting','sleeping','paused') order by id for update`,
    [c.wid, flowId, contactId]
  )
  if (activeRuns.length > 0) {
    // Do not cancel outstanding approval decisions or an operator pause.
    if (
      collision === 'skip_if_active' ||
      (collision === 'cancel_previous' && activeRuns.some((r) => r.status === 'paused'))
    ) {
      await c.emit('flow.collision', { flowId, contactId, reason: 'active_run' })
      return false
    }
    if (collision === 'cancel_previous') {
      await c.q(
        `update flow_runs set status='cancelled',due_at=null,prior_status=null,pause_reason=null,ticket=ticket+1,updated_at=clock_timestamp()
         where workspace_id=$1 and flow_id=$2 and contact_id=$3 and status in ('running','waiting','sleeping')`,
        [c.wid, flowId, contactId]
      )
    } else if (activeRuns.length >= maxActive) {
      await c.emit('flow.collision', { flowId, contactId, reason: 'max_active', limit: maxActive })
      return false
    }
  }
  return true
}

// A guided rule may own new starts while an existing workflow is waiting
// for the same identity. Return true when delivery to a separate rule must
// be suppressed (a duplicate, a restriction or a consumed reply).
export async function trigger(c: Ctx, input: FlowEvent, skipNew = false): Promise<boolean> {
  if (['schedule', 'subflow'].includes(input.type)) fail('This trigger is internal')
  const e = { ...input }
  const { contact, blocked } = await recipient(c, e)
  if (blocked) return true
  const correlation = hash(JSON.stringify([c.wid, e.type, e.contactId, e.identityId, e.eventId]))
  const [receipt] = await c.q(
    `insert into flow_receipts(contact_id,fingerprint) values($1,$2)
    on conflict(workspace_id,fingerprint) do nothing returning id`,
    [e.contactId, correlation]
  )
  if (!receipt) return true
  // Lock definitions before waits, in the same order as pause and resume.
  // Large canvas payloads stay in Postgres until a matching job executes.
  const versions = await c.q<{ flow_id: string; version: number; entry: Block; policy: FlowPolicy }>(
    `select v.flow_id,v.version,f.policy,
      jsonb_path_query_first(v.graph,'$.nodes[*] ? (@.type == "trigger")') entry
     ${live} order by f.id for share of f`,
    [c.wid]
  )
  await lockAdmission(c, contact.id)
  const handled = await consume(c, e)
  if (skipNew) return handled.size > 0
  for (const v of versions) {
    if (!handled.has(v.flow_id) && matches(v.entry.data, e)) {
      if (await checkExecutionPolicy(c, v.flow_id, contact.id, v.policy || {})) {
        await start(c, v, e, contact, correlation)
      }
    }
  }
  return handled.size > 0
}

const byId = `select f.id,f.name,f.revision,f.version,f.status,f.draft,f.policy,f.updated_at,
   totals.runs,totals.completed,experiments.results experiments from flows f
   cross join lateral (
     select coalesce(jsonb_agg(x order by x.version desc,x.node_id),'[]'::jsonb) results from (
       select version,node_id,count(*) filter(where port='a')::int a,count(*) filter(where port='b')::int b
       from flow_steps where workspace_id=f.workspace_id and flow_id=f.id and kind='split' and port in ('a','b')
       group by version,node_id order by version desc,node_id limit 100
     ) x
   ) experiments
   cross join lateral (
     select count(*)::int runs,count(*) filter(where status='completed')::int completed
     from flow_runs r where r.workspace_id=f.workspace_id and r.flow_id=f.id
   ) totals where f.workspace_id=$1`

async function get(c: Ctx, flowId: string) {
  const [row] = await c.q(byId + ' and f.id=$2', [c.wid, flowId])
  if (!row) fail('Automation not found', 404)
  return row
}
async function lock(c: Ctx, flowId: string) {
  const [row] = await c.q<Flow>('select * from flows where workspace_id=$1 and id=$2 for update', [
    c.wid,
    flowId,
  ])
  if (!row) fail('Automation not found', 404)
  return row
}
const stale = 'This draft changed in another session. Reload before saving again.'
async function save(c: Ctx, input: unknown) {
  const p = z
    .strictObject({
      id: uuid.optional(),
      revision: revision.optional(),
      name: z.string().trim().min(1).max(140),
      draft: graphSchema,
      policy: flowPolicySchema.optional(),
    })
    .parse(input)
  if (Buffer.byteLength(JSON.stringify(p.draft)) > 512 * 1024) fail('Keep the workflow under 512 KiB')
  if (new Set(p.draft.nodes.map((n) => n.id)).size !== p.draft.nodes.length) fail('Block IDs must be unique')
  const [saved] = p.id
    ? await c.q(
        `update flows set name=$3,draft=$4,policy=coalesce($6,policy),revision=revision+1,updated_at=clock_timestamp()
     where workspace_id=$1 and id=$2 and revision=$5 returning id`,
        [c.wid, p.id, p.name, p.draft, p.revision || 0, p.policy ? JSON.stringify(p.policy) : null]
      )
    : await c.q('insert into flows(name,draft,policy) values($1,$2,$3) returning id', [
        p.name,
        p.draft,
        JSON.stringify(p.policy || {}),
      ])
  if (!saved) fail(stale, 409)
  await c.emit('flow.saved', { id: saved.id })
  return get(c, saved.id)
}

// Validate the exact versions a new caller will run. Each child version has
// already pinned its own descendants. Re-publishing a child changes no caller.
async function bind(c: Ctx, f: Pick<Flow,'id'|'draft'>) {
  const channel = triggerData(f.draft).channel || ''
  const rootEvent = triggerData(f.draft).event
  let budget = 500
  const bindings: Record<string, number> = Object.create(null)
  async function visit(graph: Graph, trail: string[], pinned?: Record<string, number>) {
    if (trail.length > 9) fail('Use at most eight nested workflow levels')
    for (const n of graph.nodes) {
      budget -= ['wait', 'delay', 'approval'].includes(n.type) ? 2 : 1
      if (budget < 0) fail('Combined workflow exceeds 500 transitions')
      const d = n.data
      if (['form', 'contact'].includes(rootEvent) && ['assign', 'message', 'notify', 'wait'].includes(n.type))
        fail('Contact and form events lack a verified conversation')
      if (n.type === 'http') secureURL(d.url)
      if (n.type === 'message') {
        if (d.media?.url) secureURL(d.media.url)
        for (const card of d.carousel || []) {
          if (card.image) secureURL(card.image)
          if (card.url) secureURL(card.url)
        }
        if (
          rootEvent === 'schedule' &&
          (!['telegram', 'sms', 'email', 'whatsapp'].includes(channel) ||
            (channel === 'whatsapp' && !d.template))
        )
          fail('Scheduled messages need email, SMS, Telegram or an approved WhatsApp template')
      }
      if (n.type === 'assign' && d.userId) {
        const [member] = await c.q(
          `select 1 from members where workspace_id=$1 and user_id=$2 and role<>'viewer'`,
          [c.wid, d.userId]
        )
        if (!member) fail('Choose a teammate with inbox access')
      }
      if (n.type === 'ai' && d.agentId) {
        const [agent] = await c.q(
          'select 1 from ai_agents where workspace_id=$1 and id=$2 and $3=any(tasks)',
          [c.wid, d.agentId, d.task === 'retrieve' ? 'knowledge' : d.task]
        )
        if (!agent) fail('Choose an agent configured for this task')
      }
      if (n.type !== 'subflow') continue
      if (trail.includes(d.flowId.toLowerCase())) fail('Nested workflows cannot call themselves')
      const nested = pinned
        ? await versionOf(c, d.flowId, pinned[n.id])
        : (await c.q<Version>(active + ' and f.id=$2', [c.wid, d.flowId]))[0]
      if (!nested || triggerData(nested.graph).event !== 'subflow')
        fail('Choose a published workflow with a subflow trigger')
      const childChannel = triggerData(nested.graph).channel
      if (childChannel && childChannel !== channel) fail('Nested workflow channel does not match the parent')
      if (!pinned) bindings[n.id] = nested.version
      await visit(nested.graph, [...trail, nested.flow_id], nested.bindings)
    }
  }
  await visit(f.draft, [f.id])
  return bindings
}

function nextScheduleDate(at: Date, recurrence?: string): Date | null {
  if (!recurrence || recurrence === 'none') return null
  const next = new Date(at.getTime())
  if (recurrence === 'daily') next.setUTCDate(next.getUTCDate() + 1)
  else if (recurrence === 'weekly') next.setUTCDate(next.getUTCDate() + 7)
  else if (recurrence === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1)
  else return null
  return next
}

async function schedule(c: Ctx, v: Version, cursor?: string, occurrence?: string) {
  const d = triggerData(v.graph)
  if (d.event !== 'schedule') return
  const due = occurrence ? new Date(occurrence) : new Date(d.at)
  await c.job(
    'flow.schedule',
    { flowId: v.flow_id, version: v.version, cursor, occurrence: due.toISOString() },
    'flow.schedule:' + id(),
    due
  )
}
async function scheduled(
  c: Ctx,
  b: { flowId: string; version: number; cursor?: string; occurrence?: string }
) {
  const [v] = await c.q<Version & { policy: FlowPolicy }>(
    active + ' and f.id=$2 and f.version=$3 for share of f',
    [c.wid, b.flowId, b.version]
  )
  if (!v) return
  const d = triggerData(v.graph)
  if (d.event !== 'schedule') return
  const runAt = b.occurrence ? new Date(b.occurrence) : new Date(d.at)
  if (runAt.getTime() > Date.now()) throw new Error('Schedule claimed too early')
  const suffix = b.occurrence && d.recurrence && d.recurrence !== 'none' ? ':' + runAt.toISOString() : ''
  const eventId = 'schedule:' + v.flow_id + ':' + v.version + suffix
  // Running a second page or resuming after a pause may scan some contacts
  // again. The unique per-run correlation prevents repeat starts.
  const [done] = await c.q(
    "select 1 from events where workspace_id=$1 and topic='flow.schedule.finished' and payload->>'eventId'=$2",
    [c.wid, eventId]
  )
  if (done) return
  const people = await c.q(
    `select p.*,a.identity_id,a.channel,a.conversation_id,a.human from contacts p
    left join lateral (
      select i.id identity_id,i.channel,v.id conversation_id,v.human from identities i
      left join conversations v on v.workspace_id=i.workspace_id and v.identity_id=i.id
      where i.workspace_id=p.workspace_id and i.contact_id=p.id and i.consent='granted' and coalesce(i.purposes->>'marketing',i.consent)='granted' and i.channel=$3
      order by i.last_inbound desc nulls last,i.id limit 1
    ) a on true
    where p.workspace_id=$1 and p.tags @> array[$2::text] and ($4::uuid is null or p.id>$4)
      and not p.suppressed and p.created_at<=$5 and ($3='' or a.identity_id is not null)
    order by p.id limit 100`,
    [c.wid, d.tag.trim(), d.channel || '', b.cursor || null, runAt]
  )
  for (const p of people) {
    if (p.human) continue
    const event: FlowEvent = {
      type: 'schedule',
      eventId,
      contactId: p.id,
      identityId: p.identity_id || undefined,
      channel: p.channel || undefined,
      conversationId: p.conversation_id || undefined,
    }
    const correlation = hash(eventId + ':' + p.id)
    await lockAdmission(c, p.id)
    // A duplicate page must never cancel the run that page already admitted.
    const [prior] = await c.q(
      'select id from flow_runs where workspace_id=$1 and flow_id=$2 and correlation=$3',
      [c.wid, v.flow_id, correlation]
    )
    if (!prior && (await checkExecutionPolicy(c, v.flow_id, p.id, v.policy)))
      await start(c, v, event, p, correlation)
  }
  if (people.length === 100) await schedule(c, v, people.at(-1).id, runAt.toISOString())
  else {
    await c.emit('flow.schedule.finished', { eventId })
    const next = nextScheduleDate(runAt, d.recurrence)
    if (next) await schedule(c, v, undefined, next.toISOString())
  }
}
// Remove message copies and derived values from ended runs. Retain the
// timestamps, references and branch counts for history until contact erasure.
export async function retire(c: Ctx, days: number): Promise<void> {
  if (!Number.isInteger(days) || days < 1) return
  const rows = await c.q(
    `with expired as (
    select id from flow_runs where workspace_id=$1 and updated_at<now()-$2::int*interval '1 day'
      and status in ('completed','failed','cancelled') and (event->>'type') is distinct from 'retired'
    order by updated_at,id limit 500 for update skip locked
  ) update flow_runs r set event='{"type":"retired"}'::jsonb,vars='{}'::jsonb,stack='[]'::jsonb
    from expired where r.workspace_id=$1 and r.id=expired.id returning r.id`,
    [c.wid, days]
  )
  if (rows.length === 500) await c.job('flow.retire', {}, 'flow.retire:' + id())
}

export async function handleJob(c: Ctx, kind: string, b: any) {
  if (kind === 'flow.retire') {
    const [workspace] = await c.q('select settings from workspaces where id=$1', [c.wid])
    return retire(c, Number(workspace.settings.retention))
  }
  if (kind === 'flow.schedule') return scheduled(c, b)
  if (kind === 'flow.step' || kind === 'flow.http') return tick(c, kind, b)
  throw new Error('Unknown workflow job')
}

// Resume an entire campaign-sized cohort in two set operations. Each
// continuation uses the same key and payload as the single-run outbox.
async function restart(c: Ctx, flowId: string) {
  await c.q(
    `update flow_runs r set pause_reason='human',updated_at=clock_timestamp()
    where r.workspace_id=$1 and r.flow_id=$2 and r.status='paused' and r.pause_reason='flow'
    and exists(select 1 from conversations v where v.workspace_id=r.workspace_id and v.identity_id=r.identity_id and v.human)`,
    [c.wid, flowId]
  )
  await c.q(
    `with resumed as (
    update flow_runs set status=prior_status,prior_status=null,pause_reason=null,ticket=ticket+1,updated_at=clock_timestamp()
    where workspace_id=$1 and flow_id=$2 and status='paused' and pause_reason='flow'
    returning id,ticket,case when event ? 'pendingMessageId' then clock_timestamp() else due_at end due_at
  ) insert into jobs(kind,payload,key,due_at)
    select 'flow.step',jsonb_build_object('id',id,'ticket',ticket),
      concat('flow:',id,':',ticket),coalesce(due_at,clock_timestamp())
    from resumed on conflict(workspace_id,key) do nothing`,
    [c.wid, flowId]
  )
}
async function publish(c: Ctx, input: unknown) {
  const p = identity.extend({ revision }).parse(input)
  const f = await lock(c, p.id)
  if (f.revision !== p.revision) fail(stale, 409)
  const errors = validateGraph(f.draft)
  if (errors.length) fail(errors[0].message)
  const data = triggerData(f.draft)
  if (data.event === 'schedule' && new Date(data.at).getTime() <= Date.now())
    fail('Choose a future schedule time')
  const bindings = await bind(c, f)
  const [v] = await c.q<Version>(
    `insert into flow_versions(flow_id,version,graph,bindings)
    values($1,$2,$3,$4) returning *`,
    [f.id, f.version + 1, f.draft, bindings]
  )
  await c.q(
    `update flows set version=$3,status='live',revision=revision+1,updated_at=clock_timestamp()
   where workspace_id=$1 and id=$2`,
    [c.wid, f.id, v.version]
  )
  if (f.status === 'paused') await restart(c, f.id)
  await schedule(c, v)
  await c.emit('flow.published', { id: f.id, version: v.version })
  return get(c, f.id)
}
async function changeStatus(c: Ctx, input: unknown) {
  const p = identity.extend({ status: z.enum(['live', 'paused']) }).parse(input)
  const f = await lock(c, p.id)
  if (!f.version) fail('Publish this automation first')
  if (f.status === p.status) return get(c, f.id)
  await c.q('update flows set status=$3,updated_at=clock_timestamp() where workspace_id=$1 and id=$2', [
    c.wid,
    f.id,
    p.status,
  ])
  if (p.status === 'paused') {
    await c.q(
      `update flow_runs set prior_status=status,status='paused',pause_reason='flow',ticket=ticket+1,updated_at=clock_timestamp()
     where workspace_id=$1 and flow_id=$2 and status in ('running','waiting','sleeping')`,
      [c.wid, f.id]
    )
  } else {
    await restart(c, f.id)
    await schedule(c, await versionOf(c, f.id, f.version))
  }
  await c.emit('flow.status', { id: f.id, status: p.status })
  return get(c, f.id)
}

async function webhook(c: Ctx, input: unknown) {
  const b = z
    .strictObject({
      name: z.string().trim().min(1).max(250),
      eventId: z.string().min(1).max(250),
      contactId: uuid,
      identityId: uuid.optional(),
      text: z.string().max(10000).optional(),
      meta: z.record(z.string(), z.json()).optional(),
    })
    .parse(input)
  if (Buffer.byteLength(JSON.stringify(b.meta || {})) > 32768) fail('Use 32 KiB or less of webhook metadata')
  await trigger(c, {
    type: 'webhook',
    eventId: hash(JSON.stringify([b.name, b.eventId])),
    contactId: b.contactId,
    identityId: b.identityId,
    text: b.text,
    meta: { ...b.meta, formId: undefined, mediaId: undefined, source: b.name },
  })
  return { ok: true }
}

const history = `from flow_runs r join contacts p on p.workspace_id=r.workspace_id and p.id=r.contact_id where r.workspace_id=$1`
async function runs(c: Ctx, input: unknown) {
  const p = identity
    .extend({
      search: z.string().trim().max(160).optional(),
      status: z.string().max(24).optional(),
    })
    .parse(input)
  const query = '%' + (p.search || '').replace(/[\\%_]/g, '\\$&') + '%'
  return c.q(
    `select r.id,r.flow_id,r.version,r.contact_id,p.name contact_name,
     r.status,r.node_id,r.error,r.created_at,r.updated_at,r.due_at,r.correlation,r.pause_reason
     ${history} and r.flow_id=$2 and ($3='' or r.status=$3) and
     ($4='%%' or p.name ilike $4 or r.id::text ilike $4 or r.contact_id::text ilike $4 or
        r.correlation ilike $4 or r.node_id ilike $4 or r.error->>'code' ilike $4)
     order by r.created_at desc,r.id desc limit 100`,
    [c.wid, p.id, p.status === 'all' ? '' : p.status || '', query]
  )
}
// A replay creates fresh effect IDs. Never use it as an implicit retry of
// an acknowledged write, an unresolved reservation or a replay already made.
async function replayReview(c: Ctx, runId: string) {
  const [row] = await c.q(
    `select
       exists(select from flow_runs where workspace_id=$1 and replay_of=$2) as replayed,
       exists(select from flow_dispatches where workspace_id=$1 and run_id=$2
              and outcome is null and status in ('sending','uncertain')) as uncertain,
       exists(select from flow_dispatches where workspace_id=$1 and run_id=$2
              and coalesce(outcome,'applied')='applied') as applied,
       exists(select from messages where workspace_id=$1 and run_id=$2 and direction='out'
              and status in ('queued','sending','uncertain')) as pending,
       exists(select from messages where workspace_id=$1 and run_id=$2 and direction='out'
              and (provider_id is not null or status not in ('failed','blocked','demo'))) as sent,
       (select count(*) from flow_steps where workspace_id=$1 and run_id=$2 and kind='message' and port<>'error') >
       (select count(*) from messages where workspace_id=$1 and run_id=$2 and direction='out') as missing`,
    [c.wid, runId]
  )
  if (row.replayed) return 'This run already has a replay. Review the newer run.'
  if (row.pending || row.uncertain)
    return 'An external action is pending or uncertain. Wait for delivery or review it in Settings → Delivery & jobs.'
  if (row.applied || row.sent || row.missing)
    return 'Replay blocked to avoid repeating a message or external action that may already have succeeded.'
  return null
}

async function details(c: Ctx, input: unknown) {
  const { id } = identity.parse(input)
  const [run] = await c.q(`select r.*,p.name contact_name ${history} and r.id=$2`, [c.wid, id])
  if (!run) fail('Execution not found', 404)
  const steps = await c.q(
    'select seq,node_id,kind,flow_id,version,port,detail,created_at from flow_steps where workspace_id=$1 and run_id=$2 order by seq',
    [c.wid, id]
  )
  const v = await versionOf(c, run.flow_id, run.version)
  const deliveries = await c.q(
    `select id,status,meta->>'reason' reason,created_at from messages
      where workspace_id=$1 and run_id=$2 and direction='out' order by created_at,id`,
    [c.wid, id]
  )
  const replayBlocked = ['completed', 'cancelled', 'failed'].includes(run.status)
    ? await replayReview(c, id)
    : null
  return { run, steps, graph: v.graph, deliveries, replayBlocked }
}

async function changeRun(c: Ctx, input: unknown) {
  const p = identity
    .extend({
      action: z.enum(['pause', 'resume', 'cancel', 'replay', 'approve', 'reject']),
      ticket: z.int().nonnegative().optional(),
    })
    .parse(input)
  // Use the same lock order as whole-workflow pause and resume.
  const [flow] = await c.q(
    `select f.status,f.policy from flows f join flow_runs r on r.workspace_id=f.workspace_id and r.flow_id=f.id
     where r.workspace_id=$1 and r.id=$2 for share of f`,
    [c.wid, p.id]
  )
  if (!flow) fail('Execution not found', 404)
  const r = await lockRun(c, p.id)
  if (!r) fail('Execution not found', 404)
  if (p.ticket !== undefined && p.ticket !== r.ticket)
    fail('This execution changed. Review the latest step before continuing.', 409)
  if (['resume', 'replay', 'approve', 'reject'].includes(p.action) && flow.status !== 'live')
    fail('Activate this automation first', 409)
  if (p.action === 'replay') {
    if (!['completed', 'cancelled', 'failed'].includes(r.status))
      fail('End the current execution before replaying', 409)
    const event = { ...r.event }
    delete event.privateSent
    delete event.pendingMessageId
    delete event.replied
    if (event.type === 'retired') fail('Retention removed the input for this execution', 409)
    if (event.type === 'sample') fail('Sample history has no original input to replay', 409)
    if (r.error.code === 'input') fail('Submit a smaller input to start a new execution', 409)
    if (event.contactId !== r.contact_id) fail('A merged contact cannot receive a replay', 409)
    const reason = await replayReview(c, r.id)
    if (reason) fail(reason, 409)
    await lockAdmission(c, r.contact_id)
    const { contact, blocked } = await recipient(c, event)
    if (blocked) fail('Resolve the handoff or contact restriction first', 409)
    if (!(await checkExecutionPolicy(c, r.flow_id, r.contact_id, flow.policy)))
      fail('Replay blocked by this automation’s contact limits or collision policy.', 409)
    const v = await versionOf(c, r.flow_id, r.version)
    return { id: await start(c, v, event, contact, id(), r.id) }
  }
  await control(c, r, p.action)
  return { id: r.id }
}

export const actions: Record<string, Action> = {
  ...studioActions(bind),
  'flows/list': {
    role: 'viewer',
    read: true,
    run: async (c) => c.q(byId + ' order by f.updated_at desc,f.id', [c.wid]),
  },
  'flows/get': {
    role: 'viewer',
    read: true,
    run: async (c, b) => get(c, identity.parse(b).id),
  },
  'flows/save': { role: 'editor', run: save },
  'flows/publish': { role: 'editor', run: publish },
  'flows/status': { role: 'editor', run: changeStatus },
  'flows/versions': {
    role: 'viewer',
    read: true,
    run: async (c, b) =>
      c.q(
        'select id,version,graph,created_at from flow_versions where workspace_id=$1 and flow_id=$2 order by version desc',
        [c.wid, identity.parse(b).id]
      ),
  },
  'flows/runs': { role: 'viewer', read: true, run: runs },
  'flows/run': { role: 'viewer', read: true, run: details },
  'flows/control': { role: 'editor', run: changeRun },
  'flows/webhook': { role: 'editor', run: webhook },
}
