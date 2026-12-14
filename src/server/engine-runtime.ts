import { renderTemplate } from '../shared/whatsapp'
import { profile } from '../shared/crm'
import {
  applyLocal,
  choose,
  initialise,
  interpolate,
  messageError,
  nextBusinessOpening,
  nextNode,
  type Block,
  type Data,
  type Graph,
} from '../shared/graph'
import { allowed } from '../shared/policy'
import { type Ctx, fail, hash, PublicError, tenant } from './core'
import { queueMessage } from './deliveries'
import { safeFetch } from './safe'
import { runAI } from './ai'

export type FlowEvent = {
  type: string
  eventId: string
  contactId: string
  identityId?: string
  conversationId?: string
  channel?: string
  text?: string
  meta?: Data
}
export type Version = {
  flow_id: string
  version: number
  graph: Graph
  bindings: Record<string, number>
}
type Frame = { flow_id: string; version: number; after?: string }
type Live = 'running' | 'waiting' | 'sleeping'
type Status = Live | 'paused' | 'failed' | 'completed' | 'cancelled'
export type Run = {
  id: string
  flow_id: string
  version: number
  contact_id: string
  identity_id: string | null
  conversation_id: string | null
  event: FlowEvent & { replied?: boolean; privateSent?: boolean; pendingMessageId?: string }
  correlation: string
  status: Status
  prior_status: Live | null
  pause_reason: string | null
  node_id: string
  vars: Data
  stack: Frame[]
  ticket: number
  step_count: number
  due_at: Date | null
  error: { code?: string; message?: string }
}
const terminal = new Set<Status>(['completed', 'failed', 'cancelled'])
const maxSteps = 500
const maxState = 512 * 1024
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

class Fault extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

export async function versionOf(c: Ctx, flowId: string, version: number) {
  const [v] = await c.q<Version>(
    'select flow_id,version,graph,bindings from flow_versions where workspace_id=$1 and flow_id=$2 and version=$3',
    [c.wid, flowId, version]
  )
  if (!v) fail('Workflow version unavailable', 404)
  return v
}

export async function currentVersion(c: Ctx, r: Run) {
  const frame = r.stack.at(-1) || r
  return versionOf(c, frame.flow_id, frame.version)
}
export async function lockRun(c: Ctx, runId: string) {
  return (
    await c.q<Run>('select * from flow_runs where workspace_id=$1 and id=$2 for update', [c.wid, runId])
  )[0]
}

const pending = (r: Run) => !terminal.has(r.status) && r.status !== 'paused'
const key = (r: Run) => 'flow:' + r.id + ':' + r.ticket
async function signal(c: Ctx, r: Run) {
  await c.emit(r.status === 'completed' ? 'flow.completed' : 'flow.run', {
    id: r.flow_id,
    runId: r.id,
    status: r.status,
    nodeId: r.node_id,
  })
}
async function queue(c: Ctx, r: Run, at?: Date) {
  // Confirm the preceding delivery promptly even for a long delay or wait.
  // The absolute reply deadline remains on the run while the check is due.
  const due =
    at ||
    (r.event.pendingMessageId && r.due_at
      ? new Date(Math.min(Date.now() + 100, r.due_at.getTime()))
      : r.due_at)
  await c.job('flow.step', { id: r.id, ticket: r.ticket }, key(r), due || undefined)
}

export async function start(
  c: Ctx,
  v: Version | { flow_id: string; version: number; entry: Block },
  event: FlowEvent,
  contact: Data,
  correlation: string,
  replayOf?: string
) {
  const entry = 'entry' in v ? v.entry : v.graph.nodes.find((n) => n.type === 'trigger')!
  const vars = initialise(event, contact)
  // Do not roll back the originating inbox transaction on oversized input.
  const oversized = size(vars) > maxState
  const [run] = await c.q<Run>(
    `insert into flow_runs
   (flow_id,version,contact_id,identity_id,conversation_id,correlation,event,node_id,vars,status,replay_of)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,'running',$10)
   on conflict(workspace_id,flow_id,correlation) do nothing returning *`,
    [
      v.flow_id,
      v.version,
      contact.id,
      event.identityId || null,
      event.conversationId || null,
      correlation,
      oversized ? { type: event.type, contactId: event.contactId, eventId: event.eventId } : event,
      entry.id,
      oversized ? {} : vars,
      replayOf || null,
    ]
  )
  if (run) {
    if (oversized) await stop(c, run, entry, new Fault('input', 'Input exceeds the execution storage limit'))
    else {
      await queue(c, run)
      await signal(c, run)
    }
    return run.id
  }
}

