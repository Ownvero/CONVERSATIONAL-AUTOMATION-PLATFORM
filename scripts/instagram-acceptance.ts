// Operator-only evidence collector. Do not add write paths or expose this
// service as a public endpoint. No provider data may enter diagnostics.
import 'dotenv/config'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { hash, origin, pool, preview, tenant, type Ctx } from '../src/server/core'
import { matchesMetaMessage } from '../src/server/instagram'
import {
  approved,
  checkAssignment,
  graphCall,
  instagramAccount,
  liveRegistered,
  missingGrant,
  permissions,
  testAudience,
  tokenOf,
} from '../src/server/instagram-meta'

type Options = { since: Date; connection?: string; readMeta?: boolean }

async function snapshot(c: Ctx, connection: string, since: Date) {
  if (c.demo) throw Error()
  const [n] = await c.q(
    `select n.* from connections n join instagram_routes r
       on r.connection_id=n.id and r.workspace_id=n.workspace_id and r.account=n.account
     where n.workspace_id=$1 and n.id=$2 and n.channel='instagram' and n.config->>'unified'='true'`,
    [c.wid, connection]
  )
  if (!n) throw Error()
  const audience = testAudience()
  const [rules] = await c.q(
    `select count(*)::int active, count(*) filter(where public_reply<>'')::int public
     from instagram_rules where workspace_id=$1 and connection_id=$2 and trigger_type='comment'
       and enabled_at is not null`,
    [c.wid, n.id]
  )
  // Only inspect a single designated test audience, current connection
  // generation, and signed callback provenance. Never match by body alone.
  const comments = audience
    ? await c.q(
        `select m.id,m.conversation_id,m.meta->>'commentId' comment_id,
      m.meta->>'commentAt' comment_at, i.address, m.created_at
     from identities i join conversations v on v.workspace_id=i.workspace_id and v.identity_id=i.id
       join messages m on m.workspace_id=v.workspace_id and m.conversation_id=v.id
     where i.workspace_id=$1 and i.connection_id=$2 and i.channel='instagram'
       and m.direction='in' and m.meta->>'type'='comment' and m.meta->>'live' is null
       and m.created_at >= $3 and m.meta->>'testUsername'=$4
       and m.meta->>'accountGeneration'=$5
       and m.meta->'signedInstagramWebhook'='true'::jsonb and m.meta->'restrictedAtReceipt'='true'::jsonb
     order by m.created_at desc limit 2`,
        [c.wid, n.id, since, audience, n.config.generation]
      )
    : []
  if (comments.length !== 1) return { n, rules, comments: comments.length }
  const comment = comments[0]
  const [event] = await c.q(
    `select processed_at from channel_events where workspace_id=$1 and connection_id=$2 and event_key=$3
      and created_at>=$4 and processed_at is not null and payload=''`,
    [c.wid, n.id, hash(JSON.stringify(['in', 'comment/' + comment.comment_id])), since]
  )
  const outbound = await c.q(
    `select m.status,m.provider_id,m.body,m.meta->>'readAt' read_at,
       m.meta->>'accountGeneration' generation,
       p.message_id is not null reserved,
       (select count(*)::int from instagram_activity a where a.workspace_id=m.workspace_id
         and a.connection_id=$2 and a.message_id=m.id and a.kind='private' and a.status='sent'
         and a.provider_id=m.provider_id) accepted,
       (select min(a.created_at) from instagram_activity a where a.workspace_id=m.workspace_id
         and a.connection_id=$2 and a.message_id=m.id and a.kind='private' and a.status='sent'
         and a.provider_id=m.provider_id) attempted_at,
       (select count(*)::int from instagram_activity a where a.workspace_id=m.workspace_id
         and a.connection_id=$2 and a.message_id=m.id and a.status='uncertain') uncertain,
       (select count(*)::int from instagram_activity a where a.workspace_id=m.workspace_id
         and a.connection_id=$2 and a.message_id=m.id and a.kind in ('public','fallback')) public_attempts
     from messages m left join private_replies p on p.workspace_id=m.workspace_id
        and p.connection_id=$2 and p.message_id=m.id and p.comment_hash=$5
     where m.workspace_id=$1 and m.conversation_id=$3 and m.direction='out'
       and m.meta->>'commentId'=$4 order by m.created_at limit 2`,
    [c.wid, n.id, comment.conversation_id, comment.comment_id, hash(comment.comment_id)]
  )
  return { n, rules, comments: 1, comment, processed: !!event, outbound }
}

type Observation = 'not requested' | 'unavailable' | 'matches' | 'mismatch'

