import test from 'node:test'
import assert from 'node:assert/strict'
import {
  providers,
  providerRegistry,
  REGISTRY_VERSION,
  resolveChannelState,
  checkTikTokMessagingEligibility,
  channelLifecycleStates,
} from '../src/shared/channels'
import { matchRuleText } from '../src/shared/instagram'
import { allowed } from '../src/shared/policy'
import { buildRequest, deliveryId, extractTemplateVariables, templateRow } from '../src/server/channels.adapters'
import { normalize } from '../src/server/channels.events'
import { buildTikTokBusinessMessage } from '../src/server/channels.tiktok'

test('versioned provider capability registry covers every channel with verification tiers and disabled reasons', () => {
  assert.match(REGISTRY_VERSION, /^2026\.\d+\.v\d+$/)
  for (const p of [...providers, 'webchat' as const]) {
    const spec = providerRegistry[p]
    assert.ok(spec, `Missing registry spec for ${p}`)
    assert.ok(spec.apiVersion.length > 0)
    assert.ok(spec.supportedTriggers.length > 0)
    assert.ok(spec.supportedMessageTypes.length > 0)
    assert.ok(spec.regions.eligible.length > 0)
    for (const item of [...spec.supportedTriggers, ...spec.supportedMessageTypes]) {
      assert.ok(['IMPLEMENTED', 'FIXTURE-VERIFIED', 'LIVE-VERIFIED'].includes(item.verification))
      if (!item.enabled) assert.ok(item.disabledReason, `Disabled item ${p}.${item.id} needs explicit reason`)
    }
  }
  const igLive = providerRegistry.instagram.supportedTriggers.find((t) => t.id === 'live_comment')!
  assert.equal(igLive.enabled, false)
  const igFollower = providerRegistry.instagram.supportedTriggers.find((t) => t.id === 'follower')!
  assert.equal(igFollower.enabled, false)
  const ttDm = providerRegistry.tiktok.supportedMessageTypes.find((m) => m.id === 'business_dm')!
  assert.equal(ttDm.enabled, false)
})

test('resolveChannelState maps all six canonical lifecycle states accurately', () => {
  assert.deepEqual([...channelLifecycleStates], [
    'disconnected',
    'configured',
    'awaiting_approval',
    'connected',
    'degraded',
    'revoked',
  ])
  assert.equal(resolveChannelState({ status: 'disconnected' }), 'disconnected')
  assert.equal(resolveChannelState({ status: 'configured' }), 'configured')
  assert.equal(resolveChannelState({ status: 'connected', channel: 'whatsapp', config: { configuredOnly: true } }), 'configured')
  assert.equal(resolveChannelState({ status: 'awaiting_approval' }), 'awaiting_approval')
  assert.equal(resolveChannelState({ status: 'connected' }), 'connected')
  assert.equal(resolveChannelState({ status: 'error' }), 'degraded')
  assert.equal(resolveChannelState({ status: 'degraded' }), 'degraded')
  assert.equal(resolveChannelState({ status: 'revoked' }), 'revoked')
  assert.equal(
    resolveChannelState({ status: 'connected', expires_at: new Date(Date.now() - 60000).toISOString() }),
    'revoked'
  )
})

test('Instagram matcher supports word, contains, exact and deterministic intent modes', () => {
  assert.equal(matchRuleText('Send me the #GUIDE please!', 'GUIDE', 'word'), true)
  assert.equal(matchRuleText('Guidebook', 'GUIDE', 'word'), false)
  assert.equal(matchRuleText('Guidebook', 'guide', 'contains'), true)
  assert.equal(matchRuleText('PRICE', 'price', 'exact'), true)
  assert.equal(matchRuleText('what is the price?', 'price', 'exact'), false)
  assert.equal(matchRuleText('How much does your coaching cost?', 'how much cost, pricing info', 'intent'), true)
  assert.equal(matchRuleText('Hello there!', 'how much cost, pricing info', 'intent'), false)
})

test('WhatsApp parameterized templates validate sequential placeholders and build Cloud API components', () => {
  assert.deepEqual(extractTemplateVariables('Hello {{1}}, your order {{2}} is ready.'), {
    valid: true,
    count: 2,
  })
  assert.deepEqual(extractTemplateVariables('Broken {{2}} skip'), { valid: false, count: 0 })
  assert.deepEqual(extractTemplateVariables('Stray {brace}'), { valid: false, count: 0 })

  const parsed = templateRow({
    id: '999',
    name: 'order_update',
    language: 'en_US',
    category: 'UTILITY',
    status: 'APPROVED',
    components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} shipped.' }],
  })
  assert.equal(parsed.usable, false) // Preserves static-only usable contract
  assert.equal(parsed.parameterized, true)
  assert.equal(parsed.variables, 2)

  const req = buildRequest(
    'whatsapp',
    '100200300',
    { token: 'tok_test_12345678' },
    '+447700900123',
    {
      body: 'Hi Ada, order #42 shipped.',
      meta: { template: { name: 'order_update', language: 'en_US', params: ['Ada', '#42'] } },
    },
    'https://app.example.test/hook'
  )
  const payload = JSON.parse(req.body!)
  assert.equal(payload.type, 'template')
  assert.deepEqual(payload.template.components, [
    {
      type: 'body',
      parameters: [
        { type: 'text', text: 'Ada' },
        { type: 'text', text: '#42' },
      ],
    },
  ])
})

