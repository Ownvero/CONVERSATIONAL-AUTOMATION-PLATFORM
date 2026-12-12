import { z } from 'zod'
import { type Action, type Ctx, fail, hash } from './core'
import { secureURL } from './safe'
import type { Incoming } from './channels.events'
import {
  blockedReply as fallback,
  composeReply,
  matches,
  replyBytes,
  validKeyword,
} from '../shared/instagram'
import {
  approved,
  testAudience,
  graphCall,
  instagramAccount,
  MetaError,
  revoke,
  tokenOf,
} from './instagram-meta'

export { matches, fallback }
export function testUsername() {
  return testAudience() ?? ''
}
const key = z.object({ connectionId: z.uuid() })
const editable = key.extend({ revision: z.uuid().nullable().optional() })
const input = editable.extend({
  keyword: z
    .string()
    .trim()
    .refine(validKeyword, 'Enter one keyword of up to 60 letters, numbers or underscores.'),
  message: z.string().trim().min(1).max(800),
  link: z.string().trim().max(800),
  publicReply: z.string().trim().max(450).default(''),
  enabled: z.boolean(),
})
async function checkRevision(c: Ctx, connectionId: string, revision?: string | null) {
  // The parent connection is already locked, including on first creation.
  if (revision === undefined) return
  const [current] = await c.q('select revision from instagram_rules where connection_id=$1', [connectionId])
  if ((current?.revision ?? null) !== revision)
    fail('Another administrator changed this automation. Refresh and review it before saving.', 409)
}

async function registered(c: Ctx, n: any) {
  if (!n.config.subscribedAt) return false
  const [route] = await c.q(
    'select 1 from instagram_routes where account=$1 and connection_id=$2 and workspace_id=$3',
    [n.account, n.id, c.wid]
  )
  return !!route
}

export function currentComment(when: unknown, start: Date | null, now = Date.now()) {
  const at = Date.parse(String(when))
  return !!start && at >= start.getTime() && at <= now && now - at < 7 * 86400000
}
async function account(c: Ctx, connectionId: string, lock = false) {
  if (c.demo) fail('Only live Instagram accounts are supported.', 403)
  const [n] = await c.q(
    `select * from connections where workspace_id=$1 and id=$2 and channel='instagram' and config->>'unified'='true'` +
      (lock ? ' for update' : ''),
    [c.wid, connectionId]
  )
  if (!n) fail('Instagram account unavailable.', 404)
  return n
}
export const actions: Record<string, Action> = {
  'instagram/summary': {
    role: 'admin',
    read: true,
    run: async (c, b) => {
      const { connectionId, offset } = key
        .extend({ offset: z.number().int().nonnegative().default(0) })
        .parse(b)
      const n = await account(c, connectionId)
      const [rule] = await c.q('select * from instagram_rules where connection_id=$1', [connectionId])
      const activity = await c.q(
        `select a.*,m.conversation_id from instagram_activity a
   left join messages m on m.id=a.message_id and m.workspace_id=a.workspace_id
   where a.connection_id=$1 order by a.created_at desc,a.id desc limit 26 offset $2`,
        [connectionId, offset]
      )
      const retryAt = await resume(c, n)
      let reconnect = false
      try {
        tokenOf(n)
      } catch {
        reconnect = true
      }
      return {
        rule: rule || null,
        activity: activity.slice(0, 25),
        more: activity.length > 25,
        approved: approved(),
        testUsername: testUsername(),
        invalidAudience: testAudience() === null,
        registered: await registered(c, n),
        // A normal 200ms gap between sends is not a rate-limit warning.
        retryAt: retryAt && retryAt.getTime() > Date.now() + 1000 ? retryAt : null,
        reconnect,
      }
    },
  },
  'instagram/save': {
    role: 'admin',
    run: async (c, b) => {
      const p = input.parse(b)
      const n = await account(c, p.connectionId, true)
      await checkRevision(c, p.connectionId, p.revision)
      secureURL(p.link)
      if (replyBytes(p.message, p.link) > 1000) fail('Shorten the message or link to fit 1,000 bytes.')
      if (p.enabled) {
        if (!approved()) fail('Sending is disabled by the installation owner.', 403)
        try {
          tokenOf(n)
        } catch {
          fail('Reconnect Instagram before turning this on.')
        }
        if (!(await registered(c, n))) fail('Reconnect Instagram to register comments and messages.')
      }
      const [r] = await c.q(
        `insert into instagram_rules(connection_id,keyword,message,link,public_reply,enabled_at)
    values($1,$2,$3,$4,$5,case when $6 then clock_timestamp() end)
    on conflict(connection_id) do update set keyword=excluded.keyword,message=excluded.message,link=excluded.link,
    public_reply=excluded.public_reply,enabled_at=excluded.enabled_at,revision=gen_random_uuid() returning enabled_at`,
        [n.id, p.keyword, p.message, p.link, p.publicReply, p.enabled]
      )
      await c.emit('instagram.rule', { connectionId: n.id, enabled: p.enabled })
      return r
    },
  },
  'instagram/pause': {
    role: 'admin',
    run: async (c, b) => {
      const { connectionId, revision } = editable.parse(b)
      await account(c, connectionId, true)
      await checkRevision(c, connectionId, revision)
      await c.q(
        'update instagram_rules set enabled_at=null,revision=gen_random_uuid() where connection_id=$1',
        [connectionId]
      )
      await c.emit('instagram.rule', { connectionId, enabled: false })
      return { ok: true }
    },
  },
}

