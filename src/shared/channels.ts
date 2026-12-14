export const providers = [
  'instagram',
  'messenger',
  'whatsapp',
  'telegram',
  'email',
  'sms',
  'tiktok',
  'line',
  'viber',
  'youtube',
  'bluesky',
] as const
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
      'Professional accounts only. One text reply per comment within 7 days. DMs require a reply within 24 hours. Live comments and new followers are disabled by default. Live replies require explicit access and an active broadcast.',
    docs: 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/',
  },
  messenger: {
    name: 'Facebook Messenger',
    product: 'Facebook Pages',
    summary: 'Turn Page comments into private replies and answer Messenger chats.',
    inbound: 'Page comments, messages, referrals, postbacks, delivery and read receipts',
    outbound: 'Text, private reply, media, buttons, quick replies, carousel',
    limits:
      'Page permissions required. One private text reply within 7 days of a comment. Wait for a reply before continuing in the 24-hour window.',
    docs: 'https://developers.facebook.com/docs/messenger-platform/',
  },
  whatsapp: {
    name: 'WhatsApp',
    product: 'Cloud API',
    summary: 'Reply to customers and manage approved business templates.',
    inbound: 'Messages, media, interactive replies, delivery and read receipts',
    outbound: 'Text, media, 3 reply buttons, approved text templates',
    limits:
      'Outside the 24-hour service window use an approved template with consent. Only utility and marketing text templates with optional numbered body variables are supported.',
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
    limits: 'Confirm regional registration and opt-in requirements. Check the number to confirm MMS capability. Carrier and destination limits still apply.',
    docs: 'https://www.twilio.com/docs/messaging',
  },
  youtube: {
    name: 'YouTube',
    product: 'Data API v3',
    summary: 'Review video comments and open a thread on YouTube.',
    inbound: 'Public top-level video comments on demand',
    outbound: 'Open the original public thread to reply on YouTube',
    limits:
      'Read-only. Use a channel ID and a restricted YouTube Data API key. No DMs, community posts or automatic public replies.',
    docs: 'https://developers.google.com/youtube/v3/docs/commentThreads/list',
  },
  bluesky: {
    name: 'Bluesky',
    product: 'Public AppView',
    summary: 'Review recent public posts, likes and replies in one place.',
    inbound: 'Public author posts and engagement on demand',
    outbound: 'Open the original post to reply on Bluesky',
    limits:
      'Read-only. Enter a public handle without @. Reposts, labelled content, DMs and automatic replies are excluded.',
    docs: 'https://docs.bsky.app/docs/api/app-bsky-feed-get-author-feed',
  },
  line: {
    name: 'LINE',
    product: 'Messaging API',
    summary: 'Answer one-to-one chats and offer quick replies.',
    inbound: 'Private messages, files, postbacks and unfollow events',
    outbound: 'Text and quick replies',
    limits:
      'LINE Official Account required. Replies are limited here to 24 hours after a user message. No group chats or broadcasts.',
    docs: 'https://developers.line.biz/en/reference/messaging-api/',
  },
  viber: {
    name: 'Viber',
    product: 'Bot API',
    summary: 'Help subscribers and track delivery and read receipts.',
    inbound: 'Bot messages, media links, unsubscribe, delivery and seen events',
    outbound: 'Text',
    limits:
      'Active Viber bot required. Replies are limited here to 24 hours after a user message. No broadcasts or welcome messages.',
    docs: 'https://developers.viber.com/docs/api/rest-bot-api/',
  },
  tiktok: {
    name: 'TikTok',
    product: 'Display API',
    summary: 'Review videos and engagement, then track leads from your bio.',
    inbound: 'Authorized profile, public videos, engagement and signed app events',
    outbound: 'Tracked links. Text replies require a separate Business Messaging grant.',
    limits:
      'Login Kit grants no DM access. The partner messaging contract is not live verified. Campaigns and automatic comment replies are disabled.',
    docs: 'https://developers.tiktok.com/doc/login-kit-web/',
  },
}
export const accountLabels: Record<Provider, string> = {
  instagram: 'Instagram professional account ID',
  messenger: 'Facebook Page ID',
  whatsapp: 'Phone number ID',
  telegram: 'Bot ID',
  email: 'Sending and receiving address',
  sms: 'Twilio number in E.164 format',
  youtube: 'YouTube channel ID (starts with UC)',
  bluesky: 'Bluesky handle',
  line: 'Bot user ID (U followed by 32 hexadecimal characters)',
  viber: 'Bot ID (pa: followed by digits)',
  tiktok: 'Client key',
}
export const tokenLabels: Partial<Record<Provider, string>> = {
  instagram: 'Instagram user access token',
  messenger: 'Page access token',
  whatsapp: 'System user access token',
  youtube: 'YouTube Data API key',
  line: 'Channel access token',
  viber: 'Bot authentication token',
  telegram: 'Bot token',
  email: 'Resend API key',
  sms: 'Twilio auth token',
}

export {
  REGISTRY_VERSION,
  channelLifecycleStates,
  providerRegistry,
  resolveChannelState,
  checkTikTokMessagingEligibility,
  TIKTOK_MESSAGING_RESTRICTED_REGIONS,
  type ChannelLifecycleState,
  type VerificationLevel,
  type CapabilityItem,
  type ProviderCapabilitySpec,
} from './channel-registry'

