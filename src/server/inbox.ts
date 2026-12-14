import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { type Ctx, type Action, fail, id, hash } from './core'
import { currentComment, matchRule, testUsername } from './instagram'
import { eventTrigger } from '../shared/instagram'
import { approved } from './instagram-meta'
import { canMessageTikTok } from './channels.connect'
import { queueMessage } from './deliveries'
import { pauseConversation, trigger } from './engine'
import { suppressContact } from './crm-contacts'
import { allowed } from '../shared/policy'
import {
  channels,
  checkAttachment,
  defaultHours,
  defaultSlaMinutes,
  textLimits,
  type TeamHours,
} from '../shared/inbox'
import {
  extractMentionTokens,
  isOpen,
  messageTime,
  normalizeAddress,
  priority,
  schedule,
  stopped,
  teamName,
  upload,
  validateUpload,
} from './inbox-rules'
import { addDownload, fileRoutes, saveFile } from './inbox-files'
import { widgetActions, widgetRoutes } from './inbox-widget'

export type Incoming = {
  connectionId: string
  channel: string
  eventId: string
  address: string
  name?: string
  text: string
  type?: string
  media?: any
  meta?: any
  at?: string
}

export async function hours(c: Ctx): Promise<TeamHours> {
  const [settings] = await c.q('select config from inbox_settings where workspace_id=$1', [c.wid])
  return settings?.config || defaultHours
}

function slaMinutesFor(config: TeamHours, prio: string): number {
  const map = { ...defaultSlaMinutes, ...(config.slaMinutes || {}) }
  return map[prio as keyof typeof defaultSlaMinutes] || defaultSlaMinutes.normal
}

async function initialAssignment(c: Ctx, channel: string, conversationId: string) {
  const config = await hours(c)
  const rule = config.rules.find((rule) => rule.channel === '*' || rule.channel === channel)
  const prio = rule?.priority || 'normal'
  const slaDue = new Date(Date.now() + slaMinutesFor(config, prio) * 60000)
  if (!rule) {
    await c.q('update conversations set sla_due_at=$3 where workspace_id=$1 and id=$2', [
      c.wid,
      conversationId,
      slaDue,
    ])
    return
  }
  let user = null
  if (rule.assign && isOpen(config)) {
    // Serialize only the load-balancing decision, after the recipient lock.
    await c.q('select pg_advisory_xact_lock(hashtextextended($1,1))', [c.wid])
    const [agent] = await c.q(
      `select m.user_id from members m
      where m.workspace_id=$1 and m.available and m.role<>'viewer' and ($2='' or m.team=$2)
      order by (select count(*) from conversations q where q.workspace_id=m.workspace_id and q.status='open' and q.assignee_id=m.user_id),m.user_id limit 1`,
      [c.wid, rule.team]
    )
    user = agent?.user_id || null
  }
  await c.q(
    'update conversations set team=$3,priority=$4,assignee_id=$5,sla_due_at=$6 where workspace_id=$1 and id=$2',
    [c.wid, conversationId, rule.team, rule.priority, user, slaDue]
  )
}

