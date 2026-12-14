import type { Provider } from './channels'

export const REGISTRY_VERSION = '2026.12.v2'

export const channelLifecycleStates = [
  'disconnected',
  'configured',
  'awaiting_approval',
  'connected',
  'degraded',
  'revoked',
] as const
export type ChannelLifecycleState = (typeof channelLifecycleStates)[number]

export type VerificationLevel = 'IMPLEMENTED' | 'FIXTURE-VERIFIED' | 'LIVE-VERIFIED'

export type CapabilityItem = {
  id: string
  label: string
  enabled: boolean
  verification: VerificationLevel
  entitlementRequired?: string
  disabledReason?: string
}

export type ProviderCapabilitySpec = {
  provider: Provider | 'webchat'
  name: string
  product: string
  apiVersion: string
  docsUrl: string
  lastReviewed: string
  supportedTriggers: CapabilityItem[]
  supportedMessageTypes: CapabilityItem[]
  requiredScopes: string[]
  regions: {
    eligible: string
    restricted: string[]
    notes: string
  }
  grants: string[]
  restrictions: string[]
  rateLimits: {
    defaultSpacingMs: number
    notes: string
  }
  operations: {
    auth: string
    tokenRefresh: boolean
    revocation: boolean
    webhookVerification: string
    receipts: boolean
    media: boolean
    reconciliation: boolean
  }
}

