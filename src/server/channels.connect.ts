import { embeddedSignupEnabled, whatsAppActions } from './channels.whatsapp'
import {
  clientKey,
  openId,
  tikTokGrant,
  tikTokLogin,
  tikTokName,
  tikTokVideos,
  revokeTikTok,
  businessMessagingAllowed,
} from './channels.tiktok'
import { youtubeId, blueskyHandle, publicProfile, readPublicFeed } from './channels.public'
import * as instagram from './instagram-meta'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { type Action, type Ctx, fail, seal, unseal, origin, hash, id } from './core'
import {
  type Keys,
  line,
  viber,
  viberHeaders,
  fb,
  ig,
  graph,
  basic,
  bearer,
  telegram,
  resend,
  twilio,
  callProvider,
  jsonPost,
  templateRow,
  extractTemplateVariables,
  permanent,
} from './channels.adapters'
import {
  metaProviders,
  providers,
  providerRegistry,
  REGISTRY_VERSION,
  resolveChannelState,
  type Provider,
} from '../shared/channels'

const who = z.object({ connectionId: z.uuid() })
const numeric = z
  .string()
  .trim()
  .regex(/^\d{1,32}$/)
const credential = z
  .string()
  .trim()
  .min(8)
  .max(4096)
  .regex(/^[\x21-\x7E]+$/)
const verifyToken = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/)
const channel = z.enum(providers)
const name = z.string().trim().min(1).max(100)
const publicInput = { name }
const meta = { ...publicInput, account: numeric, token: credential, appSecret: credential, verifyToken }
export const directInput = z.discriminatedUnion('channel', [
  z.object({
    ...publicInput,
    channel: z.literal('line'),
    account: z.string().regex(/^U[0-9a-f]{32}$/i),
    token: credential,
    appSecret: credential,
  }),
  z.object({
    ...publicInput,
    channel: z.literal('viber'),
    account: z.string().regex(/^pa:\d{1,32}$/),
    token: credential,
  }),
  z.object({ ...publicInput, channel: z.literal('youtube'), account: youtubeId, token: credential }),
  z.object({ ...publicInput, channel: z.literal('bluesky'), account: blueskyHandle }),
  z.object({ ...meta, channel: z.literal('instagram') }),
  z.object({ ...meta, channel: z.literal('messenger') }),
  z.object({ ...meta, channel: z.literal('whatsapp'), waba: numeric }),
  z.object({
    ...publicInput,
    channel: z.literal('email'),
    account: z.email().toLowerCase(),
    token: credential,
    webhookSecret: credential,
  }),
  z.object({
    ...publicInput,
    channel: z.literal('sms'),
    account: z.string().regex(/^\+[1-9]\d{6,14}$/),
    sid: z.string().regex(/^AC[0-9a-fA-F]{32}$/),
    token: credential,
  }),
  z.object({
    ...publicInput,
    channel: z.literal('telegram'),
    account: numeric,
    token: z.string().regex(/^\d{1,32}:[A-Za-z0-9_-]{20,128}$/),
    webhookSecret: verifyToken,
  }),
  z.object({
    ...publicInput,
    channel: z.literal('tiktok'),
    account: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{4,100}$/),
    appSecret: credential,
  }),
])

export function allowLive(c: Ctx) {
  if (c.demo) fail('External connections are disabled in the demo workspace', 403)
}
export function hook(c: Ctx, channel: string, connectionId: string) {
  return (
    origin +
    '/api/v1/channels/hooks/' +
    c.wid +
    '/' +
    (metaProviders.includes(channel) ? 'meta' : channel === 'email' ? 'email' : connectionId)
  )
}
export const redirectUri = origin + '/api/v1/channels/oauth'
export function credentials(connection: any): Keys {
  if (!connection?.secret) throw permanent('Credentials unavailable')
  return JSON.parse(unseal(connection.secret))
}
export function canMessageTikTok(row: any): boolean {
  return row?.channel === 'tiktok' && !!row.secret && businessMessagingAllowed(row, credentials(row))
}

export async function getConnection(c: Ctx, b: any, lock = false, includeDisconnected = false) {
  const { connectionId } = who.parse(b)
  const [connection] = await c.q(
    'select * from connections where workspace_id=$1 and id=$2' + (lock ? ' for update' : ''),
    [c.wid, connectionId]
  )
  if (
    !connection ||
    !channel.safeParse(connection.channel).success ||
    (!includeDisconnected && !connection.secret)
  )
    fail('Connection unavailable', 404)
  return connection
}
// Twilio only returns number-specific capabilities. Owning an SMS number
// never implies an MMS entitlement, even within a single Account SID.
export async function twilioSender(account: string, keys: Keys, request = callProvider) {
  const profile = await request({
    url: twilio + '/' + keys.sid + '/IncomingPhoneNumbers.json?PhoneNumber=' + encodeURIComponent(account),
    headers: basic(keys),
  })
  const number = profile.incoming_phone_numbers?.find((p: any) =>
    p.phone_number === account && (!p.account_sid || p.account_sid === keys.sid)
  )
  if (number?.capabilities?.sms !== true)
    throw permanent('Twilio did not confirm SMS capability for this number.')
  return { verifiedName: account, mms: number.capabilities.mms === true }
}

