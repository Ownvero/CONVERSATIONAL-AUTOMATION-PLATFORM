import { z } from 'zod'
import { type Action, type Ctx, fail, hash } from './core'
import { secureURL } from './safe'
import type { Incoming } from './channels.events'
import {
  blockedReply as fallback,
  composeReply,
  matches,
  matchRuleText,
  replyBytes,
  validRuleText,
  type InstagramTriggerType,
  type InstagramMatchMode,
} from '../shared/instagram'
import {
  approved,
  liveEntitled,
  liveRegistered,
  missingGrant,
  testAudience,
  graphCall,
  instagramAccount,
  MetaError,
  revoke,
  tokenOf,
} from './instagram-meta'

export { matches, matchRuleText, fallback }
export function testUsername() {
  return testAudience() ?? ''
}
const key = z.object({ connectionId: z.uuid() })
const editable = key.extend({
  ruleId: z.uuid().optional(),
  revision: z.uuid().nullable().optional(),
})
const triggerTypeSchema = z
  .enum(['comment', 'story_reply', 'story_mention', 'dm_keyword', 'ad_referral', 'live_comment'])
  .default('comment')
const matchModeSchema = z.enum(['word', 'contains', 'exact', 'intent', 'any']).default('word')
const input = editable.extend({
  createNew: z.boolean().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  mediaId: z
    .string()
    .trim()
    .max(64)
    .regex(/^(?:\d{1,40})?$/, 'Use a numeric Instagram post or reel ID')
    .default(''),
  triggerType: triggerTypeSchema,
  matchMode: matchModeSchema,
  priority: z.number().int().min(1).max(1000).default(100),
  keyword: z.string().trim().max(500).default(''),
  message: z.string().trim().min(1).max(800),
  link: z.string().trim().max(800).default(''),
  publicReply: z.string().trim().max(450).default(''),
  enabled: z.boolean(),
})
async function checkRevision(c: Ctx, connectionId: string, revision?: string | null, ruleId?: string) {
  // The parent connection is already locked, including on first creation.
  if (revision === undefined) return
  const [current] = ruleId
    ? await c.q('select revision from instagram_rules where connection_id=$1 and id=$2', [
        connectionId,
        ruleId,
      ])
    : await c.q('select revision from instagram_rules where connection_id=$1 and is_primary', [connectionId])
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
// Used both by operator reconciliation and by the read-only pilot report.
export function matchesMetaMessage(
  evidence: any,
  expected: { providerId: string; account: string; address: string; body: string; attemptedAt: Date }
) {
  const elapsed = Date.parse(evidence?.created_time) - expected.attemptedAt.getTime()
  return (
    evidence?.id === expected.providerId &&
    evidence.from?.id === expected.account &&
    Array.isArray(evidence.to?.data) &&
    evidence.to.data.length === 1 &&
    evidence.to.data[0]?.id === expected.address &&
    evidence.message === expected.body &&
    Number.isFinite(elapsed) &&
    elapsed >= -5000 &&
    elapsed <= 90000
  )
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
      const rules = await c.q(
        'select * from instagram_rules where connection_id=$1 order by is_primary desc, priority asc, created_at asc',
        [connectionId]
      )
      const rule = rules.find((r) => r.is_primary) || rules[0] || null
      const activity = await c.q(
        `select a.*,m.conversation_id,m.meta->>'mediaId' as media_id,m.meta->>'source' as source,
   m.meta->>'instagramRuleName' as rule_name,m.meta->>'readAt' as read_at,m.status as delivery_status
   from instagram_activity a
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
        rule,
        rules,
        activity: activity.slice(0, 25),
        more: activity.length > 25,
        approved: approved(),
        liveEntitled: liveEntitled(),
        studioCommentsAt: n.config.studioCommentsAt,
        username: n.config.verifiedName || n.name,
        grantedScopes: n.config.grantedScopes ?? null,
        subscribedFields: n.config.subscribedFields || ['comments', 'messages'],
        testUsername: testUsername(),
        invalidAudience: testAudience() === null,
        registered: await registered(c, n),
        // A normal 200ms gap between sends is not a rate-limit warning.
        retryAt: retryAt && retryAt.getTime() > Date.now() + 1000 ? retryAt : null,
        reconnect,
      }
    },
  },
  'instagram/reconcile': {
    role: 'admin',
    run: async (c, b) => {
      const { connectionId, activityId, providerId } = key
        .extend({
          activityId: z.uuid(),
          providerId: z
            .string()
            .trim()
            .regex(/^[a-zA-Z0-9_-]{10,1000}={0,2}$/, 'Enter the Instagram message ID.'),
        })
        .parse(b)
      const n = await account(c, connectionId, true)
      const [attempt] = await c.q(
        `select m.id,m.body,m.conversation_id,a.created_at,i.address from instagram_activity a
         join messages m on m.workspace_id=a.workspace_id and m.id=a.message_id
         join conversations v on v.workspace_id=m.workspace_id and v.id=m.conversation_id
         join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id and i.connection_id=a.connection_id
         where a.workspace_id=$1 and a.id=$2 and a.connection_id=$3 and a.kind in ('private','message')
           and a.status='uncertain' and m.status='uncertain' and m.direction='out' and m.provider_id is null
           and m.media='{}'::jsonb and m.body<>'' and m.meta->'buttons' is null and m.meta->'quickReplies' is null
         for update of m,a`,
        [c.wid, activityId, n.id]
      )
      if (!attempt) fail('Only unresolved outgoing text messages can use this check.', 409)
      // An operator-provided reference cannot itself mark a send as accepted.
      // Require an independently readable Graph message and one local candidate.
      let evidence
      try {
        evidence = await graphCall(
          tokenOf(n),
          encodeURIComponent(providerId) + '?fields=id,created_time,from,to,message'
        )
      } catch {
        fail('Meta could not verify the message. Leave the outcome unconfirmed.', 409)
      }
      const at = Date.parse(evidence.created_time)
      if (
        !matchesMetaMessage(evidence, {
          providerId,
          account: n.account,
          address: attempt.address,
          body: attempt.body,
          attemptedAt: attempt.created_at,
        })
      )
        fail('Meta evidence did not match this attempt.', 409)
      const [conflict] = await c.q(
        `select 1 from messages m join conversations v on v.workspace_id=m.workspace_id and v.id=m.conversation_id
          join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id
          where m.workspace_id=$1 and i.connection_id=$2 and m.direction='out' and m.id<>$3
          and (m.provider_id=$4 or (m.conversation_id=$5 and m.body=$6 and exists(
            select from instagram_activity a where a.workspace_id=m.workspace_id and a.message_id=m.id
            and a.kind in ('message','private') and a.created_at between $7::timestamptz - interval '90 seconds' and $7::timestamptz + interval '5 seconds'
          ))) limit 1`,
        [c.wid, n.id, attempt.id, providerId, attempt.conversation_id, attempt.body, new Date(at)]
      )
      if (conflict) fail('This reference is already used or another attempt also matches.', 409)
      await c.q(
        `update messages set status='sent',provider_id=$2,meta=(meta-'reason')||'{"reconciled":true}'::jsonb where id=$1`,
        [attempt.id, providerId]
      )
      await c.q(
        `update instagram_activity set status='sent',provider_id=$2,detail='Verified against Meta message details.' where id=$1`,
        [activityId, providerId]
      )
      await c.emit('message.reconciled', { id: attempt.id, status: 'sent', connectionId })
      return { ok: true }
    },
  },
  'instagram/studio-comments': {
    role: 'admin',
    run: async (c, b) => {
      const { connectionId, enabled } = key.extend({ enabled: z.boolean() }).parse(b)
      const n = await account(c, connectionId, true)
      if (enabled) {
        if (!approved() || testAudience())
          fail('Studio requires sending enabled and the test filter removed.', 403)
        if (!(await registered(c, n))) fail('Reconnect Instagram first.')
        try {
          tokenOf(n)
        } catch {
          fail('Reconnect Instagram first.')
        }
        const reason = missingGrant(n, true)
        if (reason) fail(reason)
      }
      const studioCommentsAt = enabled ? new Date().toISOString() : null
      await c.q('update connections set config=config||$2::jsonb,updated_at=now() where id=$1', [
        n.id,
        { studioCommentsAt },
      ])
      await c.emit('instagram.studio', { connectionId, enabled })
      return { studioCommentsAt }
    },
  },
  'instagram/rules': {
    role: 'admin',
    read: true,
    run: async (c, b) => {
      const { connectionId } = key.parse(b)
      await account(c, connectionId)
      return c.q(
        'select * from instagram_rules where connection_id=$1 order by is_primary desc, priority asc, created_at asc',
        [connectionId]
      )
    },
  },
  'instagram/media': {
    role: 'admin',
    read: true,
    run: async (c, b) => {
      const { connectionId } = key.parse(b)
      const n = await account(c, connectionId)
      try {
        const res = await graphCall(
          tokenOf(n),
          instagramAccount.parse(n.account) +
            '/media?fields=id,caption,media_type,media_product_type,permalink,timestamp&limit=25'
        )
        // Exclude pagination URLs (which may carry credentials).
        return z
          .array(
            z.object({
              id: instagramAccount,
              caption: z.string().optional(),
              media_type: z.string().optional(),
              media_product_type: z.string().optional(),
              timestamp: z.string().optional(),
              permalink: z.string().optional(),
            })
          )
          .parse(res?.data)
      } catch (e) {
        fail(e instanceof MetaError ? e.message : 'Instagram did not return a list of posts.', 502)
      }
    },
  },
  'instagram/save': {
    role: 'admin',
    run: async (c, b) => {
      const p = input.parse(b)
      if (!validRuleText(p.keyword, p.matchMode))
        fail(
          'Enter terms separated by commas. Whole words can contain up to 60 letters, numbers or underscores.'
        )
      if (p.createNew && p.ruleId) fail('Choose an existing rule or create a new one.')
      if (p.matchMode === 'any') p.keyword = ''
      if (p.publicReply && p.triggerType !== 'comment') fail('Public replies require a post or reel comment.')
      if (p.mediaId && !['comment', 'story_reply', 'live_comment'].includes(p.triggerType))
        fail('Choose a post, live broadcast or story trigger for this ID.')
      const n = await account(c, p.connectionId, true)
      if (!p.createNew) await checkRevision(c, p.connectionId, p.revision, p.ruleId)
      if (p.link) secureURL(p.link)

      if (replyBytes(p.message, p.link) > 1000) fail('Shorten the message or link to fit 1,000 bytes.')
      if (p.enabled) {
        if (!approved()) fail('Sending is disabled by the installation owner.', 403)
        const reason = missingGrant(n, ['comment', 'live_comment'].includes(p.triggerType))
        if (reason) fail(reason)
        if (testAudience() && !['comment', 'live_comment'].includes(p.triggerType))
          fail('Test mode allows comments from the approved username only.')
        if (p.triggerType === 'live_comment' && !liveRegistered(n))
          fail('Register Live comments for this entitled account before enabling this rule.')
        try {
          tokenOf(n)
        } catch {
          fail('Reconnect Instagram before turning this on.')
        }
        if (!(await registered(c, n))) fail('Reconnect Instagram to register comments and messages.')
      }
      let r: any
      if (
        p.createNew ||
        (!p.ruleId &&
          !(await c.q('select 1 from instagram_rules where connection_id=$1 and is_primary', [n.id])).length)
      ) {
        const [{ count }] = await c.q(
          'select count(*)::int as count from instagram_rules where connection_id=$1',
          [n.id]
        )
        if (count >= 50) fail('Limit of 50 concurrent rules per Instagram account reached.')
      }
      if (p.createNew) {
        ;[r] = await c.q(
          `insert into instagram_rules(connection_id,is_primary,name,media_id,trigger_type,match_mode,priority,keyword,message,link,public_reply,enabled_at)
           values($1,false,$2,$3,$4,$5,$6,$7,$8,$9,$10,case when $11 then clock_timestamp() end)
           returning id,revision,enabled_at`,
          [
            n.id,
            p.name || 'Rule · ' + p.keyword.slice(0, 40),
            p.mediaId,
            p.triggerType,
            p.matchMode,
            p.priority,
            p.keyword,
            p.message,
            p.link,
            p.publicReply,
            p.enabled,
          ]
        )
      } else if (p.ruleId) {
        ;[r] = await c.q(
          `update instagram_rules set name=coalesce($3,name),media_id=$4,trigger_type=$5,match_mode=$6,priority=$7,
           keyword=$8,message=$9,link=$10,public_reply=$11,enabled_at=case when $12 then clock_timestamp() end,revision=gen_random_uuid()
           where connection_id=$1 and id=$2 returning id,revision,enabled_at`,
          [
            n.id,
            p.ruleId,
            p.name || null,
            p.mediaId,
            p.triggerType,
            p.matchMode,
            p.priority,
            p.keyword,
            p.message,
            p.link,
            p.publicReply,
            p.enabled,
          ]
        )
        if (!r) fail('Instagram rule not found.', 404)
      } else {
        ;[r] = await c.q(
          `insert into instagram_rules(connection_id,is_primary,name,media_id,trigger_type,match_mode,priority,keyword,message,link,public_reply,enabled_at)
      values($1,true,$2,$3,$4,$5,$6,$7,$8,$9,$10,case when $11 then clock_timestamp() end)
      on conflict(workspace_id,connection_id) where is_primary do update set name=excluded.name,media_id=excluded.media_id,
      trigger_type=excluded.trigger_type,match_mode=excluded.match_mode,priority=excluded.priority,keyword=excluded.keyword,
      message=excluded.message,link=excluded.link,public_reply=excluded.public_reply,enabled_at=excluded.enabled_at,revision=gen_random_uuid()
      returning id,revision,enabled_at`,
          [
            n.id,
            p.name || 'Default comment rule',
            p.mediaId,
            p.triggerType,
            p.matchMode,
            p.priority,
            p.keyword,
            p.message,
            p.link,
            p.publicReply,
            p.enabled,
          ]
        )
      }
      await c.emit('instagram.rule', { connectionId: n.id, ruleId: r.id, enabled: p.enabled })
      return r
    },
  },
  'instagram/pause': {
    role: 'admin',
    run: async (c, b) => {
      const { connectionId, ruleId, revision } = editable.parse(b)
      await account(c, connectionId, true)
      await checkRevision(c, connectionId, revision, ruleId)
      if (ruleId)
        await c.q(
          'update instagram_rules set enabled_at=null,revision=gen_random_uuid() where connection_id=$1 and id=$2',
          [connectionId, ruleId]
        )
      else
        await c.q(
          'update instagram_rules set enabled_at=null,revision=gen_random_uuid() where connection_id=$1 and is_primary',
          [connectionId]
        )
      await c.emit('instagram.rule', { connectionId, ruleId, enabled: false })
      return { ok: true }
    },
  },
  'instagram/delete': {
    role: 'admin',
    run: async (c, b) => {
      const { connectionId, ruleId, revision } = editable.extend({ ruleId: z.uuid() }).parse(b)
      await account(c, connectionId, true)
      await checkRevision(c, connectionId, revision, ruleId)
      const [deleted] = await c.q(
        'delete from instagram_rules where connection_id=$1 and id=$2 returning id',
        [connectionId, ruleId]
      )
      if (!deleted) fail('Instagram rule not found.', 404)
      await c.emit('instagram.rule', { connectionId, ruleId, deleted: true })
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
    // Scheduled provider delays do not consume the worker's crash budget.
    // Bound retries independently across worker restarts and rate limits.
    if (row.count >= 4) {
      const exhausted = new MetaError('failed', 'Retry limit reached. ' + e.message)
      await record(c, n, m, kind, 'failed', exhausted.message)
      return { retryAt: undefined, error: exhausted }
    }
  }
  await record(c, n, m, kind, e.outcome, e.message, retryAt)
  return { retryAt, error: e }
}

// Meta's entry.time is notification time. Some notifications omit the
// actual creation time. Resolve it from Graph in the worker, never at ingress.
export async function prepareComment(c: Ctx, n: any, e: Incoming) {
  if (!instagramAccount.safeParse(e.meta?.commentId).success || e.address === n.account) return false
  if (e.meta.live && !liveRegistered(n)) return false
  const [{ since }] = await c.q(
    'select min(enabled_at) as since from instagram_rules where connection_id=$1 and trigger_type=$2',
    [n.id, e.meta.live ? 'live_comment' : 'comment']
  )
  const studio =
    !e.meta.live && n.config.studioCommentsAt && !testAudience() && approved()
      ? new Date(n.config.studioCommentsAt)
      : null
  const earliest = studio && (!since || studio < since) ? studio : since
  if (!earliest || n.received_at < earliest) return false
  const audience = testAudience()
  if (audience === null || e.meta.commentSendingEnabled === false) return false
  if (e.meta.restrictedAtReceipt && !audience) return false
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
  if (!currentComment(e.meta.commentAt, earliest)) {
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
export async function matchRule(
  c: Ctx,
  connectionId: string,
  text: string,
  meta: any,
  triggerType: InstagramTriggerType = 'comment'
) {
  const rules = await c.q(
    `select * from instagram_rules where connection_id=$1 and trigger_type=$2 and enabled_at is not null
     order by case when media_id<>'' then 0 else 1 end, priority asc, created_at asc, id asc for share`,
    [connectionId, triggerType]
  )
  const comment = triggerType === 'comment' || triggerType === 'live_comment'
  const messageAt = Date.parse(meta.eventAt)
  if (
    !comment &&
    (!meta.eventId ||
      !Number.isFinite(messageAt) ||
      messageAt > Date.now() ||
      Date.now() - messageAt >= 86400000 ||
      testAudience())
  )
    return
  for (const rule of rules) {
    if (comment ? !currentComment(meta.commentAt, rule.enabled_at) : messageAt < rule.enabled_at.getTime())
      continue
    if (
      rule.media_id &&
      ![meta.mediaId, meta.source, meta.originalMediaId].some((id) => String(id) === rule.media_id)
    )
      continue
    const mode = (rule.match_mode || 'word') as InstagramMatchMode
    const options = triggerType === 'ad_referral' ? [text, meta.referralRef, meta.adId] : [text]
    if (!options.some((value) => typeof value === 'string' && matchRuleText(value, rule.keyword, mode)))
      continue
    return {
      body: composeReply(rule.message, rule.link),
      key: comment
        ? 'igdm:' + hash(connectionId + '/' + meta.commentId)
        : 'igrule:' + hash(connectionId + '/' + meta.eventId),
      meta: {
        ...(meta.commentId ? { commentId: meta.commentId, commentAt: meta.commentAt } : {}),
        accountGeneration: meta.accountGeneration,
        instagramRuleId: rule.id,
        instagramRuleName: rule.name,
        eventAt: meta.eventAt,
        triggerType,
        mediaId: meta.mediaId,
        mediaType: meta.mediaType,
        source: meta.source,
        adId: meta.adId,
        originalMediaId: meta.originalMediaId,
        ...(meta.live ? { live: true, liveEntitled: liveEntitled() } : {}),
        instagramRevision: rule.revision,
        testUsername: meta.testUsername,
        publicReply: rule.public_reply,
      },
    }
  }
}

export async function guard(c: Ctx, n: any, m: any) {
  if (!approved()) return 'Sending disabled by installation owner.'
  if ((m.meta.testUsername || '') !== testUsername() || (testUsername() && !m.meta.instagramRevision))
    return 'Only the approved test commenter can receive an automated reply.'
  if (n.config.connectedAt && !(Date.parse(m.created_at) >= Date.parse(n.config.connectedAt)))
    return 'Instagram was reconnected after this message was queued.'
  const permission = missingGrant(n, !!m.meta.commentId)
  if (permission) return permission
  try {
    tokenOf(n)
  } catch {
    return 'Instagram credentials are unavailable. Check access and the installation settings.'
  }
  if (m.meta.live && !liveRegistered(n)) return 'Live comments are disabled.'
  if (m.meta.accountGeneration && m.meta.accountGeneration !== n.config.generation)
    return 'The original Instagram account grant has changed.'
  if (
    m.meta.commentId &&
    m.run_id &&
    !currentComment(m.meta.commentAt, n.config.studioCommentsAt ? new Date(n.config.studioCommentsAt) : null)
  )
    return 'Studio comments were disabled or changed.'
  if (m.meta.eventAt && !m.meta.commentId) {
    const age = Date.now() - Date.parse(m.meta.eventAt)
    if (!(age >= 0 && age < 86400000)) return 'This request is outside the 24-hour reply window.'
  }
  if (m.meta.instagramRevision) {
    const [active] = await c.q(
      `select 1 from instagram_rules where connection_id=$1 and revision=$2 and enabled_at is not null
       and ($3::timestamptz is null or enabled_at<=$3::timestamptz) for share`,
      [n.id, m.meta.instagramRevision, m.meta.commentAt || m.meta.eventAt || null]
    )
    if (!active) return 'The automation was paused or changed.'
  }
}
export async function queuePublic(c: Ctx, m: any, kind: 'public' | 'fallback') {
  if (!m.meta.instagramRevision || !m.meta.commentId || m.meta.live || !m.meta.publicReply) return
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
