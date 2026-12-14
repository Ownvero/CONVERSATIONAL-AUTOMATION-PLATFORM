import { z } from 'zod'
import { createHmac } from 'node:crypto'
import { buildRequest } from './channels.adapters'
import { fail, origin, seal, unseal, id, type Ctx } from './core'
import { safeFetch } from './safe'

const graph = 'https://graph.facebook.com/v27.0/'
export const instagramHook = '/api/v1/instagram/webhook'
export const instagramRedirect = origin + '/api/v1/channels/oauth'
export const instagramAccount = z.string().regex(/^\d{1,40}$/)
export const unified = () => process.env.INSTAGRAM_LOGIN === 'unified'
// An invalid test audience must never widen to the entire account.
export function testAudience() {
  const raw = process.env.INSTAGRAM_TEST_USERNAME
  if (!raw) return ''
  const name = raw.trim().replace(/^@/, '').toLowerCase()
  return /^(?!\.)(?!.*\.\.)[a-z0-9_.]{1,30}(?<!\.)$/.test(name) ? name : null
}
export const approved = () => process.env.INSTAGRAM_LIVE_SENDS === 'true' && testAudience() !== null
export const liveEntitled = () => process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED === 'true'
const coreFields = ['comments', 'messages']
const extendedFields = ['messaging_postbacks', 'messaging_referral', 'messaging_seen']
const settingsSchema = z.object({
  INSTAGRAM_META_APP_ID: instagramAccount,
  INSTAGRAM_META_CONFIG_ID: instagramAccount,
  INSTAGRAM_META_APP_SECRET: z.string().min(16),
  INSTAGRAM_VERIFY_TOKEN: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
})
export function settings() {
  const env = settingsSchema.safeParse(process.env)
  return env.success && unified() ? env.data : undefined
}
export function missingSettings() {
  const env = settingsSchema.safeParse(process.env)
  const keys = env.success ? [] : env.error.issues.map((issue) => String(issue.path[0]))
  if (!origin.startsWith('https://')) keys.push('APP_ORIGIN (HTTPS)')
  return keys
}
function config() {
  const env = settings()
  if (!env) fail('The installation owner needs to configure Meta Unified Login first.', 503)
  return env
}

export type Outcome = 'failed' | 'blocked' | 'rate_limited' | 'temporary' | 'reconnect' | 'uncertain'
export class MetaError extends Error {
  constructor(
    readonly outcome: Outcome,
    message: string,
    readonly wait = 0,
    readonly credentialDenied = false
  ) {
    super(message)
  }
}

