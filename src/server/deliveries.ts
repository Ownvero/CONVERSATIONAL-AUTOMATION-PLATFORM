import { type Ctx, fail, tenant, hash } from './core'
import * as instagram from './instagram'
import { canMessageTikTok } from './channels.connect'
import { allowed } from '../shared/policy'
import { inQuietHours, nextQuietHoursEnd } from '../shared/crm'
import { freshMedia } from './inbox-files'
type Outgoing = {
  identityId: string
  body: string
  key: string
  media?: any
  runId?: string
  campaignId?: string
  userId?: string
  meta?: any
}
export async function queueMessage(c: Ctx, m: Outgoing): Promise<string> {
  const [person] = await c.q('select contact_id from identities where workspace_id=$1 and id=$2', [
    c.wid,
    m.identityId,
  ])
  if (!person) fail('Choose an identity in this workspace.')
  const [conversation] = await c.q(
    `insert into conversations(contact_id,identity_id) values($1,$2)
 on conflict(workspace_id,identity_id) do update set updated_at=clock_timestamp() returning id`,
    [person.contact_id, m.identityId]
  )
  const [message] = await c.q(
    `insert into messages(conversation_id,direction,body,media,meta,key,user_id,run_id,campaign_id,status,created_at)
 values($1,'out',$2,$3,$4,$5,$6,$7,$8,'queued',clock_timestamp()) on conflict(workspace_id,key) do nothing returning id`,
    [
      conversation.id,
      m.body,
      m.media || {},
      m.meta || {},
      m.key,
      m.userId || null,
      m.runId || null,
      m.campaignId || null,
    ]
  )
  if (!message)
    return (await c.q('select id from messages where workspace_id=$1 and key=$2', [c.wid, m.key]))[0].id
  await c.job('send', { messageId: message.id }, 'send:' + message.id)
  await c.emit('message.queued', { conversationId: conversation.id, messageId: message.id })
  return message.id
}
async function settle(c: Ctx, m: any, status: string, reason: string = '', providerId?: string) {
  await c.q(
    `update messages set status=$2,meta=meta||$3::jsonb,provider_id=coalesce($4,provider_id) where id=$1 and status in ('queued','sending')`,
    [m.id, status, reason ? { reason } : {}, providerId || null]
  )
  if (['demo', 'sent'].includes(status)) {
    await c.q(
      'update conversations set first_reply_at=coalesce(first_reply_at,clock_timestamp()),updated_at=clock_timestamp() where id=$1',
      [m.conversation_id]
    )
    if (m.campaign_id) await c.emit('campaign.sent', { campaignId: m.campaign_id, messageId: m.id })
  }
  await c.emit('message.' + status, { messageId: m.id, conversationId: m.conversation_id })
}
// Serialize with consent changes, handoff, account disconnect, permission
// removal and cancellation. Lock optional rows inside LATERAL subqueries so
// missing rows still reach deny(). A lost reservation never authorizes a send.
async function load(c: Ctx, id: string) {
  return (
    await c.q(
      `select to_jsonb(m) m,to_jsonb(i) i,to_jsonb(n) n,v.human,actor.role,
       (p.suppressed or exists(select from crm_suppressions where fingerprint=crm_fingerprint(i.workspace_id,i.channel,i.address))) suppressed,
       ca.rate,ca.status campaign,ca.quiet_hours,r.status run,r.flow
       from messages m join conversations v on v.id=m.conversation_id
       join identities i on i.id=v.identity_id join contacts p on p.id=i.contact_id
       left join lateral (select * from connections where id=i.connection_id and channel=i.channel for share) n on true
       left join lateral (select rate,status,quiet_hours from campaigns where id=m.campaign_id for share) ca on true
       left join lateral (select role from members where user_id=m.user_id and workspace_id=m.workspace_id for share) actor on true
       left join lateral (select a.status,f.status flow from flow_runs a join flows f on f.id=a.flow_id
                          where a.id=m.run_id for share of f,a) r on true
       where m.id=$1 and m.workspace_id=$2 for update of m for share of p,i for no key update of v`,
      [id, c.wid]
    )
  )[0]
}
function deny(row: any) {
  const { m, i, n } = row
  if (n?.status !== 'connected' || n.config?.configuredOnly || n.config?.revoked) return 'Channel is offline.'
  if (n.config?.expiresAt && !(Date.parse(n.config.expiresAt) > Date.now())) return 'Credentials expired.'
  if (m.user_id && (!row.role || row.role === 'viewer')) return 'Sender no longer has inbox access.'
  if (m.campaign_id && row.campaign !== 'running') return 'Campaign stopped.'
  if ((m.campaign_id || m.meta.marketing) && i.purposes?.marketing && i.purposes.marketing !== 'granted')
    return 'Marketing permission was withdrawn.'
  if (m.run_id && (!row.run || ['cancelled', 'failed'].includes(row.run))) return 'Automation stopped.'
  return allowed({
    channel: i.channel,
    consent: i.consent,
    lastInbound: i.last_inbound,
    suppressed: row.suppressed,
    human: row.human,
    manual: !!m.user_id,
    campaign: !!m.campaign_id || !!m.meta.marketing,
    meta: i.channel === 'tiktok' ? { ...m.meta, tiktokMessagingEligible: canMessageTikTok(n) } : m.meta,
  })
}
function isUnified(row: any) {
  return row.i.channel === 'instagram' && row.n?.config?.unified === true
}
function kindOf(m: any) {
  return m.meta.commentId ? 'private' : 'message'
}
async function block(c: Ctx, row: any, status: string, detail: string) {
  if (isUnified(row)) await instagram.record(c, row.n, row.m, kindOf(row.m), status, detail)
  await settle(c, row.m, status, detail)
}
async function slot(c: Ctx, key: string, ms: number) {
  const ok = await c.q(
    `insert into rate_slots(key,next_at) values($1,clock_timestamp()+$2::int * interval '1 millisecond')
 on conflict(workspace_id,key) do update set next_at=excluded.next_at where rate_slots.next_at<=clock_timestamp() returning key`,
    [key, ms]
  )
  if (!ok.length) return (await c.q('select next_at from rate_slots where key=$1', [key]))[0].next_at as Date
}
// An exhausted job must not leave a reserved attempt permanently marked as
// sending. Keep the inbox DM untouched if only the public follow-up failed.
export async function deadDelivery(c: Ctx, mid: string, publicReply: boolean) {
  const [row] = await c.q(
    publicReply
      ? `update instagram_public set status=case when status='sending' then 'uncertain' else 'failed' end
        where message_id=$1 and status in ('sending','queued') returning status`
      : `update messages set status=case when status='sending' then 'uncertain' else 'failed' end
        where id=$1 and status in ('sending','queued') returning status`,
    [mid]
  )
  if (row?.status === 'uncertain') {
    const attempts = await c.q(
      `update instagram_activity set status='uncertain',detail='Delivery was interrupted. Check Instagram before taking any action.'
       where message_id=$1 and status='sending' and (kind in ('public','fallback'))=$2 returning connection_id,kind`,
      [mid, publicReply]
    )
    for (const attempt of attempts)
      await c.emit('instagram.attempt', {
        connectionId: attempt.connection_id,
        kind: attempt.kind,
        status: 'uncertain',
      })
  }
}