export const providerRegistry: Record<Provider | 'webchat', ProviderCapabilitySpec> = {
  instagram: {
    provider: 'instagram',
    name: 'Instagram',
    product: 'Instagram API with Instagram Login & Meta Unified Login',
    apiVersion: 'Graph v23.0 / Unified Login v27.0',
    docsUrl: 'https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'comment', label: 'Post & reel comments', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'message', label: 'Direct messages & keywords', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'story', label: 'Story replies', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'mention', label: 'Story mentions', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'referral', label: 'Referral links & Click-to-IG Ads', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'starter', label: 'Conversation starters (Ice Breakers)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      {
        id: 'live_comment',
        label: 'Live broadcast comments',
        enabled: false,
        verification: 'FIXTURE-VERIFIED',
        entitlementRequired: 'INSTAGRAM_LIVE_COMMENTS_ENTITLED',
        disabledReason: 'Requires documented Meta Live comments entitlement and active broadcast window.',
      },
      {
        id: 'follower',
        label: 'New follower trigger',
        enabled: false,
        verification: 'IMPLEMENTED',
        entitlementRequired: 'Documented Meta partner event and subscription',
        disabledReason: 'No documented follower event adapter configured. Unsolicited DMs are prohibited.',
      },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Text (up to 1,000 bytes)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'private_reply', label: 'Comment private reply (1 per comment, 7 days)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'public_reply', label: 'Public comment reply & blocked-DM fallback', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'Image, audio and video attachments', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'buttons', label: 'Button template (up to 3 buttons)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'quick_replies', label: 'Quick replies (up to 13)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'carousel', label: 'Generic carousel (up to 10 cards)', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: [
      'instagram_business_basic',
      'instagram_business_manage_comments',
      'instagram_business_manage_messages',
    ],
    regions: {
      eligible: 'Global where Instagram Professional APIs are available',
      restricted: ['EEA/EU messaging feature limits apply to some rich templates'],
      notes: 'Requires a Professional (Business or Creator) Instagram account linked to approved Meta app.',
    },
    grants: [
      'Instagram Login uses the instagram_business permissions listed above.',
      'Unified Login needs instagram_basic, instagram_manage_comments and instagram_manage_messages.',
      'Manual Unified Login token renewal also requires a confirmed business_management grant.',
    ],
    restrictions: [
      'Exactly one text-only private reply per eligible comment within 7 days.',
      'Further DMs require a user reply within the rolling 24-hour customer service window.',
      'No policy bypass or unsolicited outbound messaging.',
    ],
    rateLimits: {
      defaultSpacingMs: 200,
      notes: 'Account-level backoff on throttling. Ambiguous writes require review.',
    },
    operations: {
      auth: 'Instagram OAuth 2.0 or Meta Business Unified Login',
      tokenRefresh: true,
      revocation: true,
      webhookVerification: 'X-Hub-Signature-256 HMAC-SHA256 over raw body + verify_token challenge',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
  messenger: {
    provider: 'messenger',
    name: 'Facebook Messenger',
    product: 'Messenger Platform & Facebook Pages API',
    apiVersion: 'Graph v23.0',
    docsUrl: 'https://developers.facebook.com/docs/messenger-platform/',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'comment', label: 'Page feed comments', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'message', label: 'Messenger messages & keywords', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'referral', label: 'm.me referral links & Click-to-Messenger Ads', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'postback', label: 'Button & persistent menu postbacks', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'starter', label: 'Conversation starters (Ice Breakers)', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Text (up to 2,000 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'private_reply', label: 'Comment private reply (1 per comment, 7 days)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'Image, video, audio, file attachments', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'buttons', label: 'Button template (up to 3 buttons)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'quick_replies', label: 'Quick replies (up to 13)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'carousel', label: 'Generic template carousel (up to 10 cards)', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: [
      'pages_show_list',
      'pages_messaging',
      'pages_manage_metadata',
      'pages_read_engagement',
      'pages_read_user_content',
    ],
    regions: {
      eligible: 'Global where Facebook Pages & Messenger Platform operate',
      restricted: ['EEA/EU restrictions apply to certain media/receipt fields'],
      notes: 'Facebook Pages only; personal profiles and Groups are excluded.',
    },
    grants: ['Meta App Review for pages_messaging, pages_manage_metadata, pages_read_user_content'],
    restrictions: [
      'One text-only private reply per Page comment within 7 days.',
      '24-hour standard messaging window after last user message.',
      'Broadcasts outside policy windows are blocked.',
    ],
    rateLimits: {
      defaultSpacingMs: 200,
      notes: 'Per-Page rate slot pacing with Meta 429 retry handling.',
    },
    operations: {
      auth: 'Facebook Login OAuth 2.0 with Page selection or Page Access Token',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'X-Hub-Signature-256 HMAC-SHA256 over raw body + verify_token challenge',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
  whatsapp: {
    provider: 'whatsapp',
    name: 'WhatsApp',
    product: 'WhatsApp Business Cloud API',
    apiVersion: 'Graph v23.0',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api/',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'message', label: 'Inbound messages, keywords & media', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'interactive', label: 'Interactive button & list replies', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'referral', label: 'Click-to-WhatsApp Ad referrals', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'template_status', label: 'Template approval & status webhooks', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Free-form text within 24h service window (up to 4,096 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'Image, video, audio, document attachments', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'interactive', label: 'Interactive reply buttons (up to 3)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'template_static', label: 'Approved static templates (UTILITY, MARKETING)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'template_parameterized', label: 'Approved parameterized body templates ({{1}}..{{n}})', enabled: true, verification: 'FIXTURE-VERIFIED' },
      {
        id: 'embedded_signup',
        label: 'Embedded Signup onboarding',
        enabled: false,
        verification: 'IMPLEMENTED',
        entitlementRequired: 'WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID',
        disabledReason: 'Requires Meta Tech Provider / Embedded Signup configuration ID.',
      },
    ],
    requiredScopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
    regions: {
      eligible: 'Countries supported by WhatsApp Cloud API',
      restricted: ['Sanctioned jurisdictions and restricted WhatsApp commerce categories'],
      notes: 'Template messaging requires Meta business verification, payment method and recorded user opt-in.',
    },
    grants: ['System User token with whatsapp_business_messaging and whatsapp_business_management'],
    restrictions: [
      'Free-form replies only within 24 hours of last customer message.',
      'Outbound outside 24h window or campaigns require live-verified APPROVED template and recorded opt-in.',
    ],
    rateLimits: {
      defaultSpacingMs: 100,
      notes: 'Per-number pacing and HTTP 429 retry. Provider throughput tiers can be lower.',
    },
    operations: {
      auth: 'Meta System User Token (and optional Embedded Signup where configured)',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'X-Hub-Signature-256 HMAC-SHA256 over raw body + verify_token challenge',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
  tiktok: {
    provider: 'tiktok',
    name: 'TikTok',
    product: 'TikTok Login Kit, Display API & gated Business Messaging API',
    apiVersion: 'API v2 / Business Messaging v1.3',
    docsUrl: 'https://developers.tiktok.com/doc/login-kit-web/',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'app_event', label: 'Signed developer authorization webhooks', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'video_attribution', label: 'Public video list & per-video lead links', enabled: true, verification: 'FIXTURE-VERIFIED' },
      {
        id: 'business_message',
        label: 'TikTok Business Messaging inbound DM & referrals',
        enabled: false,
        verification: 'FIXTURE-VERIFIED',
        entitlementRequired: 'TIKTOK_MESSAGING_APPROVED',
        disabledReason: 'Requires a separately provisioned partner grant and verified eligible region. The partner contract has no live acceptance evidence.',
      },
    ],
    supportedMessageTypes: [
      { id: 'tracked_link', label: 'Tracked bio & video lead capture links', enabled: true, verification: 'FIXTURE-VERIFIED' },
      {
        id: 'business_dm',
        label: 'Business Messaging text response (48h window)',
        enabled: false,
        verification: 'FIXTURE-VERIFIED',
        entitlementRequired: 'TIKTOK_MESSAGING_APPROVED',
        disabledReason: 'Requires a separate approved partner grant. Local policy excludes the EEA, UK, Switzerland and US.',
      },
    ],
    requiredScopes: ['user.info.basic', 'video.list'],
    regions: {
      eligible: 'Login Kit & Display API globally where TikTok operates; Business Messaging only in TikTok-approved regions',
      restricted: ['EEA', 'UK', 'CH', 'US (installation restriction on business messaging)'],
      notes: 'Never simulates unsupported DM or comment access via scraping or browser automation.',
    },
    grants: ['TikTok Developer App Review for Login Kit & Display API; separate Business Messaging API partner grant'],
    restrictions: [
      'Automatic comment replies and unapproved DM sends remain strictly blocked.',
      'Geographic eligibility and Business Account type are enforced before any Business Messaging send.',
    ],
    rateLimits: {
      defaultSpacingMs: 200,
      notes: 'Local per-account pacing for gated text replies. Provider limits require partner verification.',
    },
    operations: {
      auth: 'TikTok Login Kit OAuth 2.0 (with refresh & revoke)',
      tokenRefresh: true,
      revocation: true,
      webhookVerification: 'TikTok-Signature timestamped HMAC-SHA256 within 5-minute window',
      receipts: false,
      media: false,
      reconciliation: true,
    },
  },
  telegram: {
    provider: 'telegram',
    name: 'Telegram',
    product: 'Telegram Bot API',
    apiVersion: 'Bot API (unversioned HTTPS endpoints)',
    docsUrl: 'https://core.telegram.org/bots/api',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'message', label: 'Private bot messages, media & /start referrals', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'callback_query', label: 'Inline keyboard callbacks', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Text (up to 4,096 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'Photo, video, audio, document (caption up to 1,024 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'buttons', label: 'Inline keyboard buttons', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'quick_replies', label: 'Reply keyboard options', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: ['BotFather bot token'],
    regions: { eligible: 'Global', restricted: [], notes: 'Private positive chat IDs only; groups ignored.' },
    grants: ['Bot token generated via BotFather'],
    restrictions: ['User must initiate chat with bot.', 'Bot API does not provide delivery or read receipts.'],
    rateLimits: { defaultSpacingMs: 60, notes: 'Bounded to ~16 msg/s per bot well below Telegram 30 msg/s ceiling.' },
    operations: {
      auth: 'Bot token + generated webhook secret_token',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'X-Telegram-Bot-Api-Secret-Token constant-time comparison',
      receipts: false,
      media: true,
      reconciliation: true,
    },
  },
  line: {
    provider: 'line',
    name: 'LINE',
    product: 'LINE Messaging API',
    apiVersion: 'v2',
    docsUrl: 'https://developers.line.biz/en/reference/messaging-api/',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'message', label: 'Private messages & files', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'postback', label: 'Postback actions', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'unfollow', label: 'Unfollow revocation events', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Text (up to 5,000 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'quick_replies', label: 'Quick replies (up to 13)', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: ['LINE Official Account Channel Access Token & Channel Secret'],
    regions: { eligible: 'Global (primary JP/TW/TH/ID)', restricted: [], notes: '1-to-1 active mode chats only.' },
    grants: ['LINE Developers Console Messaging API channel'],
    restrictions: ['Conservative 24-hour reply window enforced.', 'No group chats or unconsented broadcasts.'],
    rateLimits: { defaultSpacingMs: 200, notes: 'Includes X-Line-Retry-Key UUID for provider idempotency.' },
    operations: {
      auth: 'Channel Access Token + Channel Secret',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'X-Line-Signature Base64 HMAC-SHA256 over raw body',
      receipts: false,
      media: true,
      reconciliation: true,
    },
  },
  viber: {
    provider: 'viber',
    name: 'Viber',
    product: 'Viber Bot REST API',
    apiVersion: 'REST v1',
    docsUrl: 'https://developers.viber.com/docs/api/rest-bot-api/',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'message', label: 'Subscriber messages & media links', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'unsubscribed', label: 'Unsubscribe revocation events', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Text (up to 7,000 chars, 30,000-byte payload cap)', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: ['Commercial Viber Bot token'],
    regions: { eligible: 'Global where Viber commercial bots are licensed', restricted: [], notes: 'Commercial bot required.' },
    grants: ['Viber Admin Panel approved commercial bot'],
    restrictions: ['Conservative 24-hour reply window enforced.', 'Preserves >53-bit numeric message_token precision.'],
    rateLimits: { defaultSpacingMs: 200, notes: 'Handles Viber status 12 rate-limit retries.' },
    operations: {
      auth: 'X-Viber-Auth-Token',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'X-Viber-Content-Signature hex HMAC-SHA256 over raw body',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
  email: {
    provider: 'email',
    name: 'Email',
    product: 'Resend Transactional & Inbound Email',
    apiVersion: 'v1',
    docsUrl: 'https://resend.com/docs/dashboard/receiving/introduction',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'message', label: 'Inbound email & first attachment', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'receipt', label: 'Delivered, bounced, complained, failed events', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Plain text with one-click unsubscribe headers for campaigns', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'Attachment from an HTTPS URL', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: ['Verified sending domain', 'Inbound MX records', 'Full-access API key', 'Svix webhook secret'],
    regions: { eligible: 'Global', restricted: [], notes: 'Bounce & complaint webhooks automatically suppress contact.' },
    grants: ['DNS DKIM/SPF/DMARC domain verification'],
    restrictions: ['Campaign sends require recorded marketing consent and List-Unsubscribe headers.'],
    rateLimits: { defaultSpacingMs: 500, notes: 'Includes Idempotency-Key header per message ID.' },
    operations: {
      auth: 'Resend API key + Svix webhook signing secret',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'Svix cryptographic webhook signature verification',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
  sms: {
    provider: 'sms',
    name: 'SMS',
    product: 'Twilio Programmable Messaging',
    apiVersion: '2010-04-01',
    docsUrl: 'https://www.twilio.com/docs/messaging',
    lastReviewed: '2026-12-14',
    supportedTriggers: [
      { id: 'message', label: 'Inbound SMS, MMS & carrier opt-out', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'receipt', label: 'Status callbacks (sent, delivered, failed, undelivered)', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'SMS (up to 1,600 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'MMS attachment URL', enabled: true, verification: 'FIXTURE-VERIFIED', entitlementRequired: 'Twilio number has capabilities.mms' },
    ],
    requiredScopes: ['Twilio Account SID', 'Auth Token', 'SMS-capable E.164 sender number'],
    regions: {
      eligible: 'Countries supported by Twilio number registration',
      restricted: ['Regional A2P 10DLC / sender ID registration requirements apply'],
      notes: 'Processing an inbound STOP suppresses the contact.',
    },
    grants: ['Twilio regulatory bundle / A2P 10DLC where applicable'],
    restrictions: ['Explicit marketing consent required for campaigns; STOP footer appended automatically.'],
    rateLimits: { defaultSpacingMs: 1000, notes: 'Conservative 1 msg/sec default per sender number.' },
    operations: {
      auth: 'HTTP Basic Auth (Account SID + Auth Token)',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'X-Twilio-Signature HMAC-SHA1 over exact public URL + sorted form params',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
  youtube: {
    provider: 'youtube',
    name: 'YouTube',
    product: 'YouTube Data API v3',
    apiVersion: 'v3',
    docsUrl: 'https://developers.google.com/youtube/v3/docs/commentThreads/list',
    lastReviewed: '2026-12-13',
    supportedTriggers: [
      { id: 'public_feed', label: 'On-demand top-level public video comments', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      {
        id: 'outbound',
        label: 'Outbound comments or DMs',
        enabled: false,
        verification: 'IMPLEMENTED',
        disabledReason: 'Read-only API key integration; reply directly on YouTube or use tracked lead links.',
      },
    ],
    requiredScopes: ['Restricted YouTube Data API v3 key'],
    regions: { eligible: 'Global', restricted: [], notes: 'Read-only community monitoring.' },
    grants: ['Google Cloud API key'],
    restrictions: ['Read-only; no automatic public replies or DMs.'],
    rateLimits: { defaultSpacingMs: 500, notes: 'Subject to YouTube Data API daily quota units.' },
    operations: {
      auth: 'API key',
      tokenRefresh: false,
      revocation: true,
      webhookVerification: 'Not applicable (pull-based public feed)',
      receipts: false,
      media: false,
      reconciliation: false,
    },
  },
  bluesky: {
    provider: 'bluesky',
    name: 'Bluesky',
    product: 'AT Protocol Public AppView',
    apiVersion: 'atproto v0.34',
    docsUrl: 'https://docs.bsky.app/docs/api/app-bsky-feed-get-author-feed',
    lastReviewed: '2026-12-13',
    supportedTriggers: [
      { id: 'public_feed', label: 'On-demand original author posts & engagement', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      {
        id: 'outbound',
        label: 'Outbound posts or DMs',
        enabled: false,
        verification: 'IMPLEMENTED',
        disabledReason: 'Read-only public AppView integration; reply on Bluesky or share tracked lead links.',
      },
    ],
    requiredScopes: ['Public handle (DID-pinned)'],
    regions: { eligible: 'Global', restricted: [], notes: 'Skips reposts and labeled moderation posts.' },
    grants: ['None (public AppView)'],
    restrictions: ['Read-only; pins DID and detects handle reassignment.'],
    rateLimits: { defaultSpacingMs: 500, notes: 'Public AppView read-only limits.' },
    operations: {
      auth: 'None (DID pinned on connect)',
      tokenRefresh: false,
      revocation: false,
      webhookVerification: 'Not applicable (pull-based public feed)',
      receipts: false,
      media: false,
      reconciliation: false,
    },
  },
  webchat: {
    provider: 'webchat',
    name: 'Website chat',
    product: 'Ownvero Owned Website Chat Widget',
    apiVersion: 'v1',
    docsUrl: '/docs/inbox.md',
    lastReviewed: '2026-12-13',
    supportedTriggers: [
      { id: 'message', label: 'Visitor messages & keywords on allowlisted origins', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    supportedMessageTypes: [
      { id: 'text', label: 'Text (up to 10,000 chars)', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'media', label: 'Agent attachments via expiring signed links', enabled: true, verification: 'FIXTURE-VERIFIED' },
      { id: 'quick_replies', label: 'Interactive reply options', enabled: true, verification: 'FIXTURE-VERIFIED' },
    ],
    requiredScopes: ['Origin allowlist configured in workspace Settings'],
    regions: { eligible: 'Global (self-hosted first-party)', restricted: [], notes: 'Zero external provider dependency.' },
    grants: ['Workspace admin enablement'],
    restrictions: ['Anonymous visitor identity; do not use for privileged account actions.'],
    rateLimits: { defaultSpacingMs: 0, notes: '20 messages/min per visitor IP with burst allowance.' },
    operations: {
      auth: 'Encrypted 24h visitor ticket + origin-checked CSP frame-ancestors',
      tokenRefresh: true,
      revocation: true,
      webhookVerification: 'First-party authenticated API',
      receipts: true,
      media: true,
      reconciliation: true,
    },
  },
}

/**
 * Resolve a connection database row to one of the 6 canonical channel lifecycle states:
 * disconnected | configured | awaiting_approval | connected | degraded | revoked
 */
export function resolveChannelState(row: {
  status?: string
  channel?: string
  expires_at?: string | null
  subscribed_at?: string | null
  config?: Record<string, any>
  degraded_reason?: string
}): ChannelLifecycleState {
  const status = row.status || 'disconnected'
  if (status === 'disconnected') return 'disconnected'
  if (status === 'revoked' || row.config?.revoked === true) return 'revoked'
  const expiresAt = row.expires_at ?? row.config?.expiresAt
  if (expiresAt != null) {
    if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) return 'degraded'
    if (Date.parse(expiresAt) <= Date.now()) return 'revoked'
  }
  if (status === 'awaiting_approval' || row.config?.awaitingApproval === true) return 'awaiting_approval'
  if (status === 'configured') return 'configured'
  if (status === 'degraded' || status === 'error' || row.config?.degraded === true) return 'degraded'
  if (status === 'connected')
    return row.config?.configuredOnly === true || row.config?.registrationUncertain === true
      ? 'configured'
      : 'connected'
  return 'disconnected'
}

export const TIKTOK_MESSAGING_RESTRICTED_REGIONS = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
  'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO',
  'GB', 'UK', 'CH', 'US', 'EEA',
])

// ISO 3166-1 alpha-2. Intl.DisplayNames also recognizes macroregions (EU),
// pseudo-locales (XA) and retired country codes (FX) that bypass the denylist.
const countryCodes = new Set(
  `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ
BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM
DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS
GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN
KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ
MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM
PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV
SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI
VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/)
)

export function checkTikTokMessagingEligibility(opts: {
  appApproved: boolean
  businessAccount?: boolean
  messagingGrant?: boolean
  region?: string
}): { eligible: boolean; reason?: string } {
  if (!opts.appApproved)
    return {
      eligible: false,
      reason: 'TikTok Business Messaging is disabled: TIKTOK_MESSAGING_APPROVED is not enabled for this installation.',
    }
  if (!opts.businessAccount)
    return {
      eligible: false,
      reason: 'TikTok Business Messaging requires a verified TikTok Business Account.',
    }
  if (!opts.messagingGrant)
    return {
      eligible: false,
      reason: 'TikTok Business Messaging scope has not been granted on this connection.',
    }
  const region = (opts.region || '').trim().toUpperCase()
  if (!countryCodes.has(region) && region !== 'UK')
    return {
      eligible: false,
      reason: 'TikTok Business Messaging requires a verified eligible account region.',
    }
  if (TIKTOK_MESSAGING_RESTRICTED_REGIONS.has(region))
    return {
      eligible: false,
      reason: `TikTok Business Messaging is disabled for region ${region} by local policy.`,
    }
  return { eligible: true }
}