// The ticket and every state mutation commit in the same transaction as the
// continuation. Delayed, duplicated and reclaimed jobs must present that ticket.
async function store(c: Ctx, r: Run) {
  r.ticket++
  await c.q(
    `update flow_runs set status=$3,prior_status=$4,pause_reason=$5,node_id=$6,
    stack=$7,vars=$8,ticket=$9,step_count=$10,due_at=$11,error=$12,event=$13,
    conversation_id=$14,updated_at=clock_timestamp() where workspace_id=$1 and id=$2`,
    [
      c.wid,
      r.id,
      r.status,
      r.prior_status,
      r.pause_reason,
      r.node_id,
      JSON.stringify(r.stack),
      r.vars,
      r.ticket,
      r.step_count,
      r.due_at,
      r.error,
      r.event,
      r.conversation_id,
    ]
  )
  if (pending(r)) await queue(c, r)
  await signal(c, r)
}
async function record(c: Ctx, r: Run, n: Block, port: string, detail: string) {
  const frame = r.stack.at(-1) || r
  await c.q(
    `insert into flow_steps(run_id,seq,flow_id,version,node_id,kind,port,detail)
   values($1,$2,$3,$4,$5,$6,$7,$8)`,
    [r.id, ++r.step_count, frame.flow_id, frame.version, n.id, n.type, port, detail]
  )
}

async function stop(c: Ctx, r: Run, n: Block, err: Fault) {
  r.status = 'failed'
  r.error = { code: err.code, message: err.message }
  r.due_at = null
  await record(c, r, n, 'error', err.message)
  await store(c, r)
}

// Returning from a subflow unwinds tail calls until a parent continuation
// exists. Enter a wait before committing the preceding outbound message.
async function advance(c: Ctx, r: Run, v: Version, n: Block, port: string, detail: string) {
  await record(c, r, n, port, detail)
  r.due_at = null
  r.status = 'running'
  let next = nextNode(v.graph, n, port)
  if (n.type === 'subflow') {
    const nested = await versionOf(c, n.data.flowId, v.bindings[n.id])
    r.stack.push({
      flow_id: nested.flow_id,
      version: nested.version,
      after: next,
    })
    next = nested.graph.nodes.find((b) => b.type === 'trigger')!.id
    v = nested
  } else {
    while (!next && r.stack.length) {
      next = r.stack.pop()!.after
      if (next) v = await currentVersion(c, r)
    }
  }
  if (!next) r.status = 'completed'
  else {
    r.node_id = next
    const target = v.graph.nodes.find((b) => b.id === next)!
    if (r.step_count >= maxSteps)
      return stop(c, r, target, new Fault('limit', 'Execution reached the step limit'))
    if (target.type === 'wait' || target.type === 'delay') {
      if (target.type === 'wait' && !r.identity_id)
        return stop(c, r, target, new Fault('identity', 'A reply requires a channel identity'))
      r.status = target.type === 'wait' ? 'waiting' : 'sleeping'
      let due = new Date(Date.now() + target.data.seconds * 1000)
      if (target.type === 'delay' && target.data.businessHours) {
        due = nextBusinessOpening(target.data.businessHours, due)
      }
      r.due_at = due
      await record(c, r, target, r.status, 'Until ' + r.due_at.toISOString())
    } else if (target.type === 'approval' && !r.event.pendingMessageId) {
      await requestApproval(c, r, target)
    }
  }
  await store(c, r)
}

async function requestApproval(c: Ctx, r: Run, target: Block) {
  r.status = 'paused'
  r.prior_status = 'running'
  r.pause_reason = 'approval'
  r.due_at = null
  const prompt = interpolate(target.data.prompt || 'Approval required', r.vars)
  await record(c, r, target, 'waiting_approval', prompt)
  // Prompts can contain contact data. Subscribers only need routing metadata.
  await c.emit('flow.approval_requested', {
    runId: r.id,
    flowId: r.flow_id,
    nodeId: target.id,
    team: target.data.team || '',
  })
}

