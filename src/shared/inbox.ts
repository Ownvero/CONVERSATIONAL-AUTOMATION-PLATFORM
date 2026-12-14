export type SlaTargets = {
  urgent?: number
  high?: number
  normal?: number
  low?: number
}
export type TeamHours = {
  timezone: string
  days: number[]
  start: string
  end: string
  rules: { channel: string; team: string; assign: boolean; priority: string }[]
  slaMinutes?: SlaTargets
}
export type Branding = {
  title: string
  welcome: string
  color: string
  sites: string[]
  side: 'right' | 'left'
}
export const channels = [
  'instagram',
  'messenger',
  'whatsapp',
  'telegram',
  'tiktok',
  'line',
  'viber',
  'email',
  'sms',
  'webchat',
]
export const channelNames = [
  'Instagram',
  'Messenger',
  'WhatsApp',
  'Telegram',
  'TikTok',
  'LINE',
  'Viber',
  'Email',
  'SMS',
  'Website chat',
]
export const priorities = ['low', 'normal', 'high', 'urgent']
export const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const defaultSlaMinutes: Required<SlaTargets> = {
  urgent: 15,
  high: 60,
  normal: 240,
  low: 1440,
}
export const defaultHours: TeamHours = {
  timezone: 'UTC',
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '17:00',
  rules: [],
  slaMinutes: defaultSlaMinutes,
}
export function checkAttachment(channel: string, type: string, caption: string): string {
  if (['line', 'viber', 'tiktok'].includes(channel)) return 'Use a text link for attachments on this channel.'
  if (channel === 'instagram' && type === 'file') return 'Instagram supports images, audio and video only.'
  if (caption) {
    if (channel === 'messenger' || channel === 'instagram' || (channel === 'whatsapp' && type === 'audio'))
      return 'Send the attachment and the text in separate messages on this channel.'
    if ((channel === 'telegram' || channel === 'whatsapp') && caption.length > 1024)
      return 'Shorten the caption to 1,024 characters or fewer.'
  }
  return ''
}
export const textLimits: Record<string, number> = {
  line: 5000,
  viber: 7000,
  instagram: 1000,
  messenger: 2000,
  tiktok: 2000,
  whatsapp: 4096,
  telegram: 4096,
  email: 10000,
  sms: 1600,
  webchat: 10000,
}