async function checkedSender(provider: Provider, account: string, keys: Keys) {
  return provider === 'sms'
    ? twilioSender(account, keys)
    : { verifiedName: await checkedName(provider, account, keys), mms: undefined }
}

export async function checkedName(provider: Provider, account: string, k: Keys) {
  let profile
  switch (provider) {
    case 'instagram':
      profile = await callProvider({ url: ig + '/me?fields=id,user_id,username', headers: bearer(k.token) })
      if (String(profile.user_id || profile.id) === account) return profile.username || account
      break
    case 'messenger':
      profile = await callProvider({ url: fb + '/me?fields=id,name', headers: bearer(k.token) })
      if (String(profile.id) === account) return profile.name || account
      break
    case 'whatsapp':
      profile = await callProvider({
        url: fb + '/' + k.waba + '/phone_numbers?fields=id,display_phone_number,verified_name&limit=100',
        headers: bearer(k.token),
      })
      profile = profile.data?.find((p: any) => String(p.id) === account)
      if (profile) return profile.verified_name || profile.display_phone_number || account
      break
    case 'youtube':
    case 'bluesky':
      return publicProfile(provider, account, k)
    case 'line':
      profile = await callProvider({ url: line + '/info', headers: bearer(k.token) })
      if (profile.userId === account) return profile.displayName || account
      break
    case 'viber':
      profile = await callProvider(jsonPost(viber + '/get_account_info', {}, viberHeaders(k)))
      if (profile.id === account && profile.name) return String(profile.name).slice(0, 28)
      break
    case 'telegram':
      profile = await callProvider({ url: telegram + k.token + '/getMe' })
      if (String(profile.result?.id) === account) return profile.result.username || account
      break
    case 'sms':
      return (await twilioSender(account, k)).verifiedName
    case 'email': {
      const domain = account.slice(account.lastIndexOf('@') + 1)
      profile = await callProvider({ url: resend + '/domains?limit=100', headers: bearer(k.token) })
      if (profile.data?.some((p: any) => p.name === domain && p.status === 'verified')) return account
      break
    }
    case 'tiktok':
      return k.token ? tikTokName(account, k) : ''
  }
  throw permanent('Provider account does not match these credentials or lacks access')
}
async function register(
  c: Ctx,
  provider: Provider,
  account: string,
  label: string,
  keys: Keys,
  extras: any = {}
) {
  allowLive(c)
  if (!origin.startsWith('https://'))
    fail('Set APP_ORIGIN to a public HTTPS address before connecting a provider')
  if (provider === 'instagram' && instagram.unified())
    fail('Use Connect with Meta for this Instagram installation.')
  const { verifiedName, mms } = await checkedSender(provider, account, keys)
  if (provider === 'viber') keys.senderName = verifiedName
  const config = {
    verifiedName,
    mms,
    checkedAt: verifiedName ? new Date().toISOString() : null,
    generation: id(),
    ...extras,
  }
  const [row] = await c.q(
    `insert into connections(channel,name,account,secret,status,config)
    values($1,$2,$3,$4,'connected',$5)
    on conflict(workspace_id,channel,account) do update set name=excluded.name,secret=excluded.secret,status=excluded.status,config=excluded.config,updated_at=now()
    returning id`,
    [provider, label, account, seal(JSON.stringify(keys)), config]
  )
  if (extras.expiresAt) await scheduleRefresh(c, row.id, config.generation, extras.expiresAt)
  await c.emit('channel.connected', { connectionId: row.id, channel: provider })
  return { id: row.id }
}
async function scheduleRefresh(c: Ctx, connectionId: string, generation: string, expiresAt: string) {
  const now = Date.now(),
    ttl = Date.parse(expiresAt) - now
  const due = new Date(now + Math.max(30000, ttl - Math.min(ttl * 0.2, 14 * 86400000)))
  await c.job('channels.refresh', { connectionId, generation }, 'channels.refresh/' + generation, due)
}
async function refresh(c: Ctx, row: any) {
  if (row.channel === 'instagram' && row.config.unified) return instagram.refreshUnified(c, row)
  if (row.channel === 'tiktok') {
    const k = credentials(row)
    if (!k.clientKey || !k.appSecret || !k.refreshToken || row.status !== 'connected')
      fail('Reconnect through TikTok Login Kit')
    const grant = await tikTokGrant(k.clientKey, k.appSecret, {
      refresh: k.refreshToken,
      account: row.account,
    })
    const config = {
      ...row.config,
      generation: id(),
      grantedScopes: grant.grantedScopes,
      expiresAt: grant.expiresAt,
      checkedAt: new Date().toISOString(),
    }
    await c.q('update connections set secret=$3,config=$4,updated_at=now() where workspace_id=$1 and id=$2', [
      c.wid,
      row.id,
      seal(JSON.stringify({ ...k, token: grant.token, refreshToken: grant.refreshToken })),
      config,
    ])
    await scheduleRefresh(c, row.id, config.generation, grant.expiresAt)
    await c.emit('channel.refreshed', { connectionId: row.id })
    return { expiresAt: grant.expiresAt }
  }
  if (row.channel !== 'instagram') fail('Reconnect through the provider to replace this credential')
  const keys = credentials(row)
  const next = await callProvider({
    url:
      'https://graph.instagram.com/refresh_access_token?' +
      new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: keys.token! }),
  })
  const token = credential.parse(next.access_token)
  const expiresAt = new Date(Date.now() + z.number().positive().parse(next.expires_in) * 1000).toISOString()
  const config = { ...row.config, generation: id(), expiresAt, checkedAt: new Date().toISOString() }
  await c.q(
    "update connections set secret=$3,status='connected',config=$4,updated_at=now() where workspace_id=$1 and id=$2",
    [c.wid, row.id, seal(JSON.stringify({ ...keys, token })), config]
  )
  await scheduleRefresh(c, row.id, config.generation, expiresAt)
  await c.emit('channel.refreshed', { connectionId: row.id })
  return { expiresAt }
}
export async function refreshJob(c: Ctx, b: any) {
  allowLive(c)
  const row = await getConnection(c, b, true, true)
  if (!row.secret || row.config.generation !== b.generation) return
  try {
    await refresh(c, row)
  } catch (e: any) {
    if (!e.permanent) throw e
    await c.q("update connections set status='error',updated_at=now() where workspace_id=$1 and id=$2", [
      c.wid,
      row.id,
    ])
    await c.emit('channel.error', { connectionId: row.id })
  }
}

