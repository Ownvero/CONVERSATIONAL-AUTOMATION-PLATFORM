import { z } from 'zod'
import { channels, priorities, weekdays, type TeamHours } from '../shared/inbox'

export const teamName = z
  .string()
  .trim()
  .max(64)
  .regex(/^[^\x00-\x1f]*$/)
export const priority = z.enum(priorities)
const hour = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
export const schedule = z.object({
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value })
        return true
      } catch {
        return false
      }
    }, 'Choose a valid time zone'),
  days: z.array(z.int().min(0).max(6)).max(7),
  start: hour,
  end: hour,
  rules: z
    .array(z.object({ channel: z.enum(['*', ...channels]), team: teamName, assign: z.boolean(), priority }))
    .max(20),
  slaMinutes: z
    .object({
      urgent: z.number().int().min(1).max(10080).optional(),
      high: z.number().int().min(1).max(10080).optional(),
      normal: z.number().int().min(1).max(10080).optional(),
      low: z.number().int().min(1).max(10080).optional(),
    })
    .optional(),
})

export function extractMentionTokens(body: string): string[] {
  const found = new Set<string>()
  for (const m of body.matchAll(/(?:^|[\s(])@([a-zA-Z0-9._+-]{2,80}(?:@[a-zA-Z0-9.-]+)?)/g)) {
    found.add(m[1].toLowerCase())
  }
  return [...found]
}
// Equal opening and closing times represent a full day. Night shifts belong to the opening day.
export function isOpen(config: TeamHours, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    weekday: 'short',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now)
  const part = (key: string) => parts.find((p) => p.type === key)!.value
  const day = weekdays.indexOf(part('weekday'))
  const time = part('hour') + ':' + part('minute')
  const { days, start, end } = config
  if (start === end) return days.includes(day)
  if (start < end) return days.includes(day) && time >= start && time < end
  return time >= start ? days.includes(day) : time < end && days.includes((day + 6) % 7)
}
export function stopped(text: string) {
  return /^\s*(?:stop(?:\s*all)?|unsubscribe|cancel|end|quit|opt[ -]?out|revoke)[\s.!]*$/i.test(
    text.normalize('NFKC')
  )
}
export function normalizeAddress(channel: string, value: string) {
  const raw = value.trim()
  if (channel === 'email') return raw.toLowerCase()
  if (channel === 'sms' || channel === 'whatsapp') {
    const digits = raw.replace(/^\+/, '').replace(/[\s()-]/g, '')
    if (!/^[1-9]\d{3,14}$/.test(digits)) throw new Error('Invalid inbound phone number')
    return channel === 'sms' ? '+' + digits : digits
  }
  return raw
}
export function messageTime(type: string, at?: string, now = new Date()) {
  if (!['message', 'story', 'mention'].includes(type)) return null
  const date = at ? new Date(at) : now
  return Number.isNaN(date.getTime()) || date.getTime() > now.getTime() + 60000
    ? null
    : new Date(Math.min(date.getTime(), now.getTime()))
}
export function allowedSite(raw: string) {
  try {
    const url = new URL(raw)
    return (
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) &&
      !url.username &&
      !url.password &&
      (/^[a-z0-9.-]+$/i.test(url.hostname) || url.hostname === '[::1]') &&
      (raw === url.origin || raw === url.origin + '/')
    )
  } catch {
    return false
  }
}
export const brand = z.object({
  title: z.string().trim().min(1).max(60),
  welcome: z.string().trim().min(1).max(320),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  sites: z
    .array(
      z
        .string()
        .trim()
        .max(240)
        .refine(allowedSite, 'Use an exact HTTPS origin without a path')
        .transform((s) => new URL(s).origin)
    )
    .min(1)
    .max(20),
  side: z.enum(['left', 'right']),
})
export const upload = z.object({
  name: z
    .string()
    .trim()
    .max(100)
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9 _().-]*$/,
      'Use letters, numbers, periods, dashes and spaces for file names'
    ),
  base64: z.string().min(4).max(2796204),
})
const signatures = [
  ['png', 'image/png', 'image', '89504e470d0a1a0a'],
  ['jpg', 'image/jpeg', 'image', 'ffd8ff'],
  ['jpeg', 'image/jpeg', 'image', 'ffd8ff'],
  ['webp', 'image/webp', 'image', '52494646'],
  ['pdf', 'application/pdf', 'file', '255044462d'],
  ['mp4', 'video/mp4', 'video', '0000'],
  ['mp3', 'audio/mpeg', 'audio', ''],
  ['txt', 'text/plain', 'file', ''],
]
export function validateUpload(value: z.infer<typeof upload>) {
  const { name, base64 } = upload.parse(value)
  const data = Buffer.from(base64, 'base64')
  const ext = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : ''
  const format = signatures.find(([key]) => key === ext)
  if (!format || data.length === 0 || data.length > 2097152 || data.toString('base64') !== base64) return null
  const [, mime, type, hex] = format
  if (!data.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'))) return null
  if (ext === 'webp' && data.toString('ascii', 8, 12) !== 'WEBP') return null
  if (ext === 'mp4' && data.toString('ascii', 4, 8) !== 'ftyp') return null
  if (
    ext === 'mp3' &&
    data.toString('ascii', 0, 3) !== 'ID3' &&
    !(data[0] === 255 && (data[1] & 224) === 224)
  )
    return null
  if (ext === 'txt' && (data.includes(0) || !Buffer.from(data.toString('utf8')).equals(data))) return null
  return { name, base64, mime, type, bytes: data.length }
}