test('TikTok Business Messaging enforces geographic, approval and business account eligibility', () => {
  assert.equal(
    checkTikTokMessagingEligibility({ appApproved: false, businessAccount: true, messagingGrant: true, region: 'SG' }).eligible,
    false
  )
  assert.equal(
    checkTikTokMessagingEligibility({ appApproved: true, businessAccount: false, messagingGrant: true, region: 'SG' }).eligible,
    false
  )
  for (const blocked of ['GB', 'UK', 'DE', 'FR', 'CH', 'US']) {
    const res = checkTikTokMessagingEligibility({
      appApproved: true,
      businessAccount: true,
      messagingGrant: true,
      region: blocked,
    })
    assert.equal(res.eligible, false, `Region ${blocked} must be blocked`)
    assert.match(res.reason!, new RegExp(blocked))
  }
  assert.equal(
    checkTikTokMessagingEligibility({ appApproved: true, businessAccount: true, messagingGrant: true, region: 'SG' }).eligible,
    true
  )

  // Default policy blocks TikTok; entitled policy enforces 48h window
  assert.ok(allowed({ channel: 'tiktok', suppressed: false, consent: 'unknown', lastInbound: new Date() }))
  assert.equal(
    allowed({
      channel: 'tiktok',
      suppressed: false,
      consent: 'unknown',
      lastInbound: new Date(Date.now() - 10 * 3600000),
      meta: { tiktokMessagingEligible: true },
    }),
    null
  )
  assert.ok(
    allowed({
      channel: 'tiktok',
      suppressed: false,
      consent: 'unknown',
      lastInbound: new Date(Date.now() - 49 * 3600000),
      meta: { tiktokMessagingEligible: true },
    })
  )

  // Contract builder + normalization when businessMessaging flag is present
  const req = buildTikTokBusinessMessage('biz_123', { token: 'tt_tok_12345678' }, 'conv_99', 'Hello from TikTok', 'ad_ref_1')
  assert.equal(req.url, 'https://business-api.tiktok.com/open_api/v1.3/business/message/send/')
  assert.equal(deliveryId('tiktok', { data: { message_id: 'tt_msg_1' } }), 'tt_msg_1')

  const normalized = normalize(
    'tiktok',
    'biz_123',
    { businessMessaging: true },
    {
      event: 'im.message',
      create_time: Math.floor(Date.now() / 1000),
      content: {
        message_id: 'm_1',
        conversation_id: 'conv_99',
        from_user_id: 'user_77',
        text: 'Interested in pricing',
        referral: { ref: 'summer_promo', ad_id: 'ad_55' },
      },
    }
  )
  assert.equal(normalized.length, 1)
  assert.equal(normalized[0].kind, 'in')
  if (normalized[0].kind === 'in') {
    assert.equal(normalized[0].type, 'referral')
    assert.equal(normalized[0].meta.adId, 'ad_55')
  }
})

test('Instagram and Messenger normalize Click-to-Ad entry points and keep Live comments disabled by default', () => {
  const nowSec = Math.floor(Date.now() / 1000)
  const adEvents = normalize('messenger', '12345', {}, {
    object: 'page',
    entry: [
      {
        id: '12345',
        time: nowSec * 1000,
        messaging: [
          {
            sender: { id: '99999' },
            recipient: { id: '12345' },
            timestamp: nowSec * 1000,
            message: {
              mid: 'mid_ad_1',
              text: 'Tell me about the offer',
              referral: {
                source: 'ADS',
                type: 'OPEN_THREAD',
                ad_id: '2385000012345',
                ads_context_data: { ad_title: 'Spring Launch Ad' },
              },
            },
          },
        ],
      },
    ],
  })
  assert.equal(adEvents.length, 1)
  assert.equal(adEvents[0].kind, 'in')
  if (adEvents[0].kind === 'in') {
    assert.equal(adEvents[0].type, 'referral')
    assert.equal(adEvents[0].meta.adId, '2385000012345')
    assert.equal(adEvents[0].meta.adTitle, 'Spring Launch Ad')
  }

  // Live comments remain ignored by default
  const livePayload = {
    object: 'instagram',
    entry: [
      {
        id: '17841400001',
        time: nowSec,
        changes: [
          {
            field: 'comments',
            value: {
              id: '180000001',
              text: 'GUIDE',
              timestamp: new Date().toISOString(),
              from: { id: '22222', username: 'viewer' },
              media: { id: '9001', media_product_type: 'LIVE' },
            },
          },
        ],
      },
    ],
  }
  assert.equal(normalize('instagram', '17841400001', {}, livePayload).length, 0)
})