// Only these fixed-host requests can leave this module. Replace the transport,
// never the auth, webhook, worker, or queue logic, in integration tests.
export const metaTransport = { request: safeFetch }
function redact(value: unknown, token: string) {
  let s = typeof value === 'string' ? value : ''
  for (const v of [token, process.env.INSTAGRAM_META_APP_SECRET, process.env.INSTAGRAM_VERIFY_TOKEN]) {
    if (v) s = s.replaceAll(v, '[redacted]').replaceAll(encodeURIComponent(v), '[redacted]')
  }
  return s
    .replace(/((?:access_token|appsecret_proof|ticket)(?:=|%3D)|Bearer\s+)\S+/gi, '[redacted]')
    .replace(/\b(?:EAA|IGA)[A-Za-z0-9_-]{16,}/g, '[redacted]')
    .slice(0, 600)
}
export function classify(status: number, data: any, retryAfter: string, token: string) {
  const e = data?.error
  const code = Number(e?.code)
  const sub = Number(e?.error_subcode)
  const msg = redact(e?.message, token)
  const desc = [
    'HTTP ' + status,
    Number.isFinite(code) ? 'Meta ' + code + (Number.isFinite(sub) ? '/' + sub : '') : '',
    msg,
    redact(e?.fbtrace_id, token),
  ]
    .filter(Boolean)
    .join(' · ')
  if (status === 401 || [102, 190].includes(code))
    return new MetaError('reconnect', 'Reconnect Instagram. ' + desc, 0, true)
  if (status === 429 || [4, 17, 32, 613, 80001, 80002, 80003, 80004, 80005, 80006, 80008].includes(code)) {
    const seconds = Number(retryAfter)
    const delay = seconds > 0 ? seconds * 1000 : Date.parse(retryAfter) - Date.now()
    return new MetaError('rate_limited', desc, Math.max(60000, Math.min(delay || 300000, 7 * 86400000)))
  }
  // Meta documents these subcodes as policy/window failures. Only a
  // recipient-specific block should trigger a public fallback.
  if (
    (code === 10 && [2018278, 2534022, 2018065].includes(sub)) ||
    (code === 100 && [2534025, 2534029].includes(sub))
  )
    return new MetaError('failed', desc)
  // A proxy timeout or generic provider failure cannot establish that a write
  // was rejected. Only an explicit, structured temporary denial is retryable.
  if (
    status === 408 ||
    status === 504 ||
    (status >= 500 && !(e?.is_transient === true && [1, 2].includes(code)))
  )
    return new MetaError('uncertain', desc)
  if (e?.is_transient === true && [1, 2].includes(code)) return new MetaError('temporary', desc, 30000)
  // Permission, policy and "already replied" errors must never leak a public response.
  // User-facing prose can describe a window or policy failure as a generic
  // inability to receive messages. Require the explicit recipient error.
  if (code === 551 && status !== 403) return new MetaError('blocked', desc)
  if (status === 403 || [10, 200].includes(code))
    return new MetaError('reconnect', 'Check permissions and reconnect Instagram. ' + desc)
  return new MetaError(e || (status >= 400 && status < 500 && status !== 408) ? 'failed' : 'uncertain', desc)
}
export async function graphCall(
  token: string,
  path: string,
  body?: object,
  method: 'GET' | 'POST' | 'DELETE' = body ? 'POST' : 'GET'
) {
  let res
  try {
    res = await metaTransport.request(graph + path, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      method,
      body: body ? JSON.stringify(body) : undefined,
      timeout: 9000,
    })
  } catch {
    throw new MetaError(
      method === 'GET' ? 'temporary' : 'uncertain',
      method === 'GET'
        ? 'Meta could not be reached.'
        : 'No response from Meta. Check Instagram before taking any action.',
      30000
    )
  }
  let data
  try {
    data = JSON.parse(res.body)
  } catch {}
  if (res.status < 200 || res.status >= 300 || data?.error || !data) {
    const error = classify(res.status, data, res.headers['retry-after'], token)
    // Read-only requests have no ambiguous side effect.
    if (method === 'GET' && error.outcome === 'uncertain')
      throw new MetaError('temporary', error.message, 30000)
    throw error
  }
  return data
}
export function loginParams() {
  const { INSTAGRAM_META_APP_ID: appId, INSTAGRAM_META_CONFIG_ID: configId } = config()
  return { appId, configId }
}
export function loginURL(state: string) {
  const { appId, configId } = loginParams()
  return (
    'https://www.facebook.com/dialog/oauth?' +
    new URLSearchParams({
      client_id: appId,
      config_id: configId,
      redirect_uri: instagramRedirect,
      response_type: 'code',
      prompt: 'login',
      state,
    })
  )
}
export async function exchangeUnified(code: string, login: { appId: string; configId: string }) {
  const { INSTAGRAM_META_APP_ID, INSTAGRAM_META_APP_SECRET, INSTAGRAM_META_CONFIG_ID } = config()
  if (login.appId !== INSTAGRAM_META_APP_ID || login.configId !== INSTAGRAM_META_CONFIG_ID)
    fail('Login configuration changed. Start again.')
  // Documented Unified Login code exchange. Never include this URL, code or
  // response in exceptions, browser redirects, activity records or logs.
  const params = new URLSearchParams({
    client_id: INSTAGRAM_META_APP_ID,
    client_secret: INSTAGRAM_META_APP_SECRET,
    code,
    redirect_uri: instagramRedirect,
  })
  const res = await metaTransport.request(graph + 'oauth/access_token?' + params)
  const data = JSON.parse(res.body)
  if (res.status !== 200 || !data?.access_token) fail('Meta did not authorize the connection.')
  const token = z.string().min(1).parse(data.access_token)
  const business = await graphCall(token, 'me?fields=client_business_id')
  const clientBusinessId = instagramAccount.parse(business.client_business_id)
  const expiresAt =
    Number(data.expires_in) > 0
      ? new Date(Date.now() + Number(data.expires_in) * 1000).toISOString()
      : undefined
  const accounts = []
  let cursor = ''
  for (let i = 0; i < 10; i++) {
    const page = await graphCall(
      token,
      'me/assigned_instagram_accounts?fields=id,username&limit=100' + cursor
    )
    for (const user of page.data) {
      const account = instagramAccount.parse(user.id)
      accounts.push({ account, name: '@' + z.string().min(1).max(64).parse(user.username), expiresAt })
    }
    if (!page.paging?.next || !page.paging?.cursors?.after) break
    cursor = '&after=' + encodeURIComponent(page.paging.cursors.after)
  }
  return { accounts, unified: { ...login, token, clientBusinessId } }
}
// Permission discovery is advisory where Meta does not expose the permissions
// edge for a system user. Never present the requested configuration as a grant.
export async function permissions(token: string): Promise<string[] | undefined> {
  const result = await graphCall(token, 'me/permissions?fields=permission,status&limit=100').catch(
    (error) => {
      // Missing permissions-edge support is distinct from an expired/revoked
      // credential. Never convert a token denial into a successful access check.
      if (error instanceof MetaError && error.credentialDenied) throw error
      return null
    }
  )
  if (!Array.isArray(result?.data) || result.paging?.next) return
  return result.data
    .filter(
      (p: any) =>
        p?.status === 'granted' &&
        typeof p.permission === 'string' &&
        /^(?:instagram_[a-z_]+|business_management)$/.test(p.permission)
    )
    .map((p: any) => p.permission)
}
export function missingGrant(n: any, comment: boolean) {
  const scopes = n.config?.grantedScopes
  const required = ['instagram_basic', 'instagram_manage_messages']
  if (comment) required.push('instagram_manage_comments')
  if (Array.isArray(scopes) && required.some((s) => !scopes.includes(s)))
    return 'Instagram permissions changed. Reconnect this account.'
}
export function liveRegistered(n: any) {
  const fields = n.config?.subscribedFields
  return liveEntitled() && Array.isArray(fields) && fields.includes('live_comments')
}