export async function inbound(c: Ctx, e: Incoming) {
  const type = e.type || 'message'
  const address = normalizeAddress(e.channel, e.address)
  if (!address || !e.eventId || !channels.includes(e.channel)) fail('Incomplete inbound message')
  const [connection] = await c.q(
    "select id,config from connections where workspace_id=$1 and id=$2 and channel=$3 and status='connected'",
    [c.wid, e.connectionId, e.channel]
  )
  if (!connection) return { ignored: true }
  const digest = hash(JSON.stringify([c.wid, e.connectionId, e.eventId]))
  const [receipt] = await c.q(
    `insert into inbox_receipts(connection_id,digest) values($1,$2)
    on conflict(workspace_id,connection_id,digest) do nothing returning id`,
    [e.connectionId, digest]
  )
  if (!receipt) return { duplicate: true }
  const scope = [c.wid, e.connectionId, e.channel, address]
  await c.q('select pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(scope)])
  const find = `select id,contact_id,consent from identities where workspace_id=$1 and connection_id=$2 and channel=$3 and address=$4 for update`
  let [identity] = await c.q(find, scope)
  if (!identity) {
    const phone = e.channel === 'sms' ? address : e.channel === 'whatsapp' ? '+' + address : ''
    const email = e.channel === 'email' ? address : ''
    const name = e.name?.trim().slice(0, 160) || (e.channel === 'webchat' ? 'Website visitor' : address)
    const [person] = await c.q(
      'insert into contacts(name,email,phone,source) values($1,$2,$3,$4) returning id',
      [name, email, phone, e.channel]
    )
    ;[identity] = await c.q(
      `insert into identities(connection_id,channel,address,contact_id) values($1,$2,$3,$4)
      on conflict(workspace_id,connection_id,channel,address) do nothing returning id,contact_id,consent`,
      [e.connectionId, e.channel, address, person.id]
    )
    if (!identity) {
      // A concurrent import may have inserted this exact identity outside our advisory lock.
      await c.q('delete from contacts where workspace_id=$1 and id=$2', [c.wid, person.id])
      ;[identity] = await c.q(find, scope)
    } else {
      await c.emit('contact.created', { contactId: person.id })
    }
  }
  const contactId = identity.contact_id
  const identityId = identity.id
  const instagram = e.channel === 'instagram'
  const referral = type === 'referral' && (instagram
    ? e.meta?.instagramWindow === true
    : ['messenger', 'whatsapp', 'tiktok'].includes(e.channel) && !!e.at && e.meta?.replyWindow === true)
  const at = messageTime(referral ? 'message' : type, e.at)
  if (at)
    await c.q(
      'update identities set last_inbound=greatest(last_inbound,$3) where workspace_id=$1 and id=$2',
      [c.wid, identityId, at]
    )
  const [created] = await c.q(
    `insert into conversations(contact_id,identity_id,unread)
    values($1,$2,1) on conflict(workspace_id,identity_id) do nothing returning id,human`,
    [contactId, identityId]
  )
  const convo =
    created ||
    (
      await c.q(
        `update conversations set status='open',unread=unread+1,updated_at=clock_timestamp()
    where workspace_id=$1 and identity_id=$2 returning id,human`,
        [c.wid, identityId]
      )
    )[0]
  const conversationId = convo.id
  if (created) await initialAssignment(c, e.channel, conversationId)
  const meta = { ...e.meta, type }
  const text = e.text || ''
  const [message] = await c.q(
    `insert into messages(conversation_id,direction,body,provider_id,media,meta,key,created_at)
    values($1,'in',$2,$3,$4,$5,$6,clock_timestamp()) returning id`,
    [conversationId, text, e.eventId, e.media || {}, meta, 'in:' + digest]
  )
  const received = { contactId, identityId, conversationId, channel: e.channel, messageId: message.id }
  await c.emit('message.received', received)
  if (
    (['message', 'story', 'mention'].includes(type) || (referral && !meta.referralOnly)) &&
    (stopped(text) || meta.action === 'STOP')
  ) {
    await suppressContact(c, contactId, 'Inbound STOP · ' + e.channel)
    return { ...received, suppressed: true }
  }
  if (type === 'referral' && !referral && ['whatsapp', 'messenger', 'tiktok'].includes(e.channel)) return received
  if (!convo.human && identity.consent !== 'revoked') {
    const [person] = await c.q('select suppressed from contacts where workspace_id=$1 and id=$2', [
      c.wid,
      contactId,
    ])
    if (person.suppressed) return received
    const event = {
      type,
      eventId: digest,
      contactId,
      identityId,
      conversationId,
      channel: e.channel,
      text,
      meta,
    }
    const triggerType = instagram && connection.config?.unified && eventTrigger(type, meta.live)
    if (triggerType) {
      if (type === 'referral' && !referral) return received
      const reply = await matchRule(
        c,
        connection.id,
        text,
        { ...meta, eventAt: e.at, eventId: digest },
        triggerType
      )
      if (type === 'comment') {
        // An account rule owns a matching comment. Unmatched comments may
        // enter Studio only after the admin explicitly enables that route.
        if (reply) await queueMessage(c, { identityId, ...reply })
        else if (
          !meta.live &&
          !testUsername() &&
          approved() &&
          connection.config.studioCommentsAt &&
          currentComment(meta.commentAt, new Date(connection.config.studioCommentsAt))
        )
          await trigger(c, event)
        return received
      }
      // A correlated wait has priority over new guided and graph responses.
      if (reply) {
        const consumed = await trigger(c, event, true)
        if (!consumed) await queueMessage(c, { identityId, ...reply })
        return received
      }
    }
    await trigger(c, event)
  }
  return received
}

const queueInput = z.object({
  queue: z.enum(['all', 'open', 'unread', 'mine', 'unassigned', 'human', 'resolved']).default('open'),
  channel: z.enum(channels).optional(),
  search: z.string().trim().max(160).default(''),
  team: teamName.optional(),
  priority: priority.optional(),
  label: z.string().trim().max(64).optional(),
  folder: z.string().trim().max(64).optional(),
  offset: z.int().min(0).max(10000000).default(0),
})
const queueWhere = {
  all: 'true',
  open: "v.status='open'",
  resolved: "v.status='resolved'",
  unread: 'v.unread>0',
  mine: "v.status='open' and v.assignee_id=$2",
  unassigned: "v.status='open' and v.assignee_id is null",
  human: "v.status='open' and v.human",
}
async function list(c: Ctx, b: any) {
  const p = queueInput.parse(b)
  const args = [
    c.wid,
    c.uid || null,
    p.channel || null,
    p.team || null,
    p.priority || null,
    p.label || null,
    p.search,
    p.folder || null,
  ]
  const filter = `from conversations v
    join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id
    join contacts a on a.workspace_id=v.workspace_id and a.id=v.contact_id
    where v.workspace_id=$1 and ($3::text is null or i.channel=$3) and ($4::text is null or v.team=$4)
    and ($5::text is null or v.priority=$5) and ($6::text is null or $6=any(v.labels))
    and ($8::text is null or v.folder=$8)
    and ($7='' or position(lower($7) in lower(concat_ws(' ',a.name,a.email,a.phone,i.address,array_to_string(v.labels,' '))))>0
      or exists (select 1 from messages s where s.workspace_id=v.workspace_id and s.conversation_id=v.id and position(lower($7) in lower(s.body))>0))`
  const counts = Object.entries(queueWhere)
    .map(([name, clause]) => 'count(*) filter(where ' + clause + ')::int as "' + name + '"')
    .join(',')
  // Profile and identity tables do not affect the unfiltered queue counts.
  // Both joins are guaranteed by tenant-qualified foreign keys.
  const [totals] =
    p.channel || p.search
      ? await c.q('select ' + counts + ' ' + filter, args)
      : await c.q(
          `select ${counts} from conversations v where v.workspace_id=$1
        and ($3::text is null or v.team=$3) and ($4::text is null or v.priority=$4)
        and ($5::text is null or $5=any(v.labels)) and ($6::text is null or v.folder=$6)`,
          [c.wid, c.uid || null, p.team || null, p.priority || null, p.label || null, p.folder || null]
        )
  const conversations = await c.q(
    `select v.id,v.updated_at,v.unread,v.status,v.priority,v.labels,v.assignee_id,v.human,v.team,v.folder,
    v.sla_due_at,(v.status='open' and v.first_reply_at is null and v.sla_due_at is not null and v.sla_due_at<now()) as sla_breached,
    v.assignee_id=$2::uuid as mine,
    a.name,i.channel,(select jsonb_build_object('body',left(x.body,160),'direction',x.direction,'kind',x.media->>'type')
      from messages x where x.workspace_id=v.workspace_id and x.conversation_id=v.id order by x.created_at desc,x.id desc limit 1) as last
    ${filter} and (${queueWhere[p.queue]})
    order by v.updated_at desc,v.id desc limit 40 offset $9`,
    [...args, p.offset]
  )
  return { totals, conversations, offset: p.offset, queue: p.queue }
}

// Mirror the delivery worker's live-send restrictions before enqueuing a
// manual message. A rejected private reply must not consume a comment.
async function manualBlock(c: Ctx, v: any): Promise<string | null> {
  if (v.configured_only) return 'Finish registering this account before replying.'
  if (v.channel === 'tiktok') {
    const [connection] = await c.q('select * from connections where workspace_id=$1 and id=$2', [c.wid, v.connection_id])
    if (!canMessageTikTok(connection)) return 'TikTok Business Messaging is unavailable for this account.'
  }
  if (v.suppressed || v.consent === 'revoked') return 'Contact has opted out.'
  if (v.connection_status !== 'connected')
    return v.unified ? 'Reconnect Instagram to reply.' : 'This channel is offline.'
  if (v.unified && !c.demo) {
    if (v.expires_at && !(Date.parse(v.expires_at) > Date.now()))
      return 'Reconnect Instagram. Access has expired.'
    if (!approved()) return 'Instagram sending is disabled by the installation owner.'
    if (testUsername()) return 'Test mode allows automated replies to the approved commenter only.'
  }
  return null
}

const threadInput = z.object({ id: z.uuid(), before: z.uuid().optional() })
async function thread(c: Ctx, b: any) {
  const p = threadInput.parse(b)
  const [detail] = await c.q(
    `select v.*,a.name,a.email,a.phone,a.stage,a.source,a.tags,a.fields,a.score,a.suppressed,
    (v.status='open' and v.first_reply_at is null and v.sla_due_at is not null and v.sla_due_at<now()) as sla_breached,
    i.channel,i.consent,i.last_inbound,i.address,i.connection_id,k.name as connection,k.status as connection_status,
    (i.channel='instagram' and coalesce(k.config->>'unified','false')='true') as unified,
    k.config->'configuredOnly' as configured_only, k.config->>'expiresAt' as expires_at
    from conversations v join contacts a on a.id=v.contact_id and a.workspace_id=v.workspace_id
    join identities i on i.id=v.identity_id and i.workspace_id=v.workspace_id
    left join connections k on k.workspace_id=v.workspace_id and k.id=i.connection_id where v.workspace_id=$1 and v.id=$2`,
    [c.wid, p.id]
  )
  if (!detail) fail('Conversation unavailable', 404)
  if (detail.channel === 'webchat') delete detail.address
  const messages = await c.q(
    `select m.id,m.body,m.media,m.direction,m.created_at,m.status,m.run_id,m.campaign_id,
    m.meta->>'type' event_type,m.meta->>'reason' error,m.meta->'buttons' buttons,m.meta->'quickReplies' quick_replies,
    m.meta->'carousel' carousel,m.meta->>'readAt' as read_at,m.meta->>'commentAt' as comment_at,
    m.meta->'mentions' mentions,
    case when m.direction='in' and m.meta->>'type'='comment' and m.meta ? 'commentId'
      then not exists (select from messages reply where reply.workspace_id=m.workspace_id and reply.conversation_id=m.conversation_id
        and reply.direction='out' and reply.meta->>'commentId'=m.meta->>'commentId') else false end as private_eligible,
    u.name as sender,f.id attachment_id from messages m
    left join users u on u.id=m.user_id
    left join inbox_files f on f.message_id=m.id and f.workspace_id=m.workspace_id
    where m.workspace_id=$1 and m.conversation_id=$2
      and ($3::uuid is null or (m.created_at,m.id)<(select created_at,id from messages
        where workspace_id=$1 and conversation_id=$2 and id=$3))
    order by m.created_at desc,m.id desc limit 61`,
    [c.wid, p.id, p.before || null]
  )
  const runs = await c.q(
    `select r.id,r.flow_id,f.name as flow_name,r.status,r.pause_reason,r.updated_at
     from flow_runs r join flows f on f.workspace_id=r.workspace_id and f.id=r.flow_id
     where r.workspace_id=$1 and (r.conversation_id=$2 or r.contact_id=$3)
     order by r.updated_at desc limit 10`,
    [c.wid, p.id, detail.contact_id]
  )
  const templates =
    detail.channel === 'whatsapp' && detail.consent === 'granted' && !detail.suppressed
      ? await c.q(
          "select id,name,language,body from whatsapp_templates where workspace_id=$1 and connection_id=$2 and status='APPROVED' and usable order by name,language",
          [c.wid, detail.connection_id]
        )
      : []
  const restricted = await manualBlock(c, detail)
  delete detail.expires_at
  const blocked =
    restricted ||
    allowed({
      channel: detail.channel,
      meta: { tiktokMessagingEligible: detail.channel === 'tiktok' },
      consent: detail.consent,
      suppressed: detail.suppressed,
      lastInbound: detail.last_inbound,
      human: detail.human,
      manual: true,
    })
  return {
    detail,
    runs,
    templates,
    messages: messages
      .slice(0, 60)
      .reverse()
      .map((m) => addDownload(c, m)),
    more: messages.length > 60,
    restricted,
    blocked,
  }
}

const change = z.object({
  id: z.uuid(),
  assigneeId: z.uuid().nullable().optional(),
  team: teamName.optional(),
  priority: priority.optional(),
  folder: z.string().trim().max(64).optional(),
  labels: z.array(z.string().trim().min(1).max(48)).max(30).optional(),
  status: z.enum(['open', 'resolved']).optional(),
  human: z.boolean().optional(),
  read: z.boolean().optional(),
  seen: z.uuid().optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
})
async function update(c: Ctx, b: any) {
  const p = change.parse(b)
  const [v] = await c.q('select * from conversations where workspace_id=$1 and id=$2 for update', [
    c.wid,
    p.id,
  ])
  if (!v) fail('Conversation unavailable', 404)
  if (p.expectedUpdatedAt && new Date(v.updated_at).toISOString() !== p.expectedUpdatedAt)
    fail('This conversation was updated by another teammate. Reload to review changes.', 409)
  if (p.assigneeId) {
    const [agent] = await c.q(
      "select 1 from members where workspace_id=$1 and user_id=$2 and role<>'viewer'",
      [c.wid, p.assigneeId]
    )
    if (!agent) fail('Choose an agent in this workspace')
  }
  // Do not clear newer arrivals if the client read an older snapshot.
  if ((p.read || p.status === 'resolved') && p.seen) {
    const [latest] = await c.q(
      'select id from messages where workspace_id=$1 and conversation_id=$2 order by created_at desc,id desc limit 1',
      [c.wid, p.id]
    )
    if (latest?.id !== p.seen) return { stale: true }
  }
  const unread = p.read || p.status === 'resolved' ? 0 : p.read === false ? Math.max(v.unread, 1) : v.unread
  await c.q(
    `update conversations set assignee_id=$3,team=$4,priority=$5,labels=$6,human=$7,status=$8,unread=$9,folder=$11,
    updated_at=case when $10 then updated_at else clock_timestamp() end where workspace_id=$1 and id=$2`,
    [
      c.wid,
      p.id,
      p.assigneeId === undefined ? v.assignee_id : p.assigneeId,
      p.team ?? v.team,
      p.priority ?? v.priority,
      p.labels ? [...new Set(p.labels)] : v.labels,
      p.human ?? v.human,
      p.status ?? v.status,
      unread,
      p.read !== undefined,
      p.folder ?? v.folder ?? '',
    ]
  )
  if (p.human && !v.human) await pauseConversation(c, p.id)
  await c.emit('conversation.updated', { conversationId: p.id })
  return { ok: true }
}

const compose = z.object({
  id: z.uuid(),
  key: z.uuid(),
  note: z.boolean().default(false),
  body: z.string().trim().max(10000).default(''),
  file: upload.optional(),
  templateId: z.uuid().optional(),
  comment: z.uuid().optional(),
})
async function send(c: Ctx, b: any) {
  const p = compose.parse(b)
  if ((p.comment || p.templateId) && (p.note || p.file || (p.comment && p.templateId)))
    fail('Use a single text reply')
  if (!p.body && !p.file) fail('Add a message or an attachment')
  const [v] = await c.q(
    `select v.*,i.channel,i.consent,i.last_inbound,i.connection_id,a.suppressed,k.status as connection_status,
    (i.channel='instagram' and coalesce(k.config->>'unified','false')='true') as unified,
    k.config->'configuredOnly' as configured_only, k.config->>'expiresAt' as expires_at from conversations v
    join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id
    join contacts a on a.workspace_id=v.workspace_id and a.id=v.contact_id
    left join connections k on k.workspace_id=v.workspace_id and k.id=i.connection_id
    where v.workspace_id=$1 and v.id=$2 for update of v`,
    [c.wid, p.id]
  )
  if (!v) fail('Conversation unavailable', 404)
  const key = 'agent:' + c.uid + ':' + p.id + ':' + p.key
  const [prior] = await c.q('select id from messages where workspace_id=$1 and key=$2', [c.wid, key])
  if (prior) return { id: prior.id, duplicate: true }
  const file = p.file ? validateUpload(p.file) : null
  if (p.file && !file) fail('Invalid file content or file over 2 MB')
  const attachmentId = id()
  const media = file ? { attachmentId, name: file.name, type: file.type } : {}
  let messageId: string
  if (p.note) {
    const tokens = extractMentionTokens(p.body)
    let mentioned: { id: string; name: string }[] = []
    if (tokens.length) {
      const members = await c.q<{ id: string; name: string; email: string }>(
        `select u.id,u.name,u.email from members m join users u on u.id=m.user_id where m.workspace_id=$1`,
        [c.wid]
      )
      mentioned = members
        .filter((m) => {
          const email = m.email.toLowerCase()
          const local = email.split('@')[0]
          const handle = m.name.toLowerCase().replace(/\s+/g, '.')
          const first = m.name.toLowerCase().split(/\s+/)[0]
          return tokens.some((t) => t === email || t === local || t === handle || t === first)
        })
        .map((m) => ({ id: m.id, name: m.name }))
    }
    const [note] = await c.q(
      `insert into messages(conversation_id,direction,status,user_id,body,media,meta,key,created_at)
      values($1,'note','internal',$2,$3,$4,$5,$6,clock_timestamp()) returning id`,
      [p.id, c.uid, p.body, media, mentioned.length ? { mentions: mentioned } : {}, key]
    )
    messageId = note.id
    for (const target of mentioned) {
      await c.q(
        `insert into inbox_mentions(conversation_id,message_id,mentioned_user_id,author_id)
         values($1,$2,$3,$4) on conflict do nothing`,
        [p.id, messageId, target.id, c.uid || null]
      )
    }
    await c.q('update conversations set updated_at=clock_timestamp() where workspace_id=$1 and id=$2', [
      c.wid,
      p.id,
    ])
    await c.emit('message.note', {
      conversationId: p.id,
      messageId,
      mentions: mentioned.map((m) => m.id),
    })
  } else {
    if (p.body.length > textLimits[v.channel])
      fail('Shorten this message to ' + textLimits[v.channel] + ' characters')
    if (v.status === 'resolved') fail('Reopen this conversation to reply')
    const restricted = await manualBlock(c, v)
    if (restricted) fail(restricted)
    if (v.unified && Buffer.byteLength(p.body, 'utf8') > 1000)
      fail('Shorten the Instagram message to fit 1,000 bytes.')
    if (p.comment && file) fail('Private comment replies must be text only.')
    const meta: Record<string, any> = {}
    if (p.comment) {
      const [comment] = await c.q(
        `select meta from messages where workspace_id=$1 and conversation_id=$2 and id=$3
        and direction='in' and meta->>'type'='comment'`,
        [c.wid, p.id, p.comment]
      )
      if (!['instagram', 'messenger'].includes(v.channel) || !comment?.meta.commentId)
        fail('Choose an Instagram or Facebook comment in this conversation')
      const [used] = await c.q(
        `select id from messages where workspace_id=$1 and conversation_id=$2 and direction='out'
        and meta->>'commentId'=$3 limit 1`,
        [c.wid, p.id, comment.meta.commentId]
      )
      if (used) fail('A private reply has already been requested for this comment')
      Object.assign(meta, {
        commentId: comment.meta.commentId,
        commentAt: comment.meta.commentAt,
        live: comment.meta.live,
        ...(v.unified && {
          liveEntitled: comment.meta.liveEntitled,
          mediaId: comment.meta.mediaId,
          accountGeneration: comment.meta.accountGeneration,
          testUsername: comment.meta.testUsername,
        }),
      })
    }
    if (p.templateId) {
      const [template] = await c.q(
        `select name,language,body from whatsapp_templates where workspace_id=$1 and connection_id=$2 and id=$3
        and status='APPROVED' and usable`,
        [c.wid, v.connection_id, p.templateId]
      )
      if (v.channel !== 'whatsapp' || !template || template.body !== p.body)
        fail('Use the current approved WhatsApp template')
      meta.template = { name: template.name, language: template.language }
    }
    const reason = allowed({
      meta: { ...meta, tiktokMessagingEligible: v.channel === 'tiktok' },
      channel: v.channel,
      consent: v.consent,
      suppressed: v.suppressed,
      lastInbound: v.last_inbound,
      human: v.human,
      manual: true,
    })
    if (reason) fail(reason)
    if (file) {
      const error = checkAttachment(v.channel, file.type, p.body)
      if (error) fail(error)
    }
    messageId = await queueMessage(c, {
      identityId: v.identity_id,
      key,
      body: p.body,
      userId: c.uid,
      media,
      meta,
    })
  }
  if (file) await saveFile(c, messageId, attachmentId, file)
  return { id: messageId }
}

async function preferences(c: Ctx) {
  const agents = await c.q(
    `select u.id,u.name,m.team,m.available from members m join users u on u.id=m.user_id
    where m.workspace_id=$1 and m.role<>'viewer' order by u.name`,
    [c.wid]
  )
  const replies = await c.q('select id,title,body from inbox_replies where workspace_id=$1 order by title', [
    c.wid,
  ])
  const teams = await c.q(
    "select distinct team from conversations where workspace_id=$1 and team<>'' order by team",
    [c.wid]
  )
  const folders = await c.q(
    "select distinct folder from conversations where workspace_id=$1 and folder<>'' order by folder",
    [c.wid]
  )
  const views = await c.q(
    `select id,name,folder,filters,shared,user_id from inbox_views
     where workspace_id=$1 and (shared or user_id=$2) order by shared desc, name asc`,
    [c.wid, c.uid || null]
  )
  const config = await hours(c)
  return {
    config,
    open: isOpen(config),
    agents,
    replies,
    views,
    folders: [...new Set([...folders.map((f) => f.folder), ...views.map((v) => v.folder).filter(Boolean)])],
    teams: [
      ...new Set(
        [
          ...teams.map((t) => t.team),
          ...agents.map((a) => a.team),
          ...config.rules.map((r) => r.team),
        ].filter(Boolean)
      ),
    ],
  }
}
async function report(c: Ctx) {
  const rows = await c.q(
    `with inbound as (
      select conversation_id,min(created_at) as started from messages where workspace_id=$1 and direction='in'
      group by conversation_id having min(created_at)>now()-interval '30 days'
    ), times as (
      select i.channel,extract(epoch from min(m.created_at)-b.started) as seconds
      from inbound b join conversations v on v.id=b.conversation_id and v.workspace_id=$1
      join identities i on i.id=v.identity_id and i.workspace_id=$1
      left join messages m on m.workspace_id=$1 and m.conversation_id=b.conversation_id and m.direction='out'
        and m.user_id is not null and m.created_at>=b.started and m.status in ('sent','delivered','read','demo')
      group by i.channel,b.conversation_id,b.started
    ) select channel,count(*)::int as started,count(seconds)::int answered,
      round(avg(seconds))::int as average,round(percentile_cont(0.5) within group(order by seconds))::int as median
    from times group by grouping sets ((channel),()) order by channel nulls first`,
    [c.wid]
  )
  return { rows }
}

const viewInput = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(80),
  folder: z.string().trim().max(64).default(''),
  shared: z.boolean().default(false),
  filters: z
    .object({
      queue: z.enum(['all', 'open', 'unread', 'mine', 'unassigned', 'human', 'resolved']).optional(),
      channel: z.enum(channels).optional(),
      team: teamName.optional(),
      priority: priority.optional(),
      label: z.string().trim().max(64).optional(),
      folder: z.string().trim().max(64).optional(),
    })
    .default({}),
})

