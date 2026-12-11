export const providers = ['instagram', 'messenger', 'whatsapp', 'telegram', 'email', 'sms', 'tiktok'] as const
export type Provider = (typeof providers)[number]
export const metaProviders: readonly string[] = ['instagram', 'messenger', 'whatsapp']
export const channels: Record<
  Provider,
  {
    name: string
    product: string
    summary: string
    inbound: string
    outbound: string
    limits: string
    docs: string
  }
> = {
  instagram: {
    name: 'Instagram',
    product: 'Instagram Login',
    summary: 'Turn comments and story replies into direct conversations.',
    inbound: 'DMs, post and reel comments, story replies, story mentions, postbacks',
    outbound: 'Text, private reply, media, buttons, quick replies, carousel',
    limits:
      'Professional accounts only. One text reply per comment within 7 days. DMs require a reply within 24 hours. Live comments and new followers are unavailable.',
    docs: 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/',
  },
  messenger: {
    name: 'Messenger',
    product: 'Facebook Pages',
    summary: 'Answer Page messages and respond to conversation starters.',
    inbound: 'Messages, referrals, postbacks, delivery and read receipts',
    outbound: 'Text, media, buttons, quick replies, carousel',
    limits: 'Page permissions and an open 24-hour messaging window are required.',
    docs: 'https://developers.facebook.com/docs/messenger-platform/',
  },
  whatsapp: {
    name: 'WhatsApp',
    product: 'Cloud API',
    summary: 'Reply to customers and manage approved business templates.',
    inbound: 'Messages, media, interactive replies, delivery and read receipts',
    outbound: 'Text, media, 3 reply buttons, approved text templates',
    limits:
      'Outside the 24-hour service window use an approved template with consent. Variable and rich templates cannot be sent here.',
    docs: 'https://developers.facebook.com/docs/whatsapp/cloud-api/',
  },
  telegram: {
    name: 'Telegram',
    product: 'Bot API',
    summary: 'Run private bot conversations and interactive menus.',
    inbound: 'Private bot chats, media, inline button selections',
    outbound: 'Text, media, inline and reply keyboards',
    limits:
      'The user must start a private chat. Bot API provides no delivery receipts. Group chats are ignored.',
    docs: 'https://core.telegram.org/bots/api',
  },
  email: {
    name: 'Email',
    product: 'Resend',
    summary: 'Send from a verified domain and receive replies in the inbox.',
    inbound: 'Received mail, attachments, bounces, complaints, delivery receipts',
    outbound: 'Plain text, attachments, unsubscribe headers',
    limits: 'Requires a verified sending domain, inbound MX records, full API key and a signed webhook.',
    docs: 'https://resend.com/docs/dashboard/receiving/introduction',
  },
  sms: {
    name: 'SMS',
    product: 'Twilio',
    summary: 'Exchange text and multimedia messages from your own number.',
    inbound: 'SMS, MMS, delivery receipts',
    outbound: 'SMS and MMS',
    limits: 'Confirm regional registration and opt-in requirements. MMS depends on carrier and destination.',
    docs: 'https://www.twilio.com/docs/messaging',
  },
  tiktok: {
    name: 'TikTok',
    product: 'Developer webhooks',
    summary: 'Monitor signed app events. Business messaging is unavailable.',
    inbound: 'Signed developer event count and authorization removal only',
    outbound: 'Unavailable',
    limits:
      'The business messaging contract and partner access are unverified. Direct messages, campaigns and automations are disabled.',
    docs: 'https://developers.tiktok.com/doc/webhooks-verification',
  },
}
export const accountLabels: Record<Provider, string> = {
  instagram: 'Instagram professional account ID',
  messenger: 'Facebook Page ID',
  whatsapp: 'Phone number ID',
  telegram: 'Bot ID',
  email: 'Sending and receiving address',
  sms: 'Twilio number in E.164 format',
  tiktok: 'Client key',
}
export const tokenLabels: Partial<Record<Provider, string>> = {
  instagram: 'Instagram user access token',
  messenger: 'Page access token',
  whatsapp: 'System user access token',
  telegram: 'Bot token',
  email: 'Resend API key',
  sms: 'Twilio auth token',
}
