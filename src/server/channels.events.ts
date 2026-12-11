import { createHmac, timingSafeEqual } from 'node:crypto'
import { Webhook } from 'svix'
import { z } from 'zod'
import { type Keys, digest } from './channels.adapters'
import type { Provider } from '../shared/channels'

export function equal(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  const first = Buffer.from(a),
    second = Buffer.from(b)
  return first.length === second.length && timingSafeEqual(first, second)
}

// The Twilio webhook must use exactly the configured public URL. No forwarded
// host or scheme is read from the request. Reject ambiguous duplicate fields.
export function verifySignature(
  channel: Provider,
  keys: Keys,
  raw: Buffer,
  headers: Record<string, any>,
  endpoint: string,
  body: any,
  now = Date.now()
) {
  try {
    if (channel === 'telegram') return equal(headers['x-telegram-bot-api-secret-token'], keys.webhookSecret)
    if (channel === 'email') {
      if (!keys.webhookSecret) return false
      new Webhook(keys.webhookSecret).verify(raw, {
        'svix-id': headers['svix-id'],
        'svix-timestamp': headers['svix-timestamp'],
        'svix-signature': headers['svix-signature'],
      })
      return true
    }
    if (channel === 'sms') {
      if (!keys.token || !Object.values(body).every((v) => typeof v === 'string')) return false
      const params = Object.keys(body)
        .sort()
        .map((key) => key + body[key])
        .join('')
      return equal(
        headers['x-twilio-signature'],
        createHmac('sha1', keys.token)
          .update(endpoint + params)
          .digest('base64')
      )
    }
    if (!keys.appSecret) return false
    if (channel === 'tiktok') {
      const parts = String(headers['tiktok-signature'] || '')
        .split(',')
        .map((s) => s.trim())
      const ts = parts.find((v) => v.startsWith('t='))?.slice(2)
      if (!ts || !/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false
      const signature = createHmac('sha256', keys.appSecret)
        .update(ts + '.')
        .update(raw)
        .digest('hex')
      return parts.some((item) => equal(item, 's=' + signature))
    }
    return equal(
      headers['x-hub-signature-256'],
      'sha256=' + createHmac('sha256', keys.appSecret).update(raw).digest('hex')
    )
  } catch {
    return false
  }
}

export type Incoming = {
  kind: 'in'
  eventId: string
  address: string
  text: string
  type?: string
  name?: string
  media?: any
  meta?: any
  at?: string
}
type Receipt = {
  kind: 'receipt'
  eventId: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  providerId?: string
  watermark?: string
  address?: string
  suppress?: boolean
}
type Status = {
  kind: 'template'
  eventId: string
  name: string
  language: string
  providerId: string
  status: string
}
type Developer = { kind: 'app'; eventId: string; revoked: boolean }
export type NormalEvent = Incoming | Receipt | Status | Developer

function time(raw: any) {
  const n = Number(raw)
  const ms = Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(raw)
  return ms > 0 && ms < Date.now() + 300000 ? new Date(Math.min(ms, Date.now())).toISOString() : undefined
}
const list = (v: any): any[] => (Array.isArray(v) ? v : [])
function mediaType(s: string) {
  const type = String(s).split('/')[0]
  return ['image', 'video', 'audio'].includes(type) ? type : 'file'
}
function readMedia(value: any, providerId?: string) {
  if (!value) return undefined
  const url = value.payload?.url || value.url
  if (!providerId && (!url || !/^https:\/\//.test(url))) return undefined
  return {
    type: mediaType(value.mime_type || value.type),
    name: value.filename || value.file_name || 'attachment',
    ...(providerId ? { providerId } : { url }),
  }
}
export function emailAddress(value: unknown) {
  const s = typeof value === 'string' ? value.trim() : ''
  const result = z.email().safeParse((s.match(/<([^<>]+)>$/)?.[1] || s).toLowerCase())
  return result.success ? result.data : ''
}
function receipt(providerId: string, raw: string): Receipt[] {
  const map: Record<string, Receipt['status']> = {
    sent: 'sent',
    delivered: 'delivered',
    read: 'read',
    failed: 'failed',
    undelivered: 'failed',
    bounced: 'failed',
    complained: 'failed',
    suppressed: 'failed',
  }
  if (!providerId || !Object.hasOwn(map, raw)) return []
  return [
    {
      kind: 'receipt',
      providerId,
      status: map[raw],
      eventId: providerId + '/' + raw,
      suppress: ['bounced', 'complained', 'suppressed'].includes(raw),
    },
  ]
}
export function normalize(channel: Provider, account: string, keys: Keys, b: any): NormalEvent[] {
  const events: NormalEvent[] = []
  if (!b || typeof b !== 'object') return events
  if (channel === 'tiktok') {
    if (b.client_key === account && typeof b.event === 'string')
      events.push({
        kind: 'app',
        eventId: digest(JSON.stringify(b)),
        revoked: b.event === 'authorization.removed',
      })
    return events
  }
  if (channel === 'sms') {
    if (b.AccountSid !== keys.sid || !b.MessageSid) return events
    if (b.From === account) return receipt(b.MessageSid, b.MessageStatus || b.SmsStatus)
    if (b.To === account && /^\+[1-9]\d{6,14}$/.test(b.From)) {
      const media = readMedia({ type: b.MediaContentType0 }, b.MediaUrl0)
      events.push({
        kind: 'in',
        eventId: b.MessageSid,
        address: b.From,
        text: b.Body || '',
        media,
        meta: { action: b.OptOutType },
      })
    }
    return events
  }
  if (channel === 'email') {
    const data = b.data
    if (!data?.email_id) return events
    if (b.type === 'email.received') {
      if (!list(data.to).some((v) => emailAddress(v) === account)) return events
      const address = emailAddress(data.from)
      if (address && address !== account)
        events.push({
          kind: 'in',
          eventId: data.email_id,
          address,
          text: '',
          at: time(b.created_at),
          meta: { subject: String(data.subject || '').slice(0, 500) },
        })
      return events
    }
    if (emailAddress(data.from) !== account) return events
    return receipt(data.email_id, String(b.type).replace(/^email\./, ''))
  }
  if (channel === 'telegram') {
    const cb = b.callback_query,
      m = cb?.message || b.message
    if (!m || b.update_id == null || m.chat?.type !== 'private' || (!cb && m.from?.is_bot)) return events
    const sender = cb?.from || m.from
    if (sender?.is_bot || !sender?.id || sender.id !== m.chat.id) return events
    const part = cb ? undefined : list(m.photo).at(-1) || m.video || m.audio || m.voice || m.document
    const media = part
      ? readMedia(
          { ...part, type: m.photo ? 'image' : m.video ? 'video' : m.audio || m.voice ? 'audio' : 'file' },
          part.file_id
        )
      : undefined
    const text = cb?.data || m.text || m.caption || ''
    if (text || media)
      events.push({
        kind: 'in',
        eventId: String(b.update_id),
        address: String(sender.id),
        name: [sender.first_name, sender.last_name].filter(Boolean).join(' '),
        text,
        media,
        at: cb ? undefined : time(m.date),
        meta: cb
          ? { callbackId: cb.id, action: 'button', payload: cb.data }
          : text.startsWith('/start ')
            ? { source: text.slice(7) }
            : {},
      })
    return events
  }
  if (channel === 'whatsapp') {
    if (b.object !== 'whatsapp_business_account') return events
    for (const entry of list(b.entry)) {
      if (String(entry.id) !== keys.waba) continue
      for (const change of list(entry.changes)) {
        const v = change.value
        if (!v) continue
        if (change.field === 'message_template_status_update' && v.event && v.message_template_id) {
          events.push({
            kind: 'template',
            eventId: [v.message_template_id, v.event, entry.time].join('/'),
            name: v.message_template_name,
            language: v.message_template_language,
            providerId: String(v.message_template_id),
            status: v.event,
          })
        }
        if (String(v.metadata?.phone_number_id) !== account) continue
        for (const r of list(v.statuses)) events.push(...receipt(r.id, r.status))
        for (const m of list(v.messages)) {
          const at = time(m.timestamp)
          if (!at || !m.id || !/^\d+$/.test(m.from) || m.type === 'reaction' || m.type === 'system') continue
          const profile = list(v.contacts).find((contact) => contact.wa_id === m.from)
          const choice = m.interactive?.button_reply || m.interactive?.list_reply || m.button
          const part = ['image', 'video', 'audio', 'document', 'sticker'].includes(m.type)
            ? m[m.type]
            : undefined
          const media = readMedia(part, part?.id)
          const text =
            m.text?.body ||
            choice?.title ||
            choice?.text ||
            part?.caption ||
            (!media ? '[' + m.type + ']' : '')
          events.push({
            kind: 'in',
            eventId: m.id,
            address: '+' + m.from,
            name: profile?.profile?.name,
            text,
            media,
            at,
            meta: {
              source: m.referral?.source_id,
              payload: choice?.id || choice?.payload,
              replyTo: m.context?.id,
            },
          })
        }
      }
    }
    return events
  }
  if (b.object !== (channel === 'instagram' ? 'instagram' : 'page')) return events
  for (const entry of list(b.entry)) {
    if (String(entry.id) !== account) continue
    if (channel === 'instagram')
      for (const change of list(entry.changes)) {
        const v = change.value
        if (
          change.field !== 'comments' ||
          !v?.id ||
          !v.from?.id ||
          String(v.from.id) === account ||
          String(v.media?.media_product_type).toUpperCase() === 'LIVE'
        )
          continue
        const at = time(v.timestamp || entry.time)
        if (!at) continue // Never infer an open private reply window from a missing timestamp.
        events.push({
          kind: 'in',
          type: 'comment',
          eventId: 'comment/' + v.id,
          address: String(v.from.id),
          name: v.from.username,
          text: v.text || '',
          at,
          meta: {
            commentId: String(v.id),
            commentAt: at,
            mediaId: v.media?.id,
            source: v.media?.id,
            mediaType: v.media?.media_product_type,
          },
        })
      }
    for (const m of list(entry.messaging)) {
      const address = String(m.sender?.id || '')
      if (
        !address ||
        address === account ||
        m.message?.is_echo ||
        m.message?.is_deleted ||
        String(m.recipient?.id) !== account
      )
        continue
      if (m.delivery || m.read) {
        for (const mid of list(m.delivery?.mids)) events.push(...receipt(mid, 'delivered'))
        if (m.read?.mid) events.push(...receipt(m.read.mid, 'read'))
        const watermark = time(m.read?.watermark || m.delivery?.watermark)
        if (watermark)
          events.push({
            kind: 'receipt',
            eventId: address + '/' + watermark + '/' + (m.read ? 'read' : 'delivered'),
            watermark,
            address,
            status: m.read ? 'read' : 'delivered',
          })
        continue
      }
      if (!m.message && !m.postback && !m.referral) continue
      const at = time(m.timestamp || entry.time)
      if (!at) continue
      const msg = m.message || {},
        attachment = list(msg.attachments)[0]
      const story = msg.reply_to?.story
      const payload = msg.quick_reply?.payload || m.postback?.payload
      const referral = m.referral || m.postback?.referral
      const type = story
        ? 'story'
        : attachment?.type === 'story_mention'
          ? 'mention'
          : m.referral
            ? 'referral'
            : 'message'
      const text = msg.text || m.postback?.title || payload || referral?.ref || ''
      const media = readMedia(attachment)
      if (!text && !media && !story && type === 'message') continue
      events.push({
        kind: 'in',
        eventId: msg.mid || m.postback?.mid || digest(JSON.stringify(m)),
        address,
        type,
        text,
        media,
        at,
        meta: {
          source: story?.id || referral?.ref,
          storyId: story?.id,
          action: m.postback ? 'postback' : msg.quick_reply ? 'quick_reply' : undefined,
          payload,
          replyTo: msg.reply_to?.mid,
        },
      })
    }
  }
  return events
}