export const actions: Record<string, Action> = {
  ...widgetActions,
  'inbox/list': { role: 'viewer', read: true, run: list },
  'inbox/thread': { role: 'viewer', read: true, run: thread },
  'inbox/preferences': { role: 'viewer', read: true, run: preferences },
  'inbox/report': { role: 'viewer', read: true, run: report },
  'inbox/update': { role: 'agent', run: update },
  'inbox/send': { role: 'agent', run: send },
  'inbox/views': {
    role: 'viewer',
    read: true,
    run: (c) =>
      c.q(
        `select id,name,folder,filters,shared,user_id,created_at from inbox_views
         where workspace_id=$1 and (shared or user_id=$2) order by shared desc, name asc`,
        [c.wid, c.uid || null]
      ),
  },
  'inbox/save-view': {
    role: 'agent',
    run: async (c, b) => {
      const p = viewInput.parse(b)
      if (p.shared && !['admin', 'owner', 'editor'].includes(c.role))
        fail('Only editors and administrators can share saved views.', 403)
      const [row] = p.id
        ? await c.q(
            `update inbox_views set name=$3,folder=$4,filters=$5,shared=$6
             where workspace_id=$1 and id=$2 and (user_id=$7 or $8) returning id`,
            [c.wid, p.id, p.name, p.folder, p.filters, p.shared, c.uid, ['admin', 'owner'].includes(c.role)]
          )
        : await c.q(
            `insert into inbox_views(user_id,name,folder,filters,shared) values($1,$2,$3,$4,$5) returning id`,
            [c.uid, p.name, p.folder, p.filters, p.shared]
          )
      if (!row) fail('Saved view unavailable', 404)
      await c.emit('inbox.views')
      return row
    },
  },
  'inbox/delete-view': {
    role: 'agent',
    run: async (c, b) => {
      const { id: viewId } = z.object({ id: z.uuid() }).parse(b)
      const [deleted] = await c.q(
        `delete from inbox_views where workspace_id=$1 and id=$2 and (user_id=$3 or $4) returning id`,
        [c.wid, viewId, c.uid, ['admin', 'owner'].includes(c.role)]
      )
      if (!deleted) fail('Saved view unavailable', 404)
      await c.emit('inbox.views')
      return { ok: true }
    },
  },
  'inbox/mentions': {
    role: 'viewer',
    read: true,
    run: (c) =>
      c.q(
        `select im.id,im.conversation_id,im.message_id,im.read_at,im.created_at,u.name as author_name,left(m.body,180) as excerpt
         from inbox_mentions im
         join messages m on m.workspace_id=im.workspace_id and m.id=im.message_id
         left join users u on u.id=im.author_id
         where im.workspace_id=$1 and im.mentioned_user_id=$2
         order by im.created_at desc limit 50`,
        [c.wid, c.uid]
      ),
  },
  'inbox/availability': {
    role: 'agent',
    run: async (c, b) => {
      const { available } = z.object({ available: z.boolean() }).parse(b)
      await c.q('update members set available=$3 where workspace_id=$1 and user_id=$2', [
        c.wid,
        c.uid,
        available,
      ])
      await c.emit('inbox.availability', { userId: c.uid })
      return { ok: true }
    },
  },
  'inbox/settings': {
    role: 'admin',
    run: async (c, b) => {
      const config = schedule.parse(b)
      await c.q(
        'insert into inbox_settings(config) values($1) on conflict(workspace_id) do update set config=excluded.config',
        [config]
      )
      await c.emit('inbox.settings')
      return { ok: true }
    },
  },
  'inbox/reply': {
    role: 'agent',
    run: async (c, b) => {
      const p = z
        .object({
          id: z.uuid().optional(),
          title: z.string().trim().min(1).max(100),
          body: z.string().trim().min(1).max(10000),
        })
        .parse(b)
      const [row] = p.id
        ? await c.q(
            'update inbox_replies set title=$3,body=$4 where workspace_id=$1 and id=$2 returning id',
            [c.wid, p.id, p.title, p.body]
          )
        : await c.q('insert into inbox_replies(title,body) values($1,$2) returning id', [p.title, p.body])
      if (!row) fail('Saved reply unavailable', 404)
      await c.emit('inbox.replies')
      return row
    },
  },
  'inbox/delete-reply': {
    role: 'agent',
    run: async (c, b) => {
      const p = z.object({ id: z.uuid() }).parse(b)
      await c.q('delete from inbox_replies where workspace_id=$1 and id=$2', [c.wid, p.id])
      await c.emit('inbox.replies')
      return { ok: true }
    },
  },
}

export function routes(app: FastifyInstance) {
  fileRoutes(app)
  widgetRoutes(app, inbound, hours)
}
