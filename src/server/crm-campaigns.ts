import { z } from 'zod'
import { campaign, formatMessage, inQuietHours, nextQuietHoursEnd, type Campaign } from '../shared/crm'
import { allowed } from '../shared/policy'
import { type Ctx, type Action, id, fail } from './core'
import { queueMessage } from './deliveries'
import { selection, uuid } from './crm-contacts'
import { unsubscribe } from './crm-forms'

type Step = Campaign['steps'][number]
function render(step: Step, who: any, variant: string, channel: string, url = '[unsubscribe link]') {
  const text = variant === 'B' && step.b ? step.b : step.body
  const body = channel === 'whatsapp' ? text : formatMessage(text, who)
  const footer =
    channel === 'email' ? '\n\nUnsubscribe · ' + url : channel === 'sms' ? '\nReply STOP to opt out.' : ''
  const subject = step.subject ? formatMessage(step.subject, who) : undefined
  const error = !body.trim()
    ? 'Empty message after personalization'
    : channel === 'sms' && (body + footer).length > 1600
      ? 'SMS exceeds 1,600 characters'
      : (body + footer).length > 4096
        ? 'Message exceeds 4,096 characters'
        : channel === 'email' && (!subject || /[\r\n]/.test(subject) || subject.length > 200)
          ? 'Email subject is required and must be a single line under 201 characters'
          : ''
  return { body: body + footer, subject, error }
}
async function templateValid(c: Ctx, connectionId: string, step: Step) {
  if (!step.template || step.b) return false
  const [ok] = await c.q(
    `select id from whatsapp_templates where workspace_id=$1 and connection_id=$2 and name=$3 and language=$4 and body=$5 and usable and status='APPROVED'`,
    [c.wid, connectionId, step.template.name, step.template.language, step.body]
  )
  return !!ok
}
async function account(c: Ctx, d: Campaign) {
  const [acc] = await c.q(
    "select id,name,channel from connections where workspace_id=$1 and id=$2 and status='connected' and channel in ('email','sms','telegram','whatsapp')",
    [c.wid, d.connectionId]
  )
  if (!acc) fail('Choose a connected email, SMS, WhatsApp or Telegram account')
  for (const step of d.steps) {
    if (acc.channel === 'whatsapp' && !(await templateValid(c, acc.id, step)))
      fail('Choose an approved, static WhatsApp template for every step')
    if (acc.channel !== 'whatsapp' && step.template) fail('Templates are available for WhatsApp only')
    if (acc.channel === 'email' && (!step.subject || /[\r\n]/.test(step.subject)))
      fail('Add a one-line subject for each email')
    if (acc.channel === 'sms' && Math.max(step.body.length, step.b?.length || 0) > 1575)
      fail('Leave space for the SMS opt-out notice')
  }
  return acc
}

function hasFilters(f?: Campaign['excludeFilters']): boolean {
  if (!f) return false
  return Object.values(f).some((v) => v !== undefined && v !== '')
}

// Take the first eligible identity per person. Count and launch use the same
// selection; the worker and the outbound service independently recheck policy.
function audience(c: Ctx, d: Campaign, testId?: string, search?: string) {
  const { where, params } = selection(c.wid, d.filters)
  let clause = where
  if (hasFilters(d.excludeFilters)) {
    const ex = selection(c.wid, d.excludeFilters!)
    const offset = params.length - 1
    const exWhere = ex.where.replace(/\$(\d+)/g, (_, n) => (n === '1' ? '$1' : '$' + (Number(n) + offset)))
    params.push(...ex.params.slice(1))
    clause += ` and not (${exWhere})`
  }
  params.push(d.connectionId)
  let from = `from contacts p join identities i on i.workspace_id=p.workspace_id and i.contact_id=p.id
 left join conversations v on v.workspace_id=i.workspace_id and v.identity_id=i.id
 where ${clause} and i.connection_id=$${params.length} and i.consent='granted'
 and coalesce(i.purposes->>'marketing',i.consent)='granted'
 and not p.suppressed and not coalesce(v.human,false)
 and not exists(select from crm_suppressions s where s.workspace_id=$1 and s.fingerprint=crm_fingerprint($1,i.channel,i.address))`
  if (testId) {
    params.push(testId)
    from += ' and i.id=$' + params.length
  }
  if (search) {
    params.push('%' + search + '%')
    from += ` and (p.name ilike $${params.length} or i.address ilike $${params.length})`
  }
  return { from, params }
}
// On a newly imported tenant PostgreSQL can estimate one row per tenant
// until auto-analyze runs. Request set joins for the two large audience scans.
// This is a transaction-local planner hint restored before other operations.
async function bulkQuery(c: Ctx, query: string, params: any[]) {
  const [{ enable_nestloop: prior }] = await c.q('show enable_nestloop')
  if (prior === 'on') await c.q('set local enable_nestloop=off')
  const rows = await c.q(query, params)
  if (prior === 'on') await c.q('set local enable_nestloop=on')
  return rows
}
async function preview(c: Ctx, b: any) {
  const d = campaign.parse(b)
  const acc = await account(c, d)
  const { where, params } = selection(c.wid, d.filters)
  const [{ matched }] = await c.q('select count(*)::int matched from contacts p where ' + where, params)
  const a = audience(c, d)
  const [{ eligible }] = await bulkQuery(c, 'select count(distinct p.id)::int eligible ' + a.from, a.params)
  const s = audience(c, d, undefined, z.string().trim().max(120).optional().parse(b.search))
  const sample = await bulkQuery(
    c,
    'select distinct on (p.id) p.id,p.name,p.fields,i.address,i.id identity_id ' +
      s.from +
      ' order by p.id,i.id limit 10',
    s.params
  )
  return {
    matched,
    eligible,
    sample: sample.map((p) => ({
      id: p.identity_id,
      name: p.name,
      address: p.address,
      steps: d.steps.map((step) => ({
        a: render(step, p, 'A', acc.channel),
        b: step.b ? render(step, p, 'B', acc.channel) : null,
      })),
    })),
  }
}