// Lock the *current* claim in each transaction. A worker may have been
// suspended before reservation or between reservation and the outbound call.
// Finalising the job in the result transaction also persists any retry clock
// with its provider response, even if the worker stops immediately at COMMIT.
export type DeliveryLease = {
  lock: (c: Ctx) => Promise<boolean>
  finish: (c: Ctx, schedule?: Date | 'retry') => Promise<void>
}
type StageResult = 'reserved' | 'retry' | Date | void
async function deliveryStage(
  wid: string,
  claim: DeliveryLease | undefined,
  step: (c: Ctx) => Promise<StageResult>
) {
  return tenant(wid, async (c) => {
    if (claim && !(await claim.lock(c))) return
    const result = await step(c)
    if (claim && result !== 'reserved') await claim.finish(c, result || undefined)
    return result
  })
}

export async function dispatch(
  wid: string,
  mid: string,
  attempt: number,
  provider?: typeof import('./channels').send,
  claim?: DeliveryLease
): Promise<Date | undefined> {
  // Commit intent before crossing a network boundary. A replay of an unacknowledged attempt never sends again.
  const reservation = await deliveryStage(wid, claim, async (c) => {
    const row = await load(c, mid)
    if (!row) return
    const { m, i, n } = row
    if (m.status === 'sending')
      return block(c, row, 'uncertain', 'Delivery was interrupted. Check the provider before reconciling.')
    if (m.status !== 'queued') return
    const reason = deny(row) || (isUnified(row) && (await instagram.guard(c, n, m)))
    if (reason) return block(c, row, 'blocked', reason)
    if (row.run === 'paused' || row.flow === 'paused') return new Date(Date.now() + 30000)
    if (m.campaign_id) {
      if (inQuietHours(row.quiet_hours)) return nextQuietHoursEnd(row.quiet_hours)
      const defer = await slot(c, 'campaign:' + m.campaign_id, Math.ceil(60000 / row.rate))
      if (defer) return defer
    }
    if (!c.demo && i.channel !== 'webchat') {
      const defer = await slot(
        c,
        'channel:' + n.id,
        ({ email: 500, sms: 1000, telegram: 60, whatsapp: 100 } as Record<string, number>)[i.channel] || 200
      )
      if (defer) return defer
    }
    if (m.meta.commentId) {
      const [record] = await c.q(
        `insert into private_replies(connection_id,comment_hash,message_id) values($1,$2,$3)
     on conflict(workspace_id,connection_id,comment_hash) do update set message_id=private_replies.message_id returning message_id`,
        [n.id, hash(String(m.meta.commentId)), mid]
      )
      if (record.message_id !== mid)
        return block(c, row, 'blocked', 'A private reply already exists for this comment.')
    }
    if (m.meta.template) {
      const [tpl] = await c.q(
        "select body,usable,variables from whatsapp_templates where connection_id=$1 and name=$2 and language=$3 and status='APPROVED' and (usable or variables>0)",
        [n.id, m.meta.template.name, m.meta.template.language]
      )
      const params = Array.isArray(m.meta.template.params) ? m.meta.template.params : []
      const expectedVars = Number(tpl?.variables || 0)
      const valid =
        tpl &&
        (expectedVars === 0
          ? tpl.usable && tpl.body === m.body && params.length === 0
          : params.length === expectedVars &&
            params.every((x: unknown) => typeof x === 'string' && !!x.trim()) &&
            tpl.body.replace(/\{\{(\d+)\}\}/g, (_: string, i: string) => params[Number(i) - 1]) === m.body)
      if (!valid) return settle(c, m, 'blocked', 'WhatsApp template is unavailable or has changed.')
    }
    if (c.demo || i.channel === 'webchat') return settle(c, m, c.demo ? 'demo' : 'sent')
    if (isUnified(row)) await instagram.activity(c, n.id, m, kindOf(m), 'sending')
    await c.q("update messages set status='sending' where id=$1", [mid])
    return 'reserved'
  })
  if (reservation !== 'reserved') return reservation instanceof Date ? reservation : undefined
  return deliveryStage(wid, claim, async (c) => {
    const row = await load(c, mid)
    if (!row || row.m.status !== 'sending') return
    const { m, i, n } = row
    const reason = deny(row) || (isUnified(row) && (await instagram.guard(c, n, m)))
    if (reason) return block(c, row, 'blocked', reason)
    if (row.run === 'paused' || row.flow === 'paused' || inQuietHours(row.quiet_hours)) {
      // Still before transport, so a newly paused send is safe to defer.
      await c.q("update messages set status='queued' where id=$1", [mid])
      return inQuietHours(row.quiet_hours) ? nextQuietHoursEnd(row.quiet_hours) : new Date(Date.now() + 30000)
    }
    try {
      m.media = await freshMedia(c, m.media)
      const send = provider || (await import('./channels')).send
      const { providerId } = await send(c, n, i, m)
      await settle(c, m, 'sent', '', providerId)
      if (isUnified(row)) {
        await instagram.record(c, n, m, kindOf(m), 'sent', '', undefined, providerId)
        await instagram.queuePublic(c, m, 'public')
      }
    } catch (e: any) {
      if (isUnified(row)) {
        const { retryAt, error } = await instagram.onError(c, n, m, kindOf(m), e)
        if (retryAt) {
          await c.q("update messages set status='queued' where id=$1", [mid])
          return retryAt
        }
        await settle(c, m, error.outcome === 'uncertain' ? 'uncertain' : 'failed', error.message)
        if (error.outcome === 'blocked') await instagram.queuePublic(c, m, 'fallback')
        return
      }
      if (e.retry && attempt < 5) {
        await c.q("update messages set status='queued' where id=$1", [mid])
        return 'retry' as const
      }
      if (e.permanent || e.retry)
        await settle(c, m, 'failed', 'Channel rejected the request. Check the connection and format.')
      else await settle(c, m, 'uncertain', 'Provider outcome unknown. Confirm delivery with the provider.')
    }
  }).then((result) => {
    if (result instanceof Date) return result
    if (!claim && result === 'retry') throw Error('Retry delivery')
    return undefined
  })
}

