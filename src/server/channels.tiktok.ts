import { z } from 'zod'
import { bearer, callProvider, formPost, jsonPost, permanent, type Keys } from './channels.adapters'

const api = 'https://open.tiktokapis.com/v2'
export const clientKey = z.string().regex(/^[A-Za-z0-9_-]{4,100}$/)
export const openId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const secret = z
  .string()
  .min(8)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/)

export function tikTokLogin(key: string, redirect: string, state: string) {
  return (
    'https://www.tiktok.com/v2/auth/authorize/?' +
    new URLSearchParams({
      client_key: clientKey.parse(key),
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'user.info.basic,video.list',
      state,
    })
  )
}

export async function tikTokGrant(
  key: string,
  appSecret: string,
  grant: { code: string; redirect: string } | { refresh: string; account: string },
  request = callProvider
) {
  const body = await request(
    formPost(api + '/oauth/token/', {
      client_key: key,
      client_secret: appSecret,
      ...('code' in grant
        ? { grant_type: 'authorization_code', code: grant.code, redirect_uri: grant.redirect }
        : { grant_type: 'refresh_token', refresh_token: grant.refresh }),
    })
  )
  const data = z
    .object({
      open_id: openId,
      access_token: secret,
      refresh_token: secret,
      expires_in: z.int().positive().max(31536000),
      scope: z.string(),
    })
    .safeParse(body)
  if (!data.success || ('account' in grant && data.data.open_id !== grant.account))
    throw permanent('TikTok returned an invalid grant. Reconnect the account.')
  const { open_id, access_token, refresh_token, expires_in, scope } = data.data
  const scopes = scope.split(',').map((s) => s.trim())
  if (!scopes.includes('user.info.basic') || !scopes.includes('video.list'))
    throw permanent('TikTok profile and video list access are required.')
  return {
    account: open_id,
    grantedScopes: scopes.filter((scope) => scope === 'user.info.basic' || scope === 'video.list'),
    token: access_token,
    refreshToken: refresh_token,
    clientKey: key,
    expiresAt: new Date(Date.now() + expires_in * 1000).toISOString(),
  }
}

export async function tikTokName(account: string, k: Keys, request = callProvider) {
  const profile = await request({
    url: api + '/user/info/?fields=open_id,display_name',
    headers: bearer(k.token),
  })
  if (profile?.data?.user?.open_id !== account)
    throw permanent('TikTok profile does not match the connected account.')
  return z.string().trim().min(1).max(100).parse(profile.data.user.display_name)
}

const count = z.int().nonnegative().nullable().default(null)
const video = z.object({
  id: z.string().regex(/^\d{1,32}$/),
  title: z.string().max(500).optional(),
  create_time: z.int().positive(),
  view_count: count,
  like_count: count,
  comment_count: count,
  share_count: count,
  share_url: z.url({ protocol: /^https$/, hostname: /(^|\.)tiktok\.com$/i }).max(4096),
})
export async function tikTokVideos(k: Keys, cursor: number | undefined, request = callProvider) {
  const result = await request(
    jsonPost(
      api +
        '/video/list/?fields=id,title,create_time,share_url,view_count,like_count,comment_count,share_count',
      { max_count: 20, cursor },
      bearer(k.token)
    )
  )
  const data = z
    .object({
      videos: z.array(video).max(20),
      has_more: z.boolean(),
      cursor: z.int().nonnegative().optional(),
    })
    .safeParse(result?.data)
  if (!data.success) throw permanent('TikTok returned invalid video data. Check app permissions.')
  return { videos: data.data.videos, next: data.data.has_more ? data.data.cursor : undefined }
}

import { checkTikTokMessagingEligibility, resolveChannelState } from '../shared/channel-registry'

export function tikTokMessagingEligibility(config: Record<string, any> = {}) {
  return checkTikTokMessagingEligibility({
    appApproved: process.env.TIKTOK_MESSAGING_APPROVED === 'true',
    businessAccount: config.businessAccount === true,
    messagingGrant: config.messagingGrant === true,
    region: typeof config.region === 'string' ? config.region : '',
  })
}

// Login Kit tokens grant profile and video access only. The business grant
// must be provisioned separately and bound to this account in sealed keys.
export function businessMessagingAllowed(row: any, keys: Keys): boolean {
  return !!(
    row?.channel === 'tiktok' &&
    resolveChannelState(row) === 'connected' &&
    row.config?.generation &&
    !row.config?.oauth &&
    !row.config?.revoked &&
    !row.config?.configuredOnly &&
    keys.businessMessaging === true &&
    keys.businessId &&
    keys.businessId === row.account &&
    keys.appSecret &&
    keys.token &&
    !keys.clientKey &&
    !keys.refreshToken &&
    Date.parse(row.config?.expiresAt) > Date.now() &&
    tikTokMessagingEligibility(row.config).eligible
  )
}

export { buildTikTokBusinessMessage } from './channels.adapters'

export async function revokeTikTok(k: Keys, request = callProvider) {
  if (k.token && k.clientKey && k.appSecret)
    await request(
      formPost(api + '/oauth/revoke/', {
        client_key: k.clientKey,
        client_secret: k.appSecret,
        token: k.token,
      })
    )
}