export const instagramAppIdHint =
  'This is the Meta app ID. Instagram login needs the Instagram app ID and Instagram app secret from Instagram → API setup with Instagram business login in the Meta app dashboard.'
const oauthProvider = z.enum(['instagram', 'messenger', 'tiktok'])
function managed(provider: string) {
  const prefix = provider === 'tiktok' ? 'TIKTOK' : provider === 'instagram' ? 'INSTAGRAM' : 'META'
  const appId = process.env[prefix + '_APP_ID'],
    appSecret = process.env[prefix + '_APP_SECRET']
  return appId && appSecret ? { appId, appSecret } : undefined
}
async function begin(c: Ctx, b: any) {
  allowLive(c)
  if (!origin.startsWith('https://')) fail('A public HTTPS address is required for OAuth')
  const input = z
    .object({
      channel: oauthProvider,
      appId: clientKey.or(numeric).optional(),
      appSecret: credential.optional(),
      verifyToken: verifyToken.optional(),
    })
    .parse(b)
  const { channel, verifyToken: verify } = input
  if (channel === 'instagram' && instagram.unified()) {
    const state = randomBytes(32).toString('base64url')
    const [row] = await c.q(
      'insert into channel_oauth(user_id,channel,state_hash,payload) values($1,$2,$3,$4) returning id,expires_at',
      [c.uid, channel, hash(state), seal(JSON.stringify({ login: instagram.loginParams() }))]
    )
    await c.job('channels.expire', { oauthId: row.id }, 'channels.expire/' + row.id, new Date(row.expires_at))
    return { url: instagram.loginURL(state) }
  }
  const pair =
    input.appId && input.appSecret ? input : !input.appId && !input.appSecret ? managed(channel) : null
  if (!pair) fail('Provide an application ID and secret')
  if (channel !== 'tiktok' && !verify) fail('A verification token is required')
  const appId = (channel === 'tiktok' ? clientKey : numeric).parse(pair.appId),
    appSecret = credential.parse(pair.appSecret)
  // Instagram Business Login accepts only the Instagram app ID. The Meta app ID
  // of the same app makes instagram.com answer "Invalid platform app".
  if (
    channel === 'instagram' &&
    [process.env.META_APP_ID, process.env.INSTAGRAM_META_APP_ID].some((v) => v?.trim() === appId)
  )
    fail(instagramAppIdHint)
  const state = randomBytes(32).toString('base64url')
  const [row] = await c.q(
    'insert into channel_oauth(user_id,channel,state_hash,payload) values($1,$2,$3,$4) returning id,expires_at',
    [c.uid, channel, hash(state), seal(JSON.stringify({ appId, appSecret, verifyToken: verify }))]
  )
  await c.job('channels.expire', { oauthId: row.id }, 'channels.expire/' + row.id, new Date(row.expires_at))
  if (channel === 'tiktok') return { url: tikTokLogin(appId, redirectUri, state) }
  const insta = channel === 'instagram'
  const query = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    response_type: 'code',
    scope: insta
      ? 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments'
      : 'pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement,pages_read_user_content',
    ...(insta ? { enable_fb_login: '0', force_authentication: '1' } : {}),
  })
  return {
    url:
      (insta
        ? 'https://www.instagram.com/oauth/authorize?'
        : 'https://www.facebook.com/v23.0/dialog/oauth?') + query,
  }
}