// Business Login tokens can outlive individual asset assignments. A profile
// read alone does not prove that this portfolio still owns the selected asset.
export async function assignedName(token: string, businessId: string, account: string) {
  const owner = await graphCall(token, 'me?fields=client_business_id')
  if (!instagramAccount.safeParse(owner.client_business_id).success)
    throw new MetaError('failed', 'Meta did not report this business portfolio.')
  if (owner.client_business_id !== businessId)
    throw new MetaError('reconnect', 'Business portfolio changed. Reconnect Instagram.')
  let cursor = ''
  for (let i = 0; i < 10; i++) {
    const page = await graphCall(
      token,
      'me/assigned_instagram_accounts?fields=id,username&limit=100' + cursor
    )
    if (!Array.isArray(page.data)) break
    const profile = page.data.find((item: any) => item?.id === account)
    if (profile && typeof profile.username === 'string' && profile.username.trim())
      return '@' + profile.username.trim().slice(0, 64)
    if (profile) break
    if (!page.paging?.next)
      throw new MetaError('reconnect', 'Account assignment changed. Reconnect Instagram.')
    if (!page.paging?.cursors?.after) break
    cursor = '&after=' + encodeURIComponent(page.paging.cursors.after)
  }
  throw new MetaError('failed', 'Meta did not confirm account assignment. Check the portfolio.')
}

export function checkAssignment(n: any) {
  return assignedName(
    tokenOf(n),
    instagramAccount.parse(JSON.parse(unseal(n.secret)).clientBusinessId),
    n.account
  )
}