export async function consume(c: Ctx, e: FlowEvent) {
  const handled = new Set<string>()
  const referralReply = e.type === 'referral' && e.meta?.replyWindow === true && !e.meta?.referralOnly
  if ((e.type !== 'message' && !referralReply) || !e.identityId) return handled
  const waits = await c.q<Run>(
    `select * from flow_runs where workspace_id=$1 and identity_id=$2
   and contact_id=$3 and status='waiting' and due_at>clock_timestamp() order by id for update`,
    [c.wid, e.identityId, e.contactId]
  )
  for (const r of waits) {
    const v = await currentVersion(c, r)
    const wait = v.graph.nodes.find((n) => n.id === r.node_id)!
    handled.add(r.flow_id)
    r.vars[wait.data.variable] = e.text || ''
    r.event.replied = true
    if (size(r.vars) > maxState) {
      delete r.vars[wait.data.variable]
      await stop(c, r, wait, new Fault('limit', 'Execution state exceeds the storage limit'))
    } else await advance(c, r, v, wait, 'reply', 'Reply received')
  }
  return handled
}

export async function pauseConversation(c: Ctx, conversationId: string) {
  await c.q(
    `update flow_runs set prior_status=status,status='paused',pause_reason='human',ticket=ticket+1,updated_at=clock_timestamp()
   where workspace_id=$1 and conversation_id=$2 and status in ('running','waiting','sleeping')`,
    [c.wid, conversationId]
  )
}

export async function mergeRuns(c: Ctx, from: string, to: string) {
  await c.q(
    `update flow_runs set contact_id=$3,
   status=case when status in ('completed','cancelled','failed') then status else 'cancelled' end,
   due_at=null,prior_status=null,pause_reason=null,ticket=ticket+1,updated_at=clock_timestamp()
   where workspace_id=$1 and contact_id=$2`,
    [c.wid, from, to]
  )
  await c.q('update flow_receipts set contact_id=$3 where workspace_id=$1 and contact_id=$2', [
    c.wid,
    from,
    to,
  ])
}

export async function control(
  c: Ctx,
  r: Run,
  action: 'pause' | 'resume' | 'cancel' | 'approve' | 'reject',
  reason = 'manual'
) {
  if (terminal.has(r.status)) fail('The execution has already ended', 409)
  if (action === 'approve' || action === 'reject') {
    if (r.status !== 'paused' || r.pause_reason !== 'approval')
      fail('This execution is not awaiting approval', 409)
    const v = await currentVersion(c, r)
    const node = v.graph.nodes.find((n) => n.id === r.node_id)!
    if (node.type !== 'approval') fail('Approval step unavailable', 409)
    if (node.data.team && !['owner', 'admin'].includes(c.role)) {
      const [member] = await c.q(
        `select 1 from members where workspace_id=$1 and user_id=$2 and role='editor'
         and lower(trim(team))=lower(trim($3::text)) for share`,
        [c.wid, c.uid, node.data.team]
      )
      if (!member) fail('A member of the approving team or an administrator must review this step.', 403)
    }
    if (
      (
        await c.q('select 1 from conversations where workspace_id=$1 and identity_id=$2 and human', [
          c.wid,
          r.identity_id,
        ])
      ).length
    )
      fail('End human takeover in the inbox before deciding this step', 409)
    await c.emit('audit.flow.approval', { runId: r.id, nodeId: node.id, action, ticket: r.ticket })
    r.prior_status = null
    r.pause_reason = null
    await advance(
      c,
      r,
      v,
      node,
      action === 'approve' ? 'approved' : 'rejected',
      action === 'approve' ? 'Approved by teammate' : 'Rejected by teammate'
    )
    return
  }
  if (action === 'pause') {
    if (r.status === 'paused') return
    r.prior_status = r.status as Live
    r.status = 'paused'
    r.pause_reason = reason
  } else {
    if (action === 'resume') {
      if (r.status !== 'paused' || !r.prior_status) fail('Only paused executions can resume', 409)
      if (r.pause_reason === 'approval') fail('Approve or reject this step instead of resuming', 409)
      const [blocked] = await c.q(
        `select 1 from conversations where workspace_id=$1 and identity_id=$2 and human`,
        [c.wid, r.identity_id]
      )
      if (blocked) {
        fail('End human takeover in the inbox before resuming', 409)
      }
      r.status = r.prior_status
    } else {
      r.status = 'cancelled'
      r.due_at = null
    }
    r.prior_status = null
    r.pause_reason = null
  }
  await store(c, r)
}