async function schedule(c: Ctx, campaignId: string, date: Date) {
  await c.job('crm.tick', { campaignId }, 'campaign:' + campaignId + ':' + id(), date)
}
async function create(c: Ctx, b: any) {
  const d = campaign.parse(b)
  const mode = z.enum(['draft', 'launch', 'test']).parse(b.mode)
  const requestId = uuid.parse(b.requestId)
  const testId = mode === 'test' ? uuid.parse(b.identityId) : undefined
  const acc = await account(c, d)
  const date = !testId && d.scheduledAt ? new Date(d.scheduledAt) : new Date()
  if (b.draftId && !testId) {
    const [draft] = await c.q(
      "delete from campaigns where workspace_id=$1 and id=$2 and status='draft' returning id",
      [c.wid, uuid.parse(b.draftId)]
    )
    if (!draft) fail('Draft changed. Reopen the latest version.', 409)
  }
  const initialStatus =
    mode === 'draft' ? 'draft' : !testId && d.requireApproval ? 'pending_approval' : 'scheduled'
  const [row] = await c.q(
    `insert into campaigns(id,name,connection_id,channel,filters,exclude_filters,quiet_hours,recurrence,steps,rate,test,scheduled_at,status)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict do nothing returning id`,
    [
      requestId,
      d.name,
      acc.id,
      acc.channel,
      d.filters,
      d.excludeFilters || {},
      d.quietHours || {},
      d.recurrence || {},
      JSON.stringify(d.steps),
      d.rate,
      !!testId,
      date,
      initialStatus,
    ]
  )
  if (!row) fail('This request was already processed. Refresh your campaigns.', 409)
  if (mode === 'draft') {
    await c.emit('campaign.saved', row)
    return row
  }
  const { from, params } = audience(c, d, testId)
  params.push(row.id, date)
  const cid = '$' + (params.length - 1),
    at = '$' + params.length
  const split = d.steps.some((s) => !!s.b)
  const [{ count }] = await bulkQuery(
    c,
    `with recipients as (select distinct on (p.id) p.id contact_id,i.id identity_id ${from} order by p.id,i.id),
 added as (insert into campaign_targets(campaign_id,contact_id,identity_id,variant,due_at)
 select ${cid}::uuid,contact_id,identity_id,${split ? `case when mod(get_byte(sha256(convert_to(${cid}::text||identity_id::text,'UTF8')),0),2)=0 then 'A' else 'B' end` : "'A'"},${at} from recipients returning id)
 select count(*)::int count from added`,
    params
  )
  if (!count) fail('There are no eligible recipients')
  if (!testId && b.expectedEligible !== count) fail('Audience size changed. Review the audience again.', 409)
  if (initialStatus === 'pending_approval') {
    await c.emit('campaign.pending_approval', { id: row.id, count })
    return { id: row.id, count, status: 'pending_approval' }
  }
  await schedule(c, row.id, date)
  await c.emit('campaign.scheduled', { id: row.id, count, test: !!testId })
  return { id: row.id, count, status: 'scheduled' }
}