async function exchange(provider: string, appId: string, appSecret: string, code: string) {
  if (provider === 'tiktok') {
    const grant = await tikTokGrant(appId, appSecret, { code, redirect: redirectUri })
    return [{ ...grant, name: await tikTokName(grant.account, grant) }]
  }
  const params = { client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code }
  if (provider === 'instagram') {
    const boundary = randomBytes(32).toString('hex')
    const body =
      Object.entries({ ...params, grant_type: 'authorization_code' })
        .map(
          ([k, v]) =>
            '--' + boundary + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + v + '\r\n'
        )
        .join('') +
      '--' +
      boundary +
      '--\r\n'
    const short = await callProvider({
      url: 'https://api.instagram.com/oauth/access_token',
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary },
      body,
    })
    const token = await callProvider({
      url:
        'https://graph.instagram.com/access_token?' +
        new URLSearchParams({
          grant_type: 'ig_exchange_token',
          client_secret: appSecret,
          access_token: credential.parse(short.access_token),
        }),
    })
    const profile = await callProvider({
      url: ig + '/me?fields=id,user_id,username',
      headers: bearer(credential.parse(token.access_token)),
    })
    return [
      {
        account: numeric.parse(String(profile.user_id || profile.id)),
        name: name.parse(profile.username),
        token: token.access_token,
        expiresAt: new Date(Date.now() + z.number().positive().parse(token.expires_in) * 1000).toISOString(),
      },
    ]
  }
  const short = await callProvider({ url: fb + '/oauth/access_token?' + new URLSearchParams(params) })
  const long = await callProvider({
    url:
      fb +
      '/oauth/access_token?' +
      new URLSearchParams({
        grant_type: 'fb_exchange_token',
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: credential.parse(short.access_token),
      }),
  })
  const pages = await callProvider({
    url: fb + '/me/accounts?fields=id,name,access_token&limit=100',
    headers: bearer(credential.parse(long.access_token)),
  })
  return z
    .array(z.object({ id: numeric, name, access_token: credential }))
    .parse(pages.data)
    .map((p) => ({ account: p.id, name: p.name, token: p.access_token }))
}
export async function callback(c: Ctx, query: any) {
  allowLive(c)
  const { state, code } = z
    .object({
      state: z.string().regex(/^[\w-]{43}$/),
      code: z
        .string()
        .max(4096)
        .regex(/^[\x21-\x7E]+$/)
        .optional(),
    })
    .parse(query)
  const [row] = await c.q(
    'select * from channel_oauth where workspace_id=$1 and user_id=$2 and state_hash=$3 and not consumed and expires_at>now() for update',
    [c.wid, c.uid, hash(state)]
  )
  if (!row) fail('Authorization request has expired or is invalid', 403)
  const { appId, appSecret, verifyToken, login } = JSON.parse(unseal(row.payload))
  let payload: any
  if (!code) payload = { error: 'Authorization was cancelled' }
  else {
    try {
      if (row.channel === 'instagram' && login) {
        payload = await instagram.exchangeUnified(code, login)
        if (!payload.accounts.length)
          payload = {
            error: 'No Instagram professional accounts were shared. Reconnect and select an account.',
          }
      } else {
        const accounts = await exchange(row.channel, appId, appSecret, code)
        payload = accounts.length
          ? { accounts, appSecret, verifyToken }
          : { error: 'No eligible accounts were granted' }
      }
    } catch (e) {
      payload = {
        error:
          e instanceof instagram.MetaError
            ? e.message
            : 'Could not exchange the authorization code. Check the app settings and permissions.',
      }
    }
  }
  await c.q('update channel_oauth set payload=$3,consumed=true where workspace_id=$1 and id=$2', [
    c.wid,
    row.id,
    seal(JSON.stringify(payload)),
  ])
}
async function choose(c: Ctx, b: any) {
  allowLive(c)
  const { requestId, account } = z.object({ requestId: z.uuid(), account: openId.optional() }).parse(b)
  const [row] = await c.q(
    'delete from channel_oauth where workspace_id=$1 and user_id=$2 and id=$3 and consumed and expires_at>now() returning *',
    [c.wid, c.uid, requestId]
  )
  if (!row) fail('Authorization expired. Start again.', 410)
  if (!account) return { ok: true }
  const payload = JSON.parse(unseal(row.payload))
  const selection = payload.accounts?.find((v: any) => v.account === account)
  if (!selection) fail('Choose an account returned by the provider')
  if (row.channel === 'instagram' && payload.unified)
    return instagram.connectUnified(c, selection, payload.unified)
  return register(
    c,
    row.channel,
    account,
    selection.name,
    {
      token: selection.token,
      appSecret: payload.appSecret,
      verifyToken: payload.verifyToken,
      refreshToken: selection.refreshToken,
      clientKey: selection.clientKey,
    },
    { oauth: true, expiresAt: selection.expiresAt, grantedScopes: selection.grantedScopes }
  )
}