async function ensureConversation(c: Ctx, r: Run) {
  if (r.conversation_id) return r.conversation_id
  if (!r.identity_id) throw new Fault('identity', 'A conversation requires a channel identity')
  const [row] = await c.q(
    `insert into conversations(contact_id,identity_id)
   select contact_id,id from identities where workspace_id=$1 and contact_id=$2 and id=$3
   on conflict(workspace_id,identity_id) do update set identity_id=excluded.identity_id
   returning id,human`,
    [c.wid, r.contact_id, r.identity_id]
  )
  if (!row) throw new Fault('identity', 'This channel identity is unavailable')
  r.conversation_id = row.id
  return row.id as string
}

async function assign(c: Ctx, r: Run, d: Data) {
  const conversationId = await ensureConversation(c, r)
  if (d.userId) {
    const [member] = await c.q(
      "select 1 from members where workspace_id=$1 and user_id=$2 and role<>'viewer'",
      [c.wid, d.userId]
    )
    if (!member) throw new Fault('assignment', 'This teammate is unavailable')
  }
  await c.q(
    `update conversations set status='open',
      assignee_id=case when $6 then assignee_id else $3 end,team=case when $6 then team else $4 end,
      human=(human or $5),updated_at=clock_timestamp()
    where workspace_id=$1 and id=$2`,
    [
      c.wid,
      conversationId,
      d.userId || null,
      d.team || '',
      !!d.human,
      d.team === undefined && d.userId === undefined,
    ]
  )
  await c.emit('conversation.changed', { conversationId })
}

async function updateContact(c: Ctx, r: Run, n: Block) {
  const [person] = await c.q('select * from contacts where workspace_id=$1 and id=$2 for update', [
    c.wid,
    r.contact_id,
  ])
  // Evaluate expressions against the saved input. Merge edits onto the latest
  // locked row so another run's increments, tags or fields are never lost.
  const d = n.data
  const vars = initialise({}, person)
  const detail = applyLocal(n, vars, r.vars)
  const field =
    n.type === 'score'
      ? 'score'
      : n.type === 'tag'
        ? 'tags'
        : d.field.startsWith('fields.')
          ? 'fields'
          : d.field
  // Only the allowlist below may determine the SQL identifier.
  const columns: Record<string, string> = {
    name: 'name',
    email: 'email',
    phone: 'phone',
    stage: 'stage',
    tags: 'tags',
    score: 'score',
    fields: 'fields',
  }
  if (!Object.hasOwn(columns, field)) throw new Fault('field', 'Unsupported contact field')
  const parsed = profile.shape[field as keyof typeof profile.shape].safeParse(vars.contact[field])
  if (!parsed.success) throw new Fault('field', 'The new value fails contact validation for ' + field)
  r.vars.contact[field] = parsed.data
  if (['name', 'tags', 'fields'].includes(field)) r.vars[field] = parsed.data
  if (size(r.vars) > maxState) throw new Fault('limit', 'Execution state exceeds the storage limit')
  await c.q(
    'update contacts set ' +
      columns[field] +
      '=$3,updated_at=clock_timestamp() where workspace_id=$1 and id=$2',
    [c.wid, r.contact_id, parsed.data]
  )
  await c.q("insert into crm_activity(contact_id,action,detail) values($1,'workflow',$2)", [
    r.contact_id,
    detail,
  ])
  await c.emit('contact.changed', {
    contactId: r.contact_id,
    action: 'workflow',
  })
  return detail
}