export async function subscribeAccount(account: string, token: string, extended = false) {
  const fields = [
    ...coreFields,
    ...(extended ? extendedFields : []),
    ...(liveEntitled() ? ['live_comments'] : []),
  ]
  const result = await graphCall(token, instagramAccount.parse(account) + '/subscribed_apps', {
    subscribed_fields: fields.join(','),
  })
  if (result.success !== true) fail('Meta did not confirm the comments and messages subscription.')
  return fields
}
export async function connectUnified(c: Ctx, selection: any, secret: any) {
  if (c.demo || !unified() || !origin.startsWith('https://'))
    fail('Unified Login requires a live HTTPS workspace.')
  const { account, expiresAt } = selection
  const env = config()
  if (env.INSTAGRAM_META_APP_ID !== secret.appId || env.INSTAGRAM_META_CONFIG_ID !== secret.configId)
    fail('Start login again.')
  const now = new Date().toISOString()
  const name = await assignedName(secret.token, secret.clientBusinessId, account).catch(() =>
    fail('Meta could not confirm this portfolio and account. Start login again.')
  )
  const grantedScopes = await permissions(secret.token)
  const reason = missingGrant({ config: { grantedScopes } }, true)
  if (reason) fail(reason)
  const [row] = await c.q(
    `insert into connections(channel,account,name,secret,status,config)
    values('instagram',$1,$2,$3,'connected',$4)
    on conflict(workspace_id,channel,account) do update set name=excluded.name,secret=excluded.secret,
    status='connected',config=excluded.config,updated_at=now() returning id`,
    [
      account,
      name,
      seal(JSON.stringify(secret)),
      {
        unified: true,
        generation: id(),
        oauth: true,
        connectedAt: now,
        grantedScopes,
        verifiedName: name,
        checkedAt: now,
        subscribedAt: now,
        expiresAt,
      },
    ]
  )
  const routes = await c.q(
    `insert into instagram_routes(account,connection_id) values($1,$2)
    on conflict(account) do nothing returning account`,
    [account, row.id]
  )
  if (
    !routes.length &&
    !(
      await c.q('select account from instagram_routes where account=$1 and connection_id=$2', [
        account,
        row.id,
      ])
    ).length
  )
    fail('This Instagram account is already connected to another workspace.', 409)
  try {
    const subscribedFields = await subscribeAccount(account, secret.token)
    await c.q('update connections set config=config||$2::jsonb where id=$1', [row.id, { subscribedFields }])
  } catch (e) {
    fail(
      e instanceof MetaError
        ? e.message
        : 'Could not subscribe the account to comments and messages. Check Meta settings.'
    )
  }
  await c.q('update instagram_rules set enabled_at=null,revision=gen_random_uuid() where connection_id=$1', [
    row.id,
  ])
  await c.emit('channel.connected', { connectionId: row.id, channel: 'instagram' })
  return { id: row.id }
}

