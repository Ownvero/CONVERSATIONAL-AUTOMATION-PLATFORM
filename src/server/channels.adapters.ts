import { extractTemplateVariables } from '../shared/whatsapp'
export { extractTemplateVariables }
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Provider } from '../shared/channels'
import { safeFetch, secureURL } from './safe'

export type Keys = {
  did?: string
  senderName?: string
  token?: string
  clientKey?: string
  refreshToken?: string
  appSecret?: string
  verifyToken?: string
  webhookSecret?: string
  sid?: string
  waba?: string
  businessMessaging?: boolean
  businessId?: string
}
export type Endpoint = {
  url: string
  method?: 'GET' | 'POST' | 'DELETE'
  headers?: Record<string, string>
  body?: string
}
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const permanent = (message: string) => Object.assign(new Error(message), { permanent: true })
export const retry = (message: string) => Object.assign(new Error(message), { retry: true })
export const fb = 'https://graph.facebook.com/v23.0'
export const ig = 'https://graph.instagram.com/v23.0'
export const resend = 'https://api.resend.com'
export const twilio = 'https://api.twilio.com/2010-04-01/Accounts'
export const line = 'https://api.line.me/v2/bot'
export const viber = 'https://chatapi.viber.com/pa'
export const viberHeaders = (k: Keys) => ({ 'X-Viber-Auth-Token': k.token! })
// Preserve exact provider identifiers when a webhook uses unquoted 64-bit integers.
export function preserveToken(key: string, value: any, context?: { source?: string }) {
  if (typeof value !== 'number') return value
  if (key === 'message_token') return context?.source
  if (!Number.isSafeInteger(value) && /(?:^|_)id$/.test(key) && /^\d+$/.test(context?.source || ''))
    return context?.source
  return value
}
export const telegram = 'https://api.telegram.org/bot'
export const graph = (channel: string) => (channel === 'instagram' ? ig : fb)
export const bearer = (token?: string) => ({ Authorization: 'Bearer ' + token })
export const basic = (k: Keys) => ({
  Authorization: 'Basic ' + Buffer.from(k.sid + ':' + k.token).toString('base64'),
})
export const jsonPost = (url: string, body: any, headers: Record<string, string> = {}): Endpoint => ({
  url,
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
export const formPost = (
  url: string,
  params: Record<string, string>,
  headers: Record<string, string> = {}
): Endpoint => ({
  url,
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(params).toString(),
})

// Never propagate provider response bodies, credentials, URLs, or fetch exceptions to logs.
export async function callProvider(
  request: Endpoint,
  sending = false,
  transport: typeof safeFetch = safeFetch
) {
  let response
  try {
    response = await transport(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      limit: 3 * 1024 * 1024,
    })
  } catch {
    throw sending
      ? new Error('Delivery outcome unknown after a network error')
      : retry('Provider temporarily unreachable')
  }
  const { status, body } = response
  if (status === 429) throw retry('Provider rate limit reached')
  if (sending && request.method === 'POST' && status === 409) {
    if (request.url === line + '/message/push' && request.headers?.['X-Line-Retry-Key']) {
      // LINE returns the original sentMessages on an accepted push retry.
      // Missing confirmation is ambiguous. Never resend under a different key.
      let receipt
      try {
        receipt = JSON.parse(body, preserveToken)
      } catch {}
      if (
        z.uuid().safeParse(request.headers['X-Line-Retry-Key']).success &&
        z.uuid().safeParse(response.headers['x-line-accepted-request-id']).success &&
        Array.isArray(receipt?.sentMessages) &&
        receipt.sentMessages.length === 1 &&
        typeof receipt.sentMessages[0]?.id === 'string' &&
        /^\d+$/.test(receipt.sentMessages[0].id)
      ) return receipt
      throw new Error('LINE retry outcome unknown. Check the original push request.')
    }
    if (request.url === resend + '/emails' && request.headers?.['Idempotency-Key']) {
      // Concurrent or conflicting requests may already have sent mail. A
      // subsequent render can change signed URLs, so never re-render and retry.
      throw new Error('Email idempotency conflict. Check the original message in Resend.')
    }
  }
  if (status === 401 || status === 403)
    throw permanent('Provider access denied. Check the credentials and granted permissions.')
  if (status >= 400 && status < 500 && status !== 408)
    throw permanent(
      'Provider rejected the request (HTTP ' +
        status +
        '). Check the account, destination and message format.'
    )
  if (status < 200 || status >= 300)
    throw sending
      ? new Error('Provider outcome unknown (HTTP ' + status + ')')
      : retry('Provider unavailable (HTTP ' + status + ')')
  if (!body && request.url === 'https://open.tiktokapis.com/v2/oauth/revoke/') return {}
  let result
  try {
    result = JSON.parse(body, preserveToken)
  } catch {
    throw sending ? new Error('Unrecognized delivery response') : retry('Invalid provider response')
  }
  if (request.url.startsWith(viber + '/') && result?.status !== 0) {
    if (!Number.isInteger(result?.status))
      throw sending ? new Error('Unrecognized Viber delivery response') : retry('Invalid Viber response')
    if (result.status === 12) throw retry('Viber rate limit reached')
    throw permanent('Viber declined the request')
  }
  if (
    result?.ok === false ||
    (result?.error &&
      !(request.url.startsWith('https://open.tiktokapis.com/v2/') && result.error.code === 'ok'))
  )
    throw permanent('Provider declined the request')
  if (request.url.startsWith(telegram) && result?.ok !== true)
    throw sending ? new Error('Unrecognized Telegram delivery response') : retry('Invalid Telegram response')
  if (request.url.startsWith('https://business-api.tiktok.com/open_api/')) {
    if (!Number.isInteger(result?.code)) throw new Error('Unrecognized TikTok Business response')
    if (result.code !== 0) throw permanent('TikTok Business declined the request')
  }
  return result
}

const url = z
  .url({ protocol: /^https$/ })
  .max(4096)
  .refine((s) => {
    if (/[<>\s]/.test(s)) return false
    try {
      secureURL(s)
      return true
    } catch {
      return false
    }
  })
const title = z.string().trim().min(1).max(20)
const choices = z
  .array(title)
  .min(1)
  .max(13)
  .refine((a) => new Set(a).size === a.length)
const carousel = z
  .array(
    z
      .object({
        title: z.string().min(1).max(80),
        subtitle: z.string().max(80).optional(),
        image: url.optional(),
        url: url.optional(),
      })
      .refine((a) => a.image || a.subtitle)
  )
  .min(1)
  .max(10)
const mediaSchema = z.object({
  type: z.enum(['image', 'video', 'audio', 'file']),
  url,
  name: z.string().trim().min(1).max(200).optional(),
})
const template = z.object({
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
  params: z.array(z.string().max(1024)).max(20).optional(),
})
const textLimits = {
  instagram: 1000,
  messenger: 2000,
  whatsapp: 4096,
  telegram: 4096,
  email: 100000,
  sms: 1600,
  youtube: 0,
  bluesky: 0,
  tiktok: 2000,
  line: 5000,
  viber: 7000,
}

export function buildTikTokBusinessMessage(
  account: string,
  k: Keys,
  conversationOrRecipient: string,
  text: string,
  referralCode?: string
) {
  if (!k.token) throw permanent('TikTok Business Messaging access token is missing.')
  if (!text.trim() || text.length > 2000)
    throw permanent('TikTok Business Messaging text must be 1 to 2,000 characters.')
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(conversationOrRecipient))
    throw permanent('Invalid TikTok Business Messaging recipient or conversation identifier.')
  return jsonPost(
    'https://business-api.tiktok.com/open_api/v1.3' + '/business/message/send/',
    {
      business_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).parse(account),
      recipient_type: 'CONVERSATION',
      recipient: conversationOrRecipient,
      message_type: 'TEXT',
      text: { body: text },
      ...(referralCode ? { referral_context: { ref: referralCode.slice(0, 250) } } : {}),
    },
    { 'Access-Token': k.token }
  )
}