async function message(c: Ctx, r: Run, n: Block) {
  const [identity] = await c.q(
    `select i.channel,i.consent,i.last_inbound,p.suppressed,v.human
   from identities i join contacts p on p.workspace_id=i.workspace_id and p.id=i.contact_id
   left join conversations v on v.workspace_id=i.workspace_id and v.identity_id=i.id
   where i.workspace_id=$1 and i.id=$2 and i.contact_id=$3`,
    [c.wid, r.identity_id, r.contact_id]
  )
  if (!identity || !r.identity_id)
    throw new Fault('identity', 'This contact has no verified channel for the workflow')
  const d = n.data
  const render = (s: string) => interpolate(s, r.vars)
  const params: string[] = d.template?.params?.map(render) || []
  if (params.some(value => !value.trim() || value.length > 1024 || /[\r\n\t]/.test(value)))
    throw new Fault('format', 'Invalid or missing WhatsApp template parameter')
  const text = d.template ? renderTemplate(d.text, params) : render(d.text).trim()
  const meta: Data = {
    buttons: d.buttons?.map(render),
    quickReplies: d.quickReplies?.map(render),
    template: d.template && { ...d.template, params },
    carousel: d.carousel?.map((o: Data) => ({
      title: render(o.title),
      subtitle: o.subtitle ? render(o.subtitle) : undefined,
      image: o.image || undefined,
      url: o.url || undefined,
    })),
    marketing: r.event.type === 'schedule',
  }
  const privateReply = r.event.type === 'comment' && !r.event.replied
  if (privateReply) {
    if (
      r.event.privateSent ||
      !r.event.meta?.commentId ||
      !['instagram', 'messenger'].includes(identity.channel)
    )
      throw new Fault('policy', 'A valid, unused Instagram or Facebook comment is required')
    meta.commentId = r.event.meta.commentId
    meta.commentAt = r.event.meta.commentAt
    meta.live = !!r.event.meta.live
  }
  const error = messageError({ ...meta, text, media: d.media }, identity.channel, privateReply)
  if (error) throw new Fault('format', error)
  if (
    meta.carousel?.some(
      (card: Data) =>
        !card.title.trim() ||
        card.title.length > 80 ||
        (!card.subtitle?.trim() && !card.image) ||
        card.subtitle?.length > 80
    )
  )
    throw new Fault('format', 'The rendered carousel is invalid')
  const reason = allowed({
    ...identity,
    lastInbound: identity.last_inbound,
    campaign: meta.marketing,
    meta,
  })
  if (reason) throw new Fault('policy', reason)
  await ensureConversation(c, r)
  r.event.pendingMessageId = await queueMessage(c, {
    identityId: r.identity_id,
    body: text,
    media: d.media,
    meta,
    runId: r.id,
    key: 'run:' + r.id + ':' + r.step_count,
  })
  if (privateReply) r.event.privateSent = true
  return 'Message queued'
}

// Reserve a POST using an independent transaction before taking outer locks.
// A crash between reservation and result commits leaves an uncertain result.
// Retrying the same continuation must never issue another POST.
type Ticket = { id: string; ticket: number }
async function reserve(wid: string, b: Ticket) {
  return tenant(wid, async (c) => {
    const r = await lockRun(c, b.id)
    if (!r || r.status !== 'running' || r.ticket !== b.ticket) return false
    const rows = await c.q(
      `insert into flow_dispatches(run_id,seq)
      values($1,$2) on conflict do nothing returning id`,
      [r.id, r.step_count]
    )
    return !!rows.length
  })
}
async function settle(c: Ctx, r: Run, result: 'applied' | 'not_applied' | 'uncertain') {
  await c.q(
    `update flow_dispatches set status=$4,outcome=$5 where workspace_id=$1 and run_id=$2 and seq=$3`,
    [
      c.wid,
      r.id,
      r.step_count,
      result === 'uncertain' ? 'uncertain' : 'settled',
      result === 'uncertain' ? null : result,
    ]
  )
}