async function subscribe(c: Ctx, b: any) {
  allowLive(c)
  const row = await getConnection(c, b, true, true)
  if (row.channel === 'instagram' && row.config.unified) {
    if (!row.secret) return { ok: false, error: 'Reconnect Instagram to register the account.' }
    try {
      const subscribedFields = await instagram.subscribeAccount(row.account, instagram.tokenOf(row), true)
      await c.q('update connections set config=config||$2::jsonb where id=$1', [row.id, { subscribedFields }])
    } catch (error) {
      if (!(error instanceof instagram.MetaError)) throw error
      if (error.outcome === 'reconnect') await instagram.revoke(c, row)
      return { ok: false, error: error.message }
    }
    return markSubscribed(c, row.id)
  }
  const k = credentials(row)
  if (row.channel === 'viber') {
    await callProvider(
      jsonPost(
        viber + '/set_webhook',
        {
          url: hook(c, row.channel, row.id),
          event_types: ['delivered', 'seen', 'failed', 'unsubscribed'],
          send_name: true,
          send_photo: false,
        },
        viberHeaders(k)
      )
    )
  } else if (row.channel === 'telegram') {
    const result = await callProvider(
      jsonPost(telegram + k.token + '/setWebhook', {
        url: hook(c, row.channel, row.id),
        secret_token: k.webhookSecret,
        allowed_updates: ['message', 'callback_query'],
      })
    )
    if (!result.ok) fail('The bot webhook could not be registered')
  } else if (metaProviders.includes(row.channel)) {
    const fields =
      row.channel === 'instagram'
        ? 'comments,messages,messaging_postbacks,messaging_seen'
        : row.channel === 'messenger'
          ? 'feed,messages,messaging_postbacks,messaging_referrals,message_deliveries,message_reads'
          : ''
    const response = await callProvider(
      jsonPost(
        graph(row.channel) + '/' + (k.waba || row.account) + '/subscribed_apps',
        fields ? { subscribed_fields: fields } : {},
        bearer(k.token)
      )
    )
    if (!response.success) fail('The provider did not confirm webhook registration')
  } else fail('Configure this webhook in the provider dashboard')
  return markSubscribed(c, row.id)
}
async function markSubscribed(c: Ctx, connectionId: string) {
  await c.q(
    'update connections set config=config||$3::jsonb,updated_at=now() where workspace_id=$1 and id=$2',
    [c.wid, connectionId, { subscribedAt: new Date().toISOString() }]
  )
  await c.emit('channel.subscribed', { connectionId })
  return { ok: true }
}

async function icebreakers(c: Ctx, b: any) {
  allowLive(c)
  const row = await getConnection(c, b, true)
  if (!['instagram', 'messenger'].includes(row.channel))
    fail('Conversation starters are available for Instagram and Messenger')
  const { questions } = z.object({ questions: z.array(z.string().trim().min(1).max(80)).max(4) }).parse(b)
  const items = questions.map((question) => ({ question, payload: question }))
  const endpoint = graph(row.channel) + '/' + row.account + '/messenger_profile'
  const payload = {
    ...(row.channel === 'instagram' ? { platform: 'instagram' } : {}),
    ...(questions.length
      ? {
          ice_breakers: row.channel === 'instagram' ? [{ locale: 'default', call_to_actions: items }] : items,
        }
      : { fields: ['ice_breakers'] }),
  }
  const method = questions.length ? 'POST' : 'DELETE'
  let response
  if (row.channel === 'instagram' && row.config.unified) {
    if (questions.length && (!instagram.approved() || instagram.testAudience()))
      fail('Disable test mode and enable Instagram sending before publishing questions.')
    if (questions.length && !row.config.subscribedFields?.includes('messaging_postbacks'))
      fail('Register the extended webhook fields before publishing questions.')
    try {
      response = await instagram.graphCall(
        instagram.tokenOf(row),
        instagram.instagramAccount.parse(row.account) + '/messenger_profile',
        payload,
        method
      )
    } catch (e) {
      fail(
        e instanceof instagram.MetaError
          ? e.message
          : 'Unable to confirm changes. Check the Instagram profile.',
        502
      )
    }
  } else {
    response = await callProvider({
      ...jsonPost(endpoint, payload, bearer(credentials(row).token)),
      method,
    })
  }
  if (response.result !== 'success' && !response.success)
    fail('The provider did not confirm conversation starters')
  await c.q(
    'update connections set config=config||$3::jsonb,updated_at=now() where workspace_id=$1 and id=$2',
    [c.wid, row.id, { questions }]
  )
  await c.emit('channel.starters', { connectionId: row.id })
  return { ok: true }
}