export function tokenOf(n: any): string {
  if (
    !n.secret ||
    !n.config?.unified ||
    n.status !== 'connected' ||
    (n.config.expiresAt && !(Date.parse(n.config.expiresAt) > Date.now()))
  )
    throw new MetaError('reconnect', 'Reconnect Instagram. Access is missing or expired.')
  let secret
  try {
    secret = JSON.parse(unseal(n.secret))
  } catch {
    // A missing local encryption key is recoverable. It is not evidence that
    // Meta revoked access and must never erase the sealed credential.
    throw new MetaError('failed', 'Reconnect Instagram. Saved access could not be read.')
  }
  const env = settings()
  if (
    !env ||
    !secret ||
    secret.appId !== env.INSTAGRAM_META_APP_ID ||
    secret.configId !== env.INSTAGRAM_META_CONFIG_ID ||
    !secret.token
  )
    throw new MetaError('failed', 'Reconnect Instagram with the current Meta app configuration.')
  return secret.token
}
// Manual renewal only. Generating a business token is a write without an
// idempotency key. Do not retry a lost or ambiguous response in a worker.
export async function refreshUnified(c: Ctx, n: any) {
  if (!n.config.grantedScopes?.includes('business_management'))
    fail('Token renewal requires a confirmed business_management grant. Check access or reconnect.')
  if (n.config.refreshUncertainAt)
    fail('Review the last token issue in Meta and reconnect before another renewal.', 409)
  if (n.config.refreshedAt && Date.now() - Date.parse(n.config.refreshedAt) < 60000)
    fail('Access was just refreshed. Check the current expiry.', 409)
  const token = tokenOf(n)
  const secret = JSON.parse(unseal(n.secret))
  const businessId = instagramAccount.parse(secret.clientBusinessId)
  try {
    await checkAssignment(n)
    const fresh = await permissions(token)
    if (fresh && missingGrant({ config: { grantedScopes: fresh } }, true))
      throw new MetaError('reconnect', 'Instagram permissions changed. Reconnect this account.')
    if (!fresh?.includes('business_management')) {
      await c.q('update connections set config=config||$2::jsonb where id=$1', [
        n.id,
        { grantedScopes: fresh ?? null },
      ])
      return { ok: false, error: 'Meta did not confirm business_management. Check access before renewal.' }
    }
  } catch (e) {
    if (e instanceof MetaError && e.outcome === 'reconnect') await revoke(c, n)
    return {
      ok: false,
      error: 'Meta could not confirm the current business and account assignment. Check access.',
    }
  }
  const proof = createHmac('sha256', config().INSTAGRAM_META_APP_SECRET).update(token).digest('hex')
  const started = Date.now()
  let issued = false
  try {
    const result = await graphCall(token, businessId + '/system_user_access_tokens', {
      appsecret_proof: proof,
      fetch_only: false,
      set_token_expires_in_60_days: true,
      asset: instagramAccount.parse(n.account),
      scope: [
        'instagram_basic',
        'instagram_manage_comments',
        'instagram_manage_messages',
        'business_management',
      ].join(','),
    })
    issued = true
    const next = z.string().min(1).parse(result.access_token)
    await assignedName(next, businessId, n.account)
    const profile = await graphCall(next, n.account + '?fields=id,username')
    const grantedScopes = await permissions(next)
    if (profile.id !== n.account || !grantedScopes || missingGrant({ config: { grantedScopes } }, true))
      throw Error('Unconfirmed token')
    const seconds = Math.min(60 * 86400, Number(result.expires_in ?? 60 * 86400))
    if (!Number.isFinite(seconds) || seconds <= 0) throw Error('Invalid token lifetime')
    const expiresAt = new Date(started + seconds * 1000).toISOString()
    const now = new Date().toISOString()
    await c.q('update connections set secret=$2,config=config||$3::jsonb,updated_at=now() where id=$1', [
      n.id,
      seal(JSON.stringify({ ...secret, token: next })),
      { grantedScopes, expiresAt, checkedAt: now, refreshedAt: now },
    ])
    await c.emit('channel.refreshed', { connectionId: n.id })
    return { ok: true, expiresAt }
  } catch (e) {
    if (!issued && e instanceof MetaError && !['uncertain', 'temporary'].includes(e.outcome)) {
      if (e.outcome === 'reconnect') await revoke(c, n)
      return {
        ok: false,
        error: 'Token renewal was declined. Check access in Meta and reconnect if required.',
      }
    }
    await c.q('update connections set config=config||$2::jsonb,updated_at=now() where id=$1', [
      n.id,
      { refreshUncertainAt: new Date().toISOString() },
    ])
    await c.emit('channel.refresh_uncertain', { connectionId: n.id })
    return {
      ok: false,
      error:
        'Token issuance could not be confirmed. Check Meta and reconnect. The saved token was not replaced.',
    }
  }
}
export async function revoke(c: Ctx, n: any) {
  const changed = await c.q(
    `update connections set status='revoked',secret='',
     config=config-'studioCommentsAt'-'grantedScopes'-'subscribedFields'-'subscribedAt'-'checkedAt',
     updated_at=now() where id=$1 and config->>'generation' is not distinct from $2 returning id`,
    [n.id, n.config.generation]
  )
  if (changed.length) {
    await c.q(
      'update instagram_rules set enabled_at=null,revision=gen_random_uuid() where connection_id=$1',
      [n.id]
    )
    await c.emit('channel.reconnect', { connectionId: n.id })
  }
}
export async function sendInstagram(n: any, i: any, m: any) {
  if (!approved()) throw new MetaError('failed', 'Instagram sending is disabled by the installation owner.')
  const token = tokenOf(n)
  const account = instagramAccount.parse(n.account)
  const reason = missingGrant(n, !!m.meta.commentId)
  if (reason) throw new MetaError('reconnect', reason)
  if (m.meta.live) {
    if (!liveRegistered(n) || !instagramAccount.safeParse(m.meta.mediaId).success)
      throw new MetaError('failed', 'Live comments are unavailable.')
    // Never use the seven-day post window as evidence that a broadcast
    // continues. Read its current state on every attempt, including retries.
    const live = await graphCall(token, account + '/live_media?fields=id,live_status')
    if (
      !Array.isArray(live.data) ||
      !live.data.some((item: any) => item.id === m.meta.mediaId && item.live_status === 'STARTED')
    )
      throw new MetaError('failed', 'The broadcast is no longer live or its status could not be confirmed.')
  }
  let payload
  try {
    if (Buffer.byteLength(m.body || '', 'utf8') > 1000) throw Error()
    // Reuse the common Meta format validation and body, never the legacy
    // Instagram Login endpoint or its Authorization header.
    const req = buildRequest('instagram', account, {}, instagramAccount.parse(i.address), m, '')
    payload = JSON.parse(req.body!)
  } catch {
    throw new MetaError(
      'failed',
      'Unsupported Instagram format. Private replies need text only. Use up to 1,000 bytes.'
    )
  }
  const result = await graphCall(token, account + '/messages', payload)
  if (typeof result.message_id !== 'string' || !result.message_id)
    throw new MetaError('uncertain', 'Meta returned no message ID. Check Instagram.')
  if (result.recipient_id != null && result.recipient_id !== i.address)
    throw new MetaError(
      'uncertain',
      'Meta returned a different recipient. Verify the message before proceeding.'
    )
  return { providerId: result.message_id }
}
