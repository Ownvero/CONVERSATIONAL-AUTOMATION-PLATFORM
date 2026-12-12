import { z } from 'zod'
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
    readonly wait = 0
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
    .replace(/(access_token=|Bearer\s+)\S+/gi, '[redacted]')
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
    return new MetaError('reconnect', 'Reconnect Instagram. ' + desc)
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
  if (e && (e.is_transient === true || [1, 2].includes(code) || status >= 500))
    return new MetaError('temporary', desc, 30000)
  // Permission, policy and "already replied" errors must never leak a public response.
  if (
    code === 551 ||
    (e &&
      status !== 403 &&
      ![10, 200].includes(code) &&
      /(?:recipient|user|person) (?:has blocked (?:you|this account)|cannot receive messages|is (?:currently )?unavailable to receive messages)|cannot send messages to this (?:user|recipient)/i.test(
        msg
      ))
  )
    return new MetaError('blocked', desc)
  if (status === 403 || [10, 200].includes(code))
    return new MetaError('reconnect', 'Check permissions and reconnect Instagram. ' + desc)
  return new MetaError(e || (status >= 400 && status < 500 && status !== 408) ? 'failed' : 'uncertain', desc)
}
export async function graphCall(token: string, path: string, body?: object) {
  let res
  try {
    res = await metaTransport.request(graph + path, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      timeout: 9000,
    })
  } catch {
    throw new MetaError(
      body ? 'uncertain' : 'temporary',
      body
        ? 'No response from Meta. Check Instagram before taking any action.'
        : 'Meta could not be reached.',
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
    if (!body && error.outcome === 'uncertain') throw new MetaError('temporary', error.message, 30000)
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
export async function subscribeAccount(account: string, token: string) {
  const result = await graphCall(token, instagramAccount.parse(account) + '/subscribed_apps', {
    subscribed_fields: 'comments,messages',
  })
  if (result.success !== true) fail('Meta did not confirm the comments and messages subscription.')
}
export async function connectUnified(c: Ctx, selection: any, secret: any) {
  if (c.demo || !unified() || !origin.startsWith('https://'))
    fail('Unified Login requires a live HTTPS workspace.')
  const { account, name, expiresAt } = selection
  const env = config()
  if (env.INSTAGRAM_META_APP_ID !== secret.appId || env.INSTAGRAM_META_CONFIG_ID !== secret.configId)
    fail('Start login again.')
  const now = new Date().toISOString()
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
    await subscribeAccount(account, secret.token)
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
    throw new MetaError('reconnect', 'Reconnect Instagram. Saved access could not be read.')
  }
  const env = settings()
  if (
    !env ||
    !secret ||
    secret.appId !== env.INSTAGRAM_META_APP_ID ||
    secret.configId !== env.INSTAGRAM_META_CONFIG_ID ||
    !secret.token
  )
    throw new MetaError('reconnect', 'Reconnect Instagram with the current Meta app configuration.')
  return secret.token
}
export async function revoke(c: Ctx, n: any) {
  const changed = await c.q(
    "update connections set status='error',updated_at=now() where id=$1 and config->>'generation'=$2 returning id",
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
  const recipient = m.meta.commentId
    ? { comment_id: instagramAccount.parse(m.meta.commentId) }
    : { id: instagramAccount.parse(i.address) }
  if (!m.body || Object.keys(m.media || {}).length)
    throw new MetaError('failed', 'Use a text reply with a link for this Instagram connection.')
  const result = await graphCall(tokenOf(n), instagramAccount.parse(n.account) + '/messages', {
    recipient,
    message: { text: m.body },
  })
  if (typeof result.message_id !== 'string' || !result.message_id)
    throw new MetaError('uncertain', 'Meta returned no message ID. Check Instagram.')
  return { providerId: result.message_id }
}