function nextRecurringDate(from: Date, frequency: string): Date {
  const next = new Date(from.getTime())
  if (frequency === 'daily') next.setUTCDate(next.getUTCDate() + 1)
  else if (frequency === 'weekly') next.setUTCDate(next.getUTCDate() + 7)
  else if (frequency === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1)
  if (next.getTime() <= Date.now()) return new Date(Date.now() + 60000)
  return next
}

async function spawnNextRecurrence(c: Ctx, a: any) {
  const freq = a.recurrence?.frequency
  if (a.test || !freq || freq === 'none') return
  const nextAt = nextRecurringDate(new Date(a.scheduled_at), freq)
  const rootId = a.parent_campaign_id || a.id
  const nextId = id()
  const steps = a.steps as Step[]
  const synthetic: Campaign = {
    name: a.name,
    connectionId: a.connection_id,
    filters: a.filters || {},
    excludeFilters: hasFilters(a.exclude_filters) ? a.exclude_filters : undefined,
    quietHours: a.quiet_hours?.enabled ? a.quiet_hours : undefined,
    recurrence: a.recurrence,
    rate: a.rate,
    steps,
  }
  const { from, params } = audience(c, synthetic)
  await c.q(
    `insert into campaigns(id,name,connection_id,channel,filters,exclude_filters,quiet_hours,recurrence,steps,rate,test,scheduled_at,status,parent_campaign_id,approved_by,approved_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,'scheduled',$12,$13,$14)`,
    [
      nextId,
      a.name,
      a.connection_id,
      a.channel,
      a.filters || {},
      a.exclude_filters || {},
      a.quiet_hours || {},
      a.recurrence || {},
      JSON.stringify(steps),
      a.rate,
      nextAt,
      rootId,
      a.approved_by,
      a.approved_at,
    ]
  )
  params.push(nextId, nextAt)
  const cid = '$' + (params.length - 1),
    at = '$' + params.length
  const split = steps.some((s) => !!s.b)
  const [{ count }] = await bulkQuery(
    c,
    `with recipients as (select distinct on (p.id) p.id contact_id,i.id identity_id ${from} order by p.id,i.id),
 added as (insert into campaign_targets(campaign_id,contact_id,identity_id,variant,due_at)
 select ${cid}::uuid,contact_id,identity_id,${split ? `case when mod(get_byte(sha256(convert_to(${cid}::text||identity_id::text,'UTF8')),0),2)=0 then 'A' else 'B' end` : "'A'"},${at} from recipients returning id)
 select count(*)::int count from added`,
    params
  )
  if (!count) {
    await c.q("update campaigns set status='cancelled',updated_at=now() where workspace_id=$1 and id=$2", [
      c.wid,
      nextId,
    ])
    await c.emit('campaign.recurrence_skipped', { parentId: rootId, reason: 'No eligible recipients' })
    return
  }
  await schedule(c, nextId, nextAt)
  await c.emit('campaign.scheduled', { id: nextId, count, recurring: true, parentId: rootId })
}