export async function activity(
  c: Ctx,
  connectionId: string,
  m: any,
  kind: string,
  status: string,
  detail = '',
  retryAt?: Date,
  providerId?: string
) {
  const [row] = await c.q(
    `insert into instagram_activity(connection_id,message_id,comment_id,kind,status,detail,retry_at,provider_id)
    values($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [connectionId, m.id, m.meta?.commentId, kind, status, detail, retryAt, providerId]
  )
  return row.id as string
}
export async function record(
  c: Ctx,
  n: any,
  m: any,
  kind: string,
  status: string,
  detail = '',
  retryAt?: Date,
  providerId?: string
) {
  const rows = await c.q(
    `update instagram_activity set status=$3,detail=$4,retry_at=$5,provider_id=$6
    where message_id=$1 and kind=$2 and status='sending' returning id`,
    [m.id, kind, status, detail, retryAt, providerId]
  )
  if (!rows.length) await activity(c, n.id, m, kind, status, detail, retryAt, providerId)
  await c.emit('instagram.attempt', { connectionId: n.id, kind, status })
}
export function channelKey(n: any) {
  return 'channel:' + n.id
}
async function resume(c: Ctx, n: any) {
  const [slot] = await c.q('select next_at from rate_slots where key=$1 and next_at>clock_timestamp()', [
    channelKey(n),
  ])
  return slot?.next_at as Date | undefined
}
export async function onError(c: Ctx, n: any, m: any, kind: string, error: unknown) {
  const e =
    error instanceof MetaError
      ? error
      : new MetaError('uncertain', 'Outcome unknown. Check Instagram before taking any action.')
  let retryAt: Date | undefined
  if (e.outcome === 'reconnect') await revoke(c, n)
  if (e.outcome === 'rate_limited' || e.outcome === 'temporary') {
    const [row] = await c.q(
      `select count(*)::int as count from instagram_activity where connection_id=$1 and
      (message_id=$2 or ($2 is null and comment_id=$3)) and kind=$4 and status in ('temporary','rate_limited')`,
      [n.id, m.id, m.meta?.commentId, kind]
    )
    retryAt = new Date(Date.now() + Math.max(e.wait, Math.min(3600000, 30000 * 2 ** Math.min(7, row.count))))
    if (e.outcome === 'rate_limited') {
      await c.q(
        `insert into rate_slots(key,next_at) values($1,$2) on conflict(workspace_id,key)
        do update set next_at=greatest(rate_slots.next_at,excluded.next_at)`,
        [channelKey(n), retryAt]
      )
    }
  }
  await record(c, n, m, kind, e.outcome, e.message, retryAt)
  return { retryAt, error: e }
}

// Meta's entry.time is notification time. Some notifications omit the
// actual creation time. Resolve it from Graph in the worker, never at ingress.
export async function prepareComment(c: Ctx, n: any, e: Incoming) {
  if (!instagramAccount.safeParse(e.meta?.commentId).success || e.address === n.account) return false
  const [rule] = await c.q('select * from instagram_rules where connection_id=$1', [n.id])
  if (!rule?.enabled_at || n.received_at < rule.enabled_at) return false
  const audience = testAudience()
  if (audience === null) return false
  if (audience) {
    if (e.name?.toLowerCase() !== audience) return false
    e.meta.testUsername = audience
  }
  if (e.meta.checkCreatedAt) {
    const hold = await resume(c, n)
    if (hold) return hold
    try {
      const details = await graphCall(tokenOf(n), e.meta.commentId + '?fields=id,timestamp')
      if (details.id !== e.meta.commentId || !Number.isFinite(Date.parse(details.timestamp)))
        throw new MetaError('failed', 'Meta did not confirm the comment creation time.')
      e.at = e.meta.commentAt = new Date(details.timestamp).toISOString()
      delete e.meta.checkCreatedAt
    } catch (err) {
      const { retryAt } = await onError(c, n, { meta: e.meta }, 'lookup', err)
      return retryAt || false
    }
  }
  if (!currentComment(e.meta.commentAt, rule.enabled_at)) {
    await activity(
      c,
      n.id,
      { meta: e.meta },
      'comment',
      'ignored',
      'Outside the active period or seven-day reply window.'
    )
    return false
  }
  return true
}
export async function matchRule(c: Ctx, connectionId: string, text: string, meta: any) {
  const [rule] = await c.q(
    'select * from instagram_rules where connection_id=$1 and enabled_at is not null for share',
    [connectionId]
  )
  if (!rule || !currentComment(meta.commentAt, rule.enabled_at) || !matches(text, rule.keyword)) return
  return {
    body: composeReply(rule.message, rule.link),
    key: 'igdm:' + hash(connectionId + '/' + meta.commentId),
    meta: {
      commentId: meta.commentId,
      commentAt: meta.commentAt,
      instagramRevision: rule.revision,
      testUsername: meta.testUsername,
      publicReply: rule.public_reply,
    },
  }
}

export async function guard(c: Ctx, n: any, m: any) {
  if (!approved()) return 'Sending disabled by installation owner.'
  if (testUsername() && (!m.meta.instagramRevision || m.meta.testUsername !== testUsername()))
    return 'Only the approved test commenter can receive an automated reply.'
  if (m.meta.instagramRevision) {
    const [active] = await c.q(
      `select 1 from instagram_rules where connection_id=$1 and revision=$2 and enabled_at is not null and enabled_at<=$3::timestamptz for share`,
      [n.id, m.meta.instagramRevision, m.meta.commentAt]
    )
    if (!active) return 'The automation was paused or changed.'
  }
}
export async function queuePublic(c: Ctx, m: any, kind: 'public' | 'fallback') {
  if (!m.meta.instagramRevision || !m.meta.commentId || (kind === 'public' && !m.meta.publicReply)) return
  await c.q('insert into instagram_public(message_id,kind) values($1,$2) on conflict do nothing', [
    m.id,
    kind,
  ])
  await c.job('instagram.public', { messageId: m.id }, 'instagram.public/' + m.id)
}
export async function postPublic(n: any, m: any, kind: string) {
  const body = kind === 'fallback' ? fallback : m.meta.publicReply
  const result = await graphCall(tokenOf(n), instagramAccount.parse(m.meta.commentId) + '/replies', {
    message: body,
  })
  if (typeof result.id !== 'string' || !result.id)
    throw new MetaError('uncertain', 'Meta returned no reply ID. Check Instagram.')
  return result.id as string
}