export async function collectInstagramEvidence({ connection, since, readMeta = false }: Options) {
  const now = Date.now()
  if (
    preview ||
    !Number.isFinite(since.getTime()) ||
    since.getTime() > now ||
    now - since.getTime() > 7 * 86400000
  )
    throw Error()
  if (connection && !z.uuid().safeParse(connection).success) throw Error()
  const { rows } = await pool.query(
    'select connection_id,workspace_id from instagram_routes where ($1::uuid is null or connection_id=$1) limit 2',
    [connection || null]
  )
  if (rows.length !== 1) throw Error()
  const { workspace_id: wid, connection_id: cid } = rows[0]
  const { n, rules, comments, comment, processed, outbound } = await tenant(wid, (c) =>
    snapshot(c, cid, since)
  )
  const worker = (
    await pool.query(
      "select exists(select from heartbeats where name='worker' and last_at>now()-interval '90 seconds') online"
    )
  ).rows[0].online
  const send = outbound?.length === 1 ? outbound[0] : undefined
  const accepted = !!(
    processed &&
    send?.reserved &&
    send.generation === n.config.generation &&
    send.provider_id &&
    !send.uncertain &&
    send.accepted === 1 &&
    ['sent', 'delivered'].includes(send.status)
  )
  const audience = testAudience()
  let token: string | undefined
  try {
    token = tokenOf(n)
  } catch {}
  const fields = n.config.subscribedFields ?? (n.config.subscribedAt ? ['comments', 'messages'] : [])
  const remote: Record<'assignment' | 'corePermissions' | 'comment' | 'message', Observation> = {
    assignment: 'not requested',
    corePermissions: 'not requested',
    comment: 'not requested',
    message: 'not requested',
  }
  if (readMeta) {
    if (!token || !audience || !origin.startsWith('https:')) throw Error()
    remote.assignment = 'unavailable'
    try {
      await checkAssignment(n)
      remote.assignment = 'matches'
    } catch {}
    if (remote.assignment === 'matches') {
      const grantedScopes = await permissions(token)
      remote.corePermissions = !grantedScopes
        ? 'unavailable'
        : missingGrant({ config: { grantedScopes } }, true)
          ? 'mismatch'
          : 'matches'
      if (
        remote.corePermissions !== 'mismatch' &&
        comment &&
        processed &&
        instagramAccount.safeParse(comment.comment_id).success
      ) {
        remote.comment = 'unavailable'
        try {
          const result = await graphCall(token, comment.comment_id + '?fields=id,timestamp')
          remote.comment =
            result.id === comment.comment_id &&
            Math.abs(Date.parse(result.timestamp) - Date.parse(comment.comment_at)) < 1000
              ? 'matches'
              : 'mismatch'
        } catch {}
        if (
          remote.comment === 'matches' &&
          accepted &&
          /^[a-zA-Z0-9_-]{10,1000}={0,2}$/.test(send.provider_id)
        ) {
          remote.message = 'unavailable'
          try {
            const result = await graphCall(
              token,
              encodeURIComponent(send.provider_id) + '?fields=id,created_time,from,to,message'
            )
            remote.message = matchesMetaMessage(result, {
              providerId: send.provider_id,
              account: n.account,
              address: comment.address,
              body: send.body,
              attemptedAt: send.attempted_at,
            })
              ? 'matches'
              : 'mismatch'
          } catch {}
        }
      }
    }
    // Drop this snapshot if the selected account was disconnected or rotated
    // during the read-only provider checks.
    const unchanged = await tenant(wid, (c) =>
      c.q(
        `select secret from connections where id=$1 and workspace_id=$2 and status='connected'
       and config->>'generation'=$3`,
        [cid, wid, n.config.generation]
      )
    )
    if (unchanged[0]?.secret !== n.secret) throw Error()
  }
  return {
    schema: 1,
    observedAt: new Date(now).toISOString(),
    since: since.toISOString(),
    installation: {
      publicHttps: origin.startsWith('https:'),
      workerOnline: worker,
      routeMatches: true,
      credentialUsableLocally: !!token,
      approvedSending: approved(),
      pilotAudience: audience ? 'restricted' : audience === null ? 'invalid' : 'unrestricted',
      coreRegistrationRecorded:
        !!n.config.subscribedAt && ['comments', 'messages'].every((s) => fields.includes(s)),
      liveRegistrationRecorded: liveRegistered(n),
      activeCommentRules: rules.active,
      publicReplyRules: rules.public,
      renewalUncertain: !!n.config.refreshUncertainAt,
    },
    pilot: {
      signedComments: comments === 2 ? 'multiple' : comments,
      processed: !!processed,
      outboundMessages: outbound?.length === 2 ? 'multiple' : (outbound?.length ?? null),
      privateReservation: !!send?.reserved,
      acceptanceRecorded: accepted,
      readReceiptRecorded: !!(accepted && send.read_at),
      uncertainAttempts: send?.uncertain ?? null,
      publicAttempts: send?.public_attempts ?? null,
    },
    remote,
    recipientConfirmation: 'requires independent tester confirmation',
    duplicateScope: 'local reservation and outbound records only',
  }
}

async function main() {
  try {
    const { values } = parseArgs({
      options: {
        connection: { type: 'string' },
        since: { type: 'string' },
        'read-meta': { type: 'boolean' },
      },
    })
    const since =
      values.since === undefined
        ? new Date(Date.now() - 1800000)
        : new Date(z.iso.datetime().parse(values.since))
    console.log(
      JSON.stringify(
        await collectInstagramEvidence({
          connection: values.connection,
          since,
          readMeta: values['read-meta'],
        }),
        null,
        2
      )
    )
  } catch {
    console.error(
      'No report. Verify a single routed non-demo account or --connection UUID, a UTC --since within seven days and database access. --read-meta also needs HTTPS, a usable credential and one restricted test username.'
    )
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main()