export function buildRequest(
  channel: Provider,
  account: string,
  keys: Keys,
  address: string,
  message: any,
  callback: string
): Endpoint {
  const { body: text = '', meta = {} } = message
  const media =
    message.media && Object.keys(message.media).length ? mediaSchema.parse(message.media) : undefined
  const buttons = meta.buttons?.length ? choices.parse(meta.buttons) : undefined
  const replies = meta.quickReplies?.length ? choices.parse(meta.quickReplies) : undefined
  const cards = meta.carousel?.length ? carousel.parse(meta.carousel) : undefined
  const waTemplate = meta.template ? template.parse(meta.template) : undefined
  const labels = buttons || replies
  if (channel === 'youtube' || channel === 'bluesky') throw permanent('This public feed is read-only')
  if (channel === 'tiktok') {
    if (!keys.businessMessaging || !meta.tiktokMessagingEligible)
      throw permanent('TikTok business messaging is unavailable')
    if (keys.businessId !== account || media || labels || cards || waTemplate || typeof text !== 'string')
      throw permanent('TikTok Business Messaging supports text replies to the verified account only')
    return buildTikTokBusinessMessage(account, keys, address, text, meta.source)
  }
  if (
    typeof text !== 'string' ||
    (!text.trim() && !media && !cards && !waTemplate) ||
    text.length > textLimits[channel]
  )
    throw permanent('Invalid message length for this channel')
  if ([media, buttons, replies, cards, waTemplate].filter(Boolean).length > 1)
    throw permanent('Use one message format at a time')
  if (
    (waTemplate && channel !== 'whatsapp') ||
    (cards && (!['messenger', 'instagram'].includes(channel) || text)) ||
    (labels && ['email', 'sms'].includes(channel)) ||
    (buttons && buttons.length > 3)
  )
    throw permanent('Unsupported message format for this channel')
  if (
    meta.commentId &&
    (!['instagram', 'messenger'].includes(channel) ||
      cards ||
      labels ||
      media ||
      !(channel === 'messenger' ? /^\d{1,40}(?:_\d{1,40})?$/ : /^\d+$/).test(meta.commentId))
  )
    throw permanent('A private comment reply must contain only text')
  if (channel === 'line') {
    if (media || buttons || !/^U[0-9a-f]{32}$/i.test(address))
      throw permanent('Use text or quick replies for a LINE user')
    return jsonPost(
      line + '/message/push',
      {
        to: address,
        messages: [
          {
            type: 'text',
            text,
            quickReply: replies
              ? {
                  items: replies.map((label) => ({
                    type: 'action',
                    action: { type: 'message', label, text: label },
                  })),
                }
              : undefined,
          },
        ],
      },
      { ...bearer(keys.token), 'X-Line-Retry-Key': z.uuid().parse(message.id) }
    )
  }
  if (channel === 'viber') {
    if (media || labels || !/^[\w+\/=-]{3,128}$/.test(address) || !keys.senderName)
      throw permanent('Use text for a Viber subscriber')
    const result = jsonPost(
      viber + '/send_message',
      { receiver: address, type: 'text', text, sender: { name: keys.senderName } },
      viberHeaders(keys)
    )
    if (Buffer.byteLength(result.body!) > 30000) throw permanent('Shorten the Viber message')
    return result
  }
  if (channel === 'email') {
    z.email().parse(address)
    const headers: Record<string, string> = {}
    if (meta.unsubscribeUrl) {
      headers['List-Unsubscribe'] = '<' + url.parse(meta.unsubscribeUrl) + '>'
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
    }
    const subject = z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]+$/)
      .parse(meta.subject || 'A message from ' + account)
    return jsonPost(
      resend + '/emails',
      {
        from: account,
        to: [address],
        subject,
        text: text || 'See attached file.',
        headers,
        attachments: media
          ? [{ path: media.url, filename: (media.name || 'attachment').replace(/[^a-zA-Z0-9_.-]/g, '_') }]
          : undefined,
      },
      { ...bearer(keys.token), 'Idempotency-Key': 'ownvero-' + message.id }
    )
  }
  if (channel === 'sms') {
    if (!/^\+[1-9]\d{6,14}$/.test(address)) throw permanent('Use an E.164 number')
    return formPost(
      twilio + '/' + keys.sid + '/Messages.json',
      {
        From: account,
        To: address,
        StatusCallback: callback,
        ...(text ? { Body: text } : {}),
        ...(media ? { MediaUrl: media.url } : {}),
      },
      basic(keys)
    )
  }
  if (channel === 'telegram') {
    if (!/^[1-9]\d{0,18}$/.test(address)) throw permanent('Only private Telegram chats are supported')
    const field = media
      ? ({ image: 'photo', video: 'video', audio: 'audio', file: 'document' } as const)[media.type]
      : 'message'
    if (media && text.length > 1024) throw permanent('Telegram captions are limited to 1024 characters')
    if (buttons?.some((b) => Buffer.byteLength(b) > 64))
      throw permanent('Telegram button payloads are limited to 64 bytes')
    const reply_markup = buttons
      ? { inline_keyboard: buttons.map((b) => [{ text: b, callback_data: b }]) }
      : replies
        ? { keyboard: replies.map((b) => [{ text: b }]), resize_keyboard: true, one_time_keyboard: true }
        : undefined
    return jsonPost(telegram + keys.token + '/send' + field[0].toUpperCase() + field.slice(1), {
      chat_id: address,
      ...(media ? { [field]: media.url, caption: text || undefined } : { text }),
      reply_markup,
    })
  }
  const endpoint = graph(channel) + '/' + account + '/messages'
  if (channel === 'whatsapp') {
    if (!/^\+?[1-9]\d{6,14}$/.test(address)) throw permanent('Use an international WhatsApp number')
    const type = waTemplate
      ? 'template'
      : labels
        ? 'interactive'
        : media
          ? media.type === 'file'
            ? 'document'
            : media.type
          : 'text'
    if (
      (labels && (labels.length > 3 || text.length > 1024)) ||
      (media && (text.length > 1024 || (type === 'audio' && text)))
    )
      throw permanent('Unsupported WhatsApp caption or button count')
    const payload = waTemplate
      ? {
          name: waTemplate.name,
          language: { code: waTemplate.language },
          ...(waTemplate.params?.length
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: waTemplate.params.map((text) => ({ type: 'text', text })),
                  },
                ],
              }
            : {}),
        }
      : labels
        ? {
            type: 'button',
            body: { text },
            action: { buttons: labels.map((title) => ({ type: 'reply', reply: { id: title, title } })) },
          }
        : media
          ? {
              link: media.url,
              caption: text || undefined,
              filename: type === 'document' ? media.name : undefined,
            }
          : { body: text }
    return jsonPost(
      endpoint,
      { messaging_product: 'whatsapp', to: address.replace(/^\+/, ''), type, [type]: payload },
      bearer(keys.token)
    )
  }
  if (!/^\d+$/.test(address)) throw permanent('Expected a scoped Meta recipient ID')
  if (media && (text || (channel === 'instagram' && media.type === 'file')))
    throw permanent('Use a separate text message and supported media type')
  if (buttons && text.length > 640) throw permanent('Button prompts are limited to 640 characters')
  const recipient = meta.commentId ? { comment_id: meta.commentId } : { id: address }
  let content: any = { text }
  if (media) content = { attachment: { type: media.type, payload: { url: media.url } } }
  if (buttons)
    content = {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text,
          buttons: buttons.map((title) => ({ type: 'postback', title, payload: title })),
        },
      },
    }
  if (replies)
    content.quick_replies = replies.map((title) => ({ content_type: 'text', title, payload: title }))
  if (cards)
    content = {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          elements: cards.map((c) => ({
            title: c.title,
            subtitle: c.subtitle,
            image_url: c.image,
            default_action: c.url ? { type: 'web_url', url: c.url } : undefined,
          })),
        },
      },
    }
  return jsonPost(
    endpoint,
    {
      recipient,
      message: content,
      ...(channel === 'messenger' && !meta.commentId ? { messaging_type: 'RESPONSE' } : {}),
    },
    bearer(keys.token)
  )
}