async function request(c: Ctx, r: Run, d: Data, fresh: boolean, fetch: typeof safeFetch) {
  const post = d.method === 'POST'
  const uncertain = new Fault('uncertain', 'POST outcome unknown. Check the destination before replaying.')
  if (post && !fresh) {
    await settle(c, r, 'uncertain')
    throw uncertain
  }
  let result
  try {
    result = await fetch(d.url, {
      method: d.method,
      limit: 32768,
      body: post ? interpolate(d.body || '', r.vars) : undefined,
      headers: post
        ? {
            'Content-Type': 'text/plain; charset=utf-8',
            'Idempotency-Key': hash(r.id + ':' + r.step_count),
          }
        : undefined,
    })
  } catch (err) {
    if (err instanceof PublicError) {
      if (post) await settle(c, r, 'not_applied')
      throw new Fault('destination', 'Destination blocked by outbound policy')
    }
    if (post) {
      await settle(c, r, 'uncertain')
      throw uncertain
    }
    throw new Error('Workflow GET failed')
  }
  const { status, body } = result
  // A generic receiver may write before returning an error, or use 409
  // to acknowledge a duplicate. Never infer a safe retry from status alone.
  if (post && (status < 200 || status >= 300)) {
    await settle(c, r, 'uncertain')
    throw new Fault('uncertain', 'POST returned HTTP ' + status + '. Confirm the outcome at the destination.')
  }
  if (status === 408 || status >= 500) throw new Error('Workflow GET unavailable')
  if (status === 429) throw new Error('Workflow GET rate limited')
  if (post) await settle(c, r, 'applied')
  if (status < 200 || status >= 300) throw new Fault('http', 'Destination returned HTTP ' + status)
  r.vars[d.variable] = body.replaceAll('\u0000', '')
  return 'HTTP ' + status
}

async function execute(c: Ctx, r: Run, n: Block, httpFresh: boolean, fetch: typeof safeFetch) {
  const d = n.data
  switch (n.type) {
    case 'trigger':
      return 'Started from ' + d.event
    case 'message':
      return message(c, r, n)
    case 'condition':
      return 'Compared ' + d.field
    case 'delay':
      return 'Delay elapsed'
    case 'wait':
      return 'Reply timed out'
    case 'split':
      return 'Experiment assigned'
    case 'subflow':
      return 'Started a nested workflow'
    case 'score':
    case 'tag':
    case 'update':
      return updateContact(c, r, n)
    case 'set':
      return applyLocal(n, r.vars)
    case 'http':
      return request(c, r, d, httpFresh, fetch)
    case 'notify': {
      const conversationId = await ensureConversation(c, r)
      const body = interpolate(d.text, r.vars).trim()
      if (!body || body.length > 10000) throw new Fault('note', 'Internal note is empty or too long')
      await c.q(
        `insert into messages(conversation_id,direction,body,run_id,key)
       values ($1,'note',$2,$3,$4) on conflict(workspace_id,key) do nothing`,
        [conversationId, body, r.id, 'note:' + r.id + ':' + r.step_count]
      )
      await c.q('update conversations set updated_at=clock_timestamp() where workspace_id=$1 and id=$2', [
        c.wid,
        conversationId,
      ])
      await c.emit('conversation.changed', { conversationId })
      return 'Internal note added'
    }
    case 'assign':
      await assign(c, r, d)
      return d.human ? 'Handed over to a person' : 'Conversation assigned'
    case 'approval':
      return 'Approval gate reached'
    case 'ai': {
      try {
        const answer = await runAI(
          c,
          {
            task: d.task === 'retrieve' ? 'knowledge' : d.task,
            agentId: d.agentId || undefined,
            text: interpolate(d.text, r.vars),
            instructions: d.instructions || undefined,
          },
          r.identity_id
        )
        const text = answer.replaceAll('\u0000', '')
        if (d.task === 'extract') {
          try {
            const extracted = JSON.parse(text)
            r.vars[d.variable] = Object.fromEntries(
              Object.entries(extracted).filter(
                ([k, v]) =>
                  ['name', 'email', 'phone', 'budget'].includes(k) &&
                  typeof v === 'string' &&
                  !v.includes('\u0000')
              )
            )
          } catch {
            throw new Fault('ai', 'The response was not structured contact data')
          }
        } else r.vars[d.variable] = text
        return 'AI result stored in ' + d.variable
      } catch (err) {
        if ((err as any)?.handoff) {
          if (r.identity_id) {
            await assign(c, r, { human: true })
            await pauseConversation(c, r.conversation_id!)
          }
          throw new Fault(
            'handoff',
            r.identity_id
              ? 'AI requested a human handoff'
              : 'AI requested review. No channel identity is available.'
          )
        }
        if (err instanceof PublicError)
          throw new Fault('ai', 'AI request unavailable. Check the agent and gateway settings.')
        throw err
      }
    }
    case 'end':
      return 'Reached the end'
  }
}

