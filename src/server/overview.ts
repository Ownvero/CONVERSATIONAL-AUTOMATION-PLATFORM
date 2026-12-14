import { type Ctx, preview, origin } from './core'
import { approved, settings, testAudience, unified } from './instagram-meta'

// Only return aggregates and configuration flags. Never load credentials into
// the dashboard or treat a queued message as a successful private reply.
export async function instagramOverview(c: Ctx, start: Date) {
  if (preview || c.demo || !unified() || !['owner', 'admin'].includes(c.role)) return null
  const [delivery] = await c.q(
    `select count(distinct message_id) filter(where status='sent' and provider_id<>'' and created_at >= $1)::int accepted,
      count(distinct message_id) filter(where status='blocked' and created_at >= $1)::int blocked,
      exists(select 1 from instagram_activity where workspace_id=$2 and kind='private' and status='sent' and provider_id<>'') first_reply
    from instagram_activity where workspace_id=$2 and created_at >= $1 and kind='private'`,
    [start, c.wid]
  )
  const [backlog] = await c.q(
    `select count(*) filter(where m.status in ('sending','queued'))::int pending,
      count(*) filter(where m.status='uncertain')::int uncertain
     from messages m join conversations v on v.workspace_id=m.workspace_id and v.id=m.conversation_id
     join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id
     join connections n on n.workspace_id=i.workspace_id and n.id=i.connection_id
     where m.workspace_id=$1 and m.direction='out' and m.status in ('sending','queued','uncertain')
       and m.meta ? 'commentId' and n.channel='instagram' and n.config->>'unified'='true'`,
    [c.wid]
  )
  const accounts = await c.q(
    `select n.id, n.status, n.config->>'expiresAt' expires, n.secret<>'' as access,
        n.config->>'subscribedAt' is not null and r.account is not null as registered,
        a.keyword,a.enabled_at, s.next_at
     from connections n left join instagram_rules a on a.workspace_id=n.workspace_id and a.connection_id=n.id
      left join instagram_routes r on r.workspace_id=n.workspace_id and r.connection_id=n.id and r.account=n.account
      left join rate_slots s on s.workspace_id=n.workspace_id and s.key='channel:'||n.id::text
     where n.workspace_id=$1 and n.channel='instagram' and n.config->>'unified'='true'`,
    [c.wid]
  )
  const connected = accounts.filter(
    (n) =>
      n.status === 'connected' &&
      n.access &&
      n.registered &&
      (!n.expires || Date.parse(n.expires) > Date.now())
  )
  const active = connected.filter((n) => n.enabled_at)
  const delayed = active.filter((n) => n.next_at?.getTime() > Date.now() + 1000)
  return {
    ...delivery,
    ...backlog,
    configured: !!settings() && origin.startsWith('https://'),
    approved: approved(),
    audience: testAudience(),
    connected: new Set(connected.map((n) => n.id)).size,
    reconnect: new Set(accounts.map((n) => n.id)).size - new Set(connected.map((n) => n.id)).size,
    drafts: connected.filter((n) => n.keyword && !n.enabled_at).length,
    enabled: active.length,
    keyword: active.length === 1 ? active[0].keyword : null,
    delayed: new Set(delayed.map((n) => n.id)).size,
  }
}