export async function saveTemplate(c: Ctx, connectionId: string, t: ReturnType<typeof templateRow>) {
  await c.q(
    `insert into whatsapp_templates(connection_id,provider_id,name,language,status,category,body,usable,components,variables)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict(workspace_id,connection_id,name,language)
    do update set provider_id=excluded.provider_id,status=excluded.status,category=excluded.category,body=excluded.body,usable=excluded.usable,components=excluded.components,variables=excluded.variables,updated_at=now()`,
    [
      connectionId,
      t.provider_id,
      t.name,
      t.language,
      t.status,
      t.category,
      t.body,
      t.usable,
      JSON.stringify(t.components || []),
      t.variables || 0,
    ]
  )
}
async function sync(c: Ctx, b: any) {
  allowLive(c)
  const row = await getConnection(c, b, true)
  if (row.channel !== 'whatsapp') fail('Select a WhatsApp number')
  const k = credentials(row)
  let next = ''
  let count = 0
  const found: string[] = []
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({
      fields: 'id,name,category,status,language,components',
      limit: '100',
      ...(next ? { after: next } : {}),
    })
    const response = await callProvider({
      url: fb + '/' + k.waba + '/message_templates?' + params,
      headers: bearer(k.token),
    })
    if (!Array.isArray(response.data)) fail('Unexpected WhatsApp template list')
    for (const item of response.data) {
      const t = templateRow(item)
      await saveTemplate(c, row.id, t)
      found.push(t.provider_id)
      count++
    }
    next = response.paging?.next && response.paging?.cursors?.after
    if (!next) break
  }
  if (!next)
    await c.q(
      "update whatsapp_templates set status='REMOVED',usable=false,updated_at=now() where workspace_id=$1 and connection_id=$2 and not(provider_id=any($3::text[]))",
      [c.wid, row.id, found]
    )
  await c.emit('channel.templates', { connectionId: row.id, count })
  return { count, partial: !!next }
}
async function submit(c: Ctx, b: any) {
  allowLive(c)
  const { name, language, body, category, examples } = z
    .object({
      name: z.string().regex(/^[a-z0-9_]{1,512}$/),
      language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
      category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']),
      body: z.string().trim().min(1).max(1024),
      examples: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    })
    .parse(b)
  const vars = extractTemplateVariables(body)
  if (!vars.valid)
    fail('Template variables must be sequential placeholders like {{1}}, {{2}} without stray braces.')
  if (vars.count > 0 && (!examples || examples.length !== vars.count))
    fail(`Provide ${vars.count} example value(s) matching the template placeholders.`)
  const row = await getConnection(c, b, true)
  if (row.channel !== 'whatsapp') fail('Select a WhatsApp number')
  const k = credentials(row)
  const bodyComponent: Record<string, any> = { type: 'BODY', text: body }
  if (vars.count > 0 && examples) bodyComponent.example = { body_text: [examples] }
  const components = [bodyComponent]
  const response = await callProvider(
    jsonPost(
      fb + '/' + k.waba + '/message_templates',
      { name, language, category, components },
      bearer(k.token)
    )
  )
  const parsed = templateRow({
    id: numeric.parse(String(response.id)),
    name,
    language,
    category: response.category || category,
    status: response.status || 'PENDING',
    components,
  })
  await saveTemplate(c, row.id, parsed)
  await c.emit('channel.templates', { connectionId: row.id })
  return { status: parsed.status, variables: parsed.variables, parameterized: parsed.parameterized }
}