export async function tick(c: Ctx, kind: string, b: Ticket, fetch: typeof safeFetch = safeFetch) {
  const httpFresh = kind === 'flow.http' && !c.demo ? await reserve(c.wid, b) : false
  const r = await lockRun(c, b.id)
  if (!r || r.ticket !== b.ticket || !pending(r)) return
  if (r.due_at && r.due_at.getTime() > Date.now() && !r.event.pendingMessageId)
    throw new Error('Workflow timer was claimed early')
  const [taken] = await c.q(
    'select id from conversations where workspace_id=$1 and identity_id=$2 and human',
    [c.wid, r.identity_id]
  )
  if (taken) {
    r.conversation_id = taken.id
    return control(c, r, 'pause', 'human')
  }
  const v = await currentVersion(c, r)
  const n = v.graph.nodes.find((node) => node.id === r.node_id)!
  if (r.step_count >= maxSteps) return stop(c, r, n, new Fault('limit', 'Execution reached the step limit'))
  // Callbacks can arrive as soon as the preceding transaction commits.
  // Keep the reply wait open immediately, but fence subsequent effects until
  // dispatch acknowledges the message. A send retry never races a handoff.
  if (r.event.pendingMessageId) {
    const [m] = await c.q(
      'select status,created_at from messages where workspace_id=$1 and id=$2 and run_id=$3',
      [c.wid, r.event.pendingMessageId, r.id]
    )
    if (!m || !['demo', 'sent', 'delivered', 'read'].includes(m.status)) {
      if (m && ['queued', 'sending'].includes(m.status)) {
        const elapsed = Date.now() - m.created_at.getTime()
        if (elapsed < 86400000) {
          r.ticket++
          await c.q('update flow_runs set ticket=$3 where workspace_id=$1 and id=$2', [c.wid, r.id, r.ticket])
          return queue(c, r, new Date(Date.now() + Math.min(30000, Math.max(200, elapsed / 2))))
        }
      }
      return stop(
        c,
        r,
        n,
        new Fault('delivery', 'Prior message delivery could not be confirmed. Review the inbox.')
      )
    }
    delete r.event.pendingMessageId
    if (r.due_at && r.due_at.getTime() > Date.now()) return store(c, r)
  }
  // A message leading straight to a gate must dispatch first. Pausing
  // the run earlier would also pause that message and deadlock approval.
  if (n.type === 'approval') {
    await requestApproval(c, r, n)
    return store(c, r)
  }
  if (n.type === 'http') {
    if (c.demo) return stop(c, r, n, new Fault('demo', 'External requests are disabled in demo workspaces'))
    if (n.data.method === 'POST' && kind !== 'flow.http') {
      await c.job('flow.http', b, key(r) + ':http')
      return
    }
  }
  const port = n.type === 'wait' ? 'timeout' : choose(n, r.vars, r.correlation)
  const previous = structuredClone(r.vars)
  try {
    const detail = await execute(c, r, n, httpFresh, fetch)
    if (size(r.vars) > maxState) throw new Fault('limit', 'Execution state exceeds the storage limit')
    await advance(c, r, v, n, port, detail)
    if (n.type === 'assign' && n.data.human && r.conversation_id)
      await pauseConversation(c, r.conversation_id)
  } catch (error) {
    if (!(error instanceof Fault)) throw error
    r.vars = previous
    await stop(c, r, n, error)
  }
}

export async function dead(c: Ctx, b: Ticket) {
  if (!b.id || !Number.isInteger(b.ticket)) return
  const r = await lockRun(c, b.id)
  if (!r || r.ticket !== b.ticket || !pending(r)) return
  const v = await currentVersion(c, r)
  const node = v.graph.nodes.find((n) => n.id === r.node_id)!
  const [unknown] = await c.q(
    `update flow_dispatches set status='uncertain' where workspace_id=$1 and run_id=$2 and seq=$3 and status='sending' returning id`,
    [c.wid, r.id, r.step_count]
  )
  await stop(
    c,
    r,
    node,
    unknown
      ? new Fault('uncertain', 'POST outcome unknown. Check the destination before replaying.')
      : new Fault('retries', 'The job exhausted its retries. Review the dead letter before replaying.')
  )
}