// Commit the public reply reservation independently. If a worker is lost
// after POST, a new lease marks the outcome unknown instead of posting twice.
export async function dispatchPublic(
  wid: string,
  mid: string,
  claim?: DeliveryLease
): Promise<Date | undefined> {
  async function change(c: Ctx, status: string) {
    await c.q('update instagram_public set status=$2 where message_id=$1', [mid, status])
  }
  async function stage(c: Ctx, send: boolean): Promise<StageResult> {
    const [job] = await c.q('select * from instagram_public where message_id=$1 for update', [mid])
    if (!job || !['queued', 'sending'].includes(job.status) || c.demo) return
    const row = await load(c, mid)
    if (!row || !isUnified(row)) return
    const { m, n } = row
    const kind = job.kind
    if (!send && job.status === 'sending') {
      await instagram.record(c, n, m, kind, 'uncertain', 'Interrupted during public reply. Check Instagram.')
      return change(c, 'uncertain')
    }
    const reason = deny(row) || (await instagram.guard(c, n, m))
    if (reason) {
      await instagram.record(c, n, m, kind, 'blocked', reason)
      return change(c, 'blocked')
    }
    if (!send) {
      const pause = await slot(c, instagram.channelKey(n), 200)
      if (pause) return pause
      await change(c, 'sending')
      await instagram.activity(c, n.id, m, kind, 'sending')
      return 'reserved'
    }
    if (job.status !== 'sending') return
    try {
      const replyId = await instagram.postPublic(n, m, kind)
      await instagram.record(c, n, m, kind, 'sent', '', undefined, replyId)
      await change(c, 'sent')
    } catch (e) {
      const { retryAt, error } = await instagram.onError(c, n, m, kind, e)
      await change(c, retryAt ? 'queued' : error.outcome)
      return retryAt
    }
  }
  const reserved = await deliveryStage(wid, claim, (c) => stage(c, false))
  if (reserved !== 'reserved') return reserved instanceof Date ? reserved : undefined
  const outcome = await deliveryStage(wid, claim, (c) => stage(c, true))
  return outcome instanceof Date ? outcome : undefined
}