export const actions: Record<string, Action> = {
  'channels/registry': {
    role: 'viewer',
    read: true,
    run: async (c) => ({
      version: REGISTRY_VERSION,
      providers: providerRegistry,
      // Per-account evidence is distinct from the catalogue and from consent.
      // Expose only recognized scopes, never raw config or credentials.
      secondaryAccounts: (
        await c.q(
          `select id,channel,status,config,secret<>'' as has_secret,
                  case when channel='tiktok' then account end as account,
                  case when channel='tiktok' then secret end as secret
             from connections where workspace_id=$1 and channel=any($2::text[]) order by created_at`,
          [c.wid, ['messenger', 'whatsapp', 'tiktok', 'telegram', 'line', 'viber', 'email', 'sms']]
        )
      ).map((row) => {
        const state = resolveChannelState(row)
        const active = !c.demo && state === 'connected' && row.has_secret
        const spec = providerRegistry[row.channel as Provider]
        const scopes = row.config.grantedScopes
        const business = active && row.channel === 'tiktok' && canMessageTikTok(row)
        const mms = row.channel === 'sms' && row.config.mms === true
        return {
          id: row.id,
          channel: row.channel,
          state,
          checkedAt: row.config.checkedAt ?? null,
          subscribedAt: row.config.subscribedAt ?? null,
          grantedScopes: Array.isArray(scopes) ? spec.requiredScopes.filter((scope) => scopes.includes(scope)) : null,
          // Local dispatch formats only. Final policy, address, approval and
          // conversation checks happen separately at dispatch time.
          outboundFormats: !active ? [] : row.channel === 'tiktok'
            ? business ? ['business_dm'] : []
            : spec.supportedMessageTypes.filter((item) =>
                item.enabled && (row.channel !== 'sms' || item.id !== 'media' || mms)
              ).map((item) => item.id),
        }
      }),
      // The catalogue describes adapter capabilities. Account snapshots contain
      // only the stored evidence, never secrets, raw config or requested scopes.
      instagramAccounts: (
        await c.q(
          `select id,name,status,config from connections
           where workspace_id=$1 and channel='instagram' order by created_at`,
          [c.wid]
        )
      ).map((row) => {
        const state = resolveChannelState({ ...row, expires_at: row.config.expiresAt })
        const grantedScopes = Array.isArray(row.config.grantedScopes)
          ? row.config.grantedScopes.filter(
              (s: unknown) => typeof s === 'string' && /^(instagram_[a-z_]+|business_management)$/.test(s)
            )
          : null
        const subscriptions = Array.isArray(row.config.subscribedFields)
          ? row.config.subscribedFields.filter((s: unknown) => typeof s === 'string' && /^[a-z_]+$/.test(s))
          : []
        const active = !c.demo && state === 'connected'
        const confirmed = (scope: string) => !!grantedScopes?.includes(scope)
        const messages = active && confirmed('instagram_basic') && confirmed('instagram_manage_messages')
        const comments = messages && confirmed('instagram_manage_comments')
        return {
          id: row.id,
          name: row.name,
          state,
          grantedScopes,
          subscriptions,
          checkedAt: row.config.checkedAt ?? null,
          canReceiveLiveComments: !!(
            comments &&
            row.config.unified &&
            instagram.liveEntitled() &&
            subscriptions.includes('live_comments')
          ),
          messagingGrantsConfirmed: messages,
          commentGrantsConfirmed: comments,
        }
      }),
      entitlements: {
        instagramLiveComments: process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED === 'true',
        instagramFollowerTrigger: false,
        whatsappEmbeddedSignup: embeddedSignupEnabled(c),
        tiktokBusinessMessaging:
          !c.demo &&
          process.env.TIKTOK_MESSAGING_APPROVED === 'true' &&
          (
            await c.q(
              "select channel,account,status,secret,config from connections where workspace_id=$1 and channel='tiktok' and status='connected'",
              [c.wid]
            )
          ).some(canMessageTikTok),
      },
    }),
  },
  ...whatsAppActions(),
  'channels/list': {
    role: 'viewer',
    read: true,
    run: async (c) => {
      const rows = await c.q(
        `select k.id,k.name,k.account,k.channel,k.status,k.updated_at,k.config,k.config->'unified' as unified,k.config->>'checkedAt' as checked_at,
    k.config->>'expiresAt' as expires_at,k.config->>'subscribedAt' as subscribed_at,k.config->'questions' as questions,
    k.config->'configuredOnly' as configured_only,k.config->'registrationUncertain' as registration_uncertain,
    k.config->>'verifiedName' as verified_name,k.config->'grantedScopes' as granted_scopes,
    (select max(created_at) from channel_events where workspace_id=$1 and connection_id=k.id) as last_hook_at,
    (select count(*)::int from channel_events where workspace_id=$1 and connection_id=k.id and processed_at is null) as pending
    from connections k where k.workspace_id=$1 order by k.created_at`,
        [c.wid]
      )
      return rows.map(({ config, ...rest }) => ({
        ...rest,
        lifecycle: resolveChannelState({ ...rest, config }),
      }))
    },
  },
  'channels/setup': {
    role: 'admin',
    read: true,
    run: async (c) => {
      const requests = await c.q(
        'select id,channel,payload from channel_oauth where workspace_id=$1 and user_id=$2 and consumed and expires_at>now() order by created_at desc',
        [c.wid, c.uid]
      )
      return {
        redirectUri,
        unified: instagram.unified(),
        whatsappEmbeddedSignup: embeddedSignupEnabled(c),
        instagramRequirements: instagram.missingSettings(),
        instagramReady: !!instagram.settings() && origin.startsWith('https://'),
        sendsEnabled: instagram.approved(),
        baseHook: origin + '/api/v1/channels/hooks/' + c.wid + '/',
        managed: {
          instagram: !!managed('instagram'),
          messenger: !!managed('messenger'),
          tiktok: !!managed('tiktok'),
        },
        pending: requests.map((r) => {
          const data = JSON.parse(unseal(r.payload))
          return {
            id: r.id,
            channel: r.channel,
            error: data.error,
            accounts: data.accounts?.map((a: any) => ({ account: a.account, name: a.name })),
          }
        }),
      }
    },
  },
  'channels/connect': {
    role: 'admin',
    run: async (c, b) => {
      const { channel, account, name, ...k } = directInput.parse(b)
      return register(c, channel, account, name, k)
    },
  },
  'channels/check': {
    role: 'admin',
    run: async (c, b) => {
      allowLive(c)
      const row = await getConnection(c, b, true)
      if (row.channel === 'tiktok' && !row.config.oauth)
        fail('Send a signed test event in TikTok Developer Portal to check this webhook')
      let verifiedName, error, grantedScopes, mms
      try {
        if (row.channel === 'instagram' && row.config.unified) {
          await instagram.checkAssignment(row)
          const profile = await instagram.graphCall(
            instagram.tokenOf(row),
            row.account + '?fields=id,username'
          )
          if (
            !instagram.instagramAccount.safeParse(profile.id).success ||
            typeof profile.username !== 'string' ||
            !profile.username.trim()
          )
            throw new instagram.MetaError('failed', 'Meta did not confirm this profile. Check access again.')
          if (profile.id !== row.account)
            throw new instagram.MetaError('reconnect', 'The Instagram account changed. Reconnect Instagram.')
          verifiedName = '@' + profile.username
          grantedScopes = (await instagram.permissions(instagram.tokenOf(row))) ?? null
          if (grantedScopes && instagram.missingGrant({ config: { grantedScopes } }, true)) {
            await instagram.revoke(c, row)
            return {
              ok: false,
              error: 'Instagram permissions changed. Reconnect to restore comments and messages.',
            }
          }
        } else {
          const sender = await checkedSender(row.channel, row.account, credentials(row))
          verifiedName = sender.verifiedName
          mms = sender.mms
        }
      } catch (e: any) {
        if (e instanceof instagram.MetaError) {
          if (e.outcome === 'reconnect') await instagram.revoke(c, row)
          else await c.q("update connections set config=config-'grantedScopes'-'checkedAt' where id=$1", [row.id])
          return { ok: false, error: e.message }
        }
        if (!e.permanent) throw e
        error = e.message
      }
      await c.q(
        'update connections set config=config||$3::jsonb,status=$4,updated_at=now() where workspace_id=$1 and id=$2',
        [
          c.wid,
          row.id,
          { verifiedName, grantedScopes, mms, checkedAt: new Date().toISOString() },
          error ? 'error' : 'connected',
        ]
      )
      await c.emit('channel.checked', { connectionId: row.id })
      return { ok: !error, error }
    },
  },
  'channels/feed': {
    role: 'admin',
    read: true,
    run: async (c, b) => {
      allowLive(c)
      const row = await getConnection(c, b)
      if (!['youtube', 'bluesky'].includes(row.channel) || row.status !== 'connected')
        fail('Choose a public feed.')
      return readPublicFeed(row.channel, row.account, credentials(row), b.cursor)
    },
  },
  'channels/videos': {
    role: 'admin',
    read: true,
    run: async (c, b) => {
      allowLive(c)
      const row = await getConnection(c, b)
      if (row.channel !== 'tiktok' || !row.config.oauth || resolveChannelState(row) !== 'connected')
        fail('Connect a TikTok account through Login Kit first.')
      return tikTokVideos(credentials(row), z.int().positive().optional().parse(b.cursor))
    },
  },
  'channels/disconnect': {
    role: 'admin',
    run: async (c, b) => {
      allowLive(c)
      const row = await getConnection(c, b, true, true)
      if (row.channel === 'instagram' && row.config.unified) {
        await c.q('delete from instagram_routes where connection_id=$1', [row.id])
        await c.q(
          'update instagram_rules set enabled_at=null,revision=gen_random_uuid() where connection_id=$1',
          [row.id]
        )
      }
      let revocationFailed = false
      if (row.channel === 'tiktok' && row.config.oauth)
        await revokeTikTok(credentials(row)).catch(() => {
          revocationFailed = true
        })
      await c.q(
        "update connections set secret='', status='disconnected',config='{}',updated_at=now() where workspace_id=$1 and id=$2",
        [c.wid, row.id]
      )
      await c.q(
        "update channel_events set payload='',processed_at=now() where workspace_id=$1 and connection_id=$2 and processed_at is null",
        [c.wid, row.id]
      )
      await c.emit('channel.disconnected', { connectionId: row.id, revocationFailed })
      return { ok: true, revocationFailed }
    },
  },
  'channels/subscribe': { role: 'admin', run: subscribe },
  'channels/starters': { role: 'admin', run: icebreakers },
  'channels/oauth': { role: 'admin', run: begin },
  'channels/select': { role: 'admin', run: choose },
  'channels/refresh': {
    role: 'admin',
    run: async (c, b) => {
      allowLive(c)
      return refresh(c, await getConnection(c, b, true))
    },
  },
  'channels/templates': {
    role: 'agent',
    read: true,
    run: async (c, b) => {
      const { connectionId } = z.object({ connectionId: z.uuid().optional() }).parse(b)
      return c.q(
        `select t.* from whatsapp_templates t join connections k on k.workspace_id=t.workspace_id and k.id=t.connection_id
    where t.workspace_id=$1 and ($2::uuid is null or t.connection_id=$2) and k.status='connected' order by t.name,t.language`,
        [c.wid, connectionId]
      )
    },
  },
  'channels/sync': { role: 'admin', run: sync },
  'channels/submit': { role: 'admin', run: submit },
}