export async function handleJob(c: Ctx, kind: string, b: any): Promise<void> {
  if (kind !== 'crm.tick') fail('Unknown campaign job')
  const args = [c.wid, uuid.parse(b.campaignId)]
  const [a] = await c.q(
    `select a.*,x.status connection_status from campaigns a left join connections x on x.workspace_id=a.workspace_id and x.id=a.connection_id
 where a.workspace_id=$1 and a.id=$2 and a.status in ('scheduled','running') for update of a`,
    args
  )
  if (!a) return
  if (a.approved_at) {
    const [reviewer] = await c.q(
      "select id from members where user_id=$1 and role in ('owner','admin') for share nowait",
      [a.approved_by]
    )
    if (!reviewer) {
      await c.q(
        "update campaigns set status='cancelled',updated_at=now() where workspace_id=$1 and id=$2",
        args
      )
      await c.q(
        "update campaign_targets set status='cancelled' where workspace_id=$1 and campaign_id=$2 and status='waiting'",
        args
      )
      await c.emit('campaign.cancelled', { id: a.id, reason: 'approval_revoked' })
      return
    }
  }
  if (a.scheduled_at > new Date()) {
    await schedule(c, a.id, a.scheduled_at)
    return
  }
  // Enforce campaign quiet hours: defer waiting sends until quiet window ends.
  if (inQuietHours(a.quiet_hours)) {
    const resumeAt = nextQuietHoursEnd(a.quiet_hours)
    await c.q(
      `update campaign_targets set due_at=greatest(due_at,$3) where workspace_id=$1 and campaign_id=$2 and status='waiting'`,
      [...args, resumeAt]
    )
    await schedule(c, a.id, resumeAt)
    return
  }
  const steps = a.steps as Step[]
  // Each recipient advances only after the previous message was accepted.
  if (steps.length > 1) {
    await c.q(
      `insert into campaign_targets(campaign_id,contact_id,identity_id,step,variant,due_at)
 select t.campaign_id,t.contact_id,t.identity_id,t.step+1,t.variant,now()+make_interval(mins=>($3::jsonb->(t.step+1)->>'delay')::int)
 from campaign_targets t join messages m on m.workspace_id=t.workspace_id and m.id=t.message_id
 where t.workspace_id=$1 and t.campaign_id=$2 and t.step+1<$4 and m.status in ('sent','demo','delivered','read')
 and not exists(select from campaign_targets n where n.workspace_id=$1 and n.campaign_id=$2 and n.identity_id=t.identity_id and n.step=t.step+1)
 on conflict do nothing`,
      [...args, JSON.stringify(steps), steps.length]
    )
  }
  const batch = Math.min(40, Math.ceil(a.rate / 4))
  const due = await c.q(
    `select t.id,t.identity_id,t.step,t.variant,p.name,p.fields,p.suppressed,i.channel,i.last_inbound,i.consent,i.purposes,v.human,
 exists(select from crm_suppressions s where s.workspace_id=$1 and s.fingerprint=crm_fingerprint($1,i.channel,i.address)) blocked
 from campaign_targets t
 join identities i on i.workspace_id=t.workspace_id and i.id=t.identity_id
 join contacts p on p.workspace_id=t.workspace_id and p.id=t.contact_id
 left join conversations v on v.workspace_id=t.workspace_id and v.identity_id=t.identity_id
 where t.workspace_id=$1 and t.campaign_id=$2 and t.status='waiting' and t.due_at<=statement_timestamp()
 order by t.due_at,t.id limit $3 for update of t`,
    [...args, batch]
  )
  // Keep deadline order for batch admission. Each conversation UPSERT
  // then holds a lock until commit. Two overlapping campaigns must acquire
  // those locks in the same identity order, independent of target UUIDs.
  due.sort((a, b) => (a.identity_id < b.identity_id ? -1 : a.identity_id > b.identity_id ? 1 : 0))
  for (const t of due) {
    const step = steps[t.step]
    const url = a.channel === 'email' ? unsubscribe(c.wid, t.identity_id) : undefined
    const rendered = render(step, t, t.variant, a.channel, url)
    const meta = { subject: rendered.subject, template: step.template, unsubscribeUrl: url }
    const marketingBlocked = t.purposes?.marketing === 'revoked' ? 'Marketing consent revoked' : ''
    const blocked =
      marketingBlocked ||
      allowed({
        channel: t.channel,
        suppressed: t.suppressed || t.blocked,
        consent: t.consent,
        human: t.human,
        lastInbound: t.last_inbound,
        campaign: true,
        meta,
      }) ||
      rendered.error ||
      (a.connection_status !== 'connected'
        ? 'Account disconnected'
        : t.channel !== a.channel
          ? 'Identity channel mismatch'
          : a.channel === 'whatsapp' && !(await templateValid(c, a.connection_id, step))
            ? 'Template unavailable'
            : '')
    if (blocked) {
      await c.q("update campaign_targets set status='blocked',reason=$3 where workspace_id=$1 and id=$2", [
        c.wid,
        t.id,
        blocked,
      ])
      continue
    }
    const mid = await queueMessage(c, {
      identityId: t.identity_id,
      body: rendered.body,
      key: 'campaign:' + t.id,
      campaignId: a.id,
      meta,
    })
    await c.q("update campaign_targets set status='queued',message_id=$3 where workspace_id=$1 and id=$2", [
      c.wid,
      t.id,
      mid,
    ])
  }
  const [state] = await c.q(
    `select min(t.due_at) filter(where t.status='waiting') next_at,
 count(*) filter(where m.status in ('queued','sending','pending','retrying') or
 (m.status in ('sent','delivered','demo','read') and t.step+1<$3 and not exists(select from campaign_targets n where n.workspace_id=$1 and n.campaign_id=$2 and n.identity_id=t.identity_id and n.step=t.step+1)))::int pending
 from campaign_targets t left join messages m on m.workspace_id=t.workspace_id and m.id=t.message_id where t.workspace_id=$1 and t.campaign_id=$2`,
    [...args, steps.length]
  )
  const complete = !state.next_at && !state.pending && !due.length
  await c.q('update campaigns set status=$3,updated_at=now() where workspace_id=$1 and id=$2', [
    ...args,
    complete ? 'completed' : 'running',
  ])
  if (complete) {
    await spawnNextRecurrence(c, a)
  } else {
    const floor = Date.now() + Math.max(1000, (due.length * 60000) / a.rate)
    const poll = state.pending || !state.next_at ? Date.now() + 15000 : Infinity
    await schedule(c, a.id, new Date(Math.max(floor, Math.min(state.next_at?.getTime() ?? Infinity, poll))))
  }
  if (due.length || complete) await c.emit(complete ? 'campaign.completed' : 'campaign.updated', { id: a.id })
}