export function deliveryId(channel: Provider, result: any) {
  const value =
    channel === 'line'
      ? result?.sentMessages?.[0]?.id
      : channel === 'viber'
        ? result?.message_token
        : channel === 'telegram'
          ? result?.result?.message_id
          : channel === 'whatsapp'
            ? result?.messages?.[0]?.id
            : channel === 'email'
              ? result?.id
              : channel === 'sms'
                ? result?.sid
                : channel === 'tiktok'
                  ? result?.data?.message_id
                  : result?.message_id
  if (
    typeof value === 'number'
      ? !Number.isSafeInteger(value) || value <= 0
      : typeof value !== 'string' || !value || value.length > 1024 || /[\s\x00-\x1f]/.test(value)
  )
    throw new Error('Provider did not return a delivery identifier')
  return String(value)
}

export function templateRow(item: any) {
  const components = Array.isArray(item?.components) ? item.components : []
  const text = components.find((c: any) => c?.type === 'BODY')?.text
  const body = typeof text === 'string' ? text : ''
  const vars = extractTemplateVariables(body)
  const supported =
    !!body.trim() && components.length === 1 && vars.valid && ['MARKETING', 'UTILITY'].includes(item.category)
  const usable = supported && vars.count === 0
  const parameterized = supported && vars.count > 0
  return {
    name: item.name,
    language: item.language,
    provider_id: String(item.id),
    category: item.category,
    status: item.status,
    body,
    usable,
    parameterized,
    variables: vars.valid ? vars.count : 0,
    components,
  }
}