export const campaigns: Record<string, Action> = {
  'campaigns/list': {
    role: 'viewer',
    read: true,
    run: async (c) =>
      c.q(
        `select a.*,x.name account,
 (select count(*) from campaign_targets t where t.workspace_id=$1 and t.campaign_id=a.id and step=0)::int audience,
 (select count(*) from messages m where m.workspace_id=$1 and m.campaign_id=a.id and status in ('sent','delivered','read','demo'))::int sent,
 (select count(*) from conversions r where r.workspace_id=$1 and r.campaign_id=a.id)::int conversions
 from campaigns a left join connections x on x.workspace_id=a.workspace_id and x.id=a.connection_id where a.workspace_id=$1 order by a.created_at desc`,
        [c.wid]
      ),
  },
  'campaigns/preview': { role: 'editor', read: true, run: preview },
  'campaigns/create': { role: 'editor', run: create },
  'campaigns/approve': {
    role: 'admin',
    run: async (c, b) => {
      const args = [c.wid, uuid.parse(b.id)]
      const [a] = await c.q(
        `update campaigns set status='scheduled',approved_by=$3,approved_at=now(),updated_at=now()
         where workspace_id=$1 and id=$2 and status='pending_approval' returning id,scheduled_at`,
        [...args, c.uid || null]
      )
      if (!a) fail('This campaign is not awaiting approval', 409)
      const due = new Date(Math.max(Date.now(), new Date(a.scheduled_at).getTime()))
      await schedule(c, a.id, due)
      await c.emit('campaign.approved', { id: a.id, approvedBy: c.uid })
      return { id: a.id, status: 'scheduled' }
    },
  },
  'campaigns/cancel': {
    role: 'editor',
    run: async (c, b) => {
      const args = [c.wid, uuid.parse(b.id)]
      const [a] = await c.q(
        "update campaigns set status='cancelled',updated_at=now() where workspace_id=$1 and id=$2 and status in ('pending_approval','scheduled','running') returning id",
        args
      )
      if (!a) fail('This campaign can no longer be stopped')
      await c.q(
        "update campaign_targets set status='cancelled' where workspace_id=$1 and campaign_id=$2 and status='waiting'",
        args
      )
      await c.emit('campaign.cancelled', a)
      return a
    },
  },
  'campaigns/report': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const args = [c.wid, uuid.parse(b.id)]
      const offset = z.number().int().nonnegative().default(0).parse(b.offset)
      const groups = await c.q(
        `select t.variant,t.step,coalesce(m.status,case when t.status='queued' then 'expired' else t.status end) status,count(*)::int total from campaign_targets t left join messages m on m.workspace_id=t.workspace_id and m.id=t.message_id where t.workspace_id=$1 and t.campaign_id=$2 group by 1,2,3 order by 2,1,3`,
        args
      )
      const conversions = await c.q(
        'select variant,name,currency,sum(value) amount,count(*)::int total,count(distinct contact_id)::int people from conversions where workspace_id=$1 and campaign_id=$2 group by 1,2,3 order by 1,2,3',
        args
      )
      const recipients = await c.q(
        `select t.id,p.name,i.address,t.step,t.variant,coalesce(nullif(t.reason,''),m.meta->>'reason') reason,t.due_at,coalesce(m.status,case when t.status='queued' then 'expired' else t.status end) status from campaign_targets t join contacts p on p.workspace_id=t.workspace_id and p.id=t.contact_id join identities i on i.workspace_id=t.workspace_id and i.id=t.identity_id left join messages m on m.workspace_id=t.workspace_id and m.id=t.message_id where t.workspace_id=$1 and t.campaign_id=$2 order by t.due_at,t.id limit 31 offset $3`,
        [...args, offset]
      )
      return { groups, conversions, recipients: recipients.slice(0, 30), more: recipients.length > 30 }
    },
  },
}
