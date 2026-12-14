import assert from 'node:assert/strict'
import test from 'node:test'
import { matches, simulate, validateGraph, type Data } from '../src/shared/graph'
import { templates } from '../src/shared/templates'

// Deliberately independent of template definitions. A changed keyword, event,
// destination, handoff team or lost CRM update should fail its own case.
type Journey = {
  event: string
  text?: string
  reply?: string
  finish: string
  field?: string
  tag?: string
  team?: string
  source?: string
  approved?: boolean
}
const journeys: Record<string, Journey> = {
  guide: { event: 'comment', text: 'GUIDE', reply: 'More readers', finish: 'guide', field: 'content_goal' },
  'facebook-page': {
    event: 'comment',
    text: 'QUOTE',
    reply: 'Shop design',
    finish: 'confirm',
    field: 'project',
  },
  concierge: { event: 'message', text: 'help', reply: 'billing', finish: 'billing', team: 'Billing' },
  booking: {
    event: 'message',
    text: 'book',
    reply: 'Thursday',
    finish: 'handoff',
    field: 'booking_preference',
    team: 'Bookings',
  },
  finder: { event: 'message', text: 'gift', reply: 'Under $50', finish: 'small', field: 'gift_budget' },
  story: { event: 'story', text: 'launch', reply: 'YES', finish: 'confirm', tag: 'Early access' },
  intake: { event: 'form', finish: 'stage', tag: 'Form enquiry' },
  split: { event: 'message', text: '/start', finish: 'b', tag: 'Welcome B' },
  returns: { event: 'message', text: 'exchange', reply: '#543', finish: 'handoff', team: 'Returns' },
  'ig-reel-lead-magnet': {
    event: 'comment',
    text: 'CHECKLIST',
    reply: 'person@example.test',
    finish: 'send',
    field: 'lead_email',
  },
  'ig-mention-thankyou': { event: 'mention', reply: 'PERK', finish: 'send_perk', tag: 'Story advocate' },
  'ig-dm-pricing-intent': {
    event: 'message',
    text: 'how much does it cost',
    reply: 'Brand deal',
    finish: 'brand',
    team: 'Partnerships',
  },
  'ig-ad-welcome': { event: 'referral', reply: 'Community', finish: 'reply', field: 'ad_interest' },
  'ig-course-waitlist': {
    event: 'comment',
    text: 'COURSE',
    reply: 'PRO',
    finish: 'msg_pro',
    tag: 'Course Pro',
  },
  'fb-replay-dm': { event: 'comment', text: 'REPLAY', reply: 'YES', finish: 'route', team: 'Events' },
  'wa-order-status': {
    event: 'message',
    text: 'tracking',
    reply: '#12',
    finish: 'assign',
    field: 'last_order',
    team: 'Fulfillment',
  },
  'wa-back-in-stock': {
    event: 'message',
    text: 'restock',
    reply: 'Green XL',
    finish: 'done',
    field: 'restock_item',
  },
  'sms-vip-drop': { event: 'message', text: 'VIP', reply: 'HOME', finish: 'confirm', field: 'department' },
  'email-quote-followup': { event: 'message', text: 'bulk quote', finish: 'assign', team: 'Sales' },
  'messenger-ad-discount': { event: 'referral', reply: 'Gifts', finish: 'route', field: 'shop_category' },
  'line-product-quiz': {
    event: 'message',
    text: 'recommend',
    reply: 'Hydration',
    finish: 'hyd',
    field: 'skin_goal',
  },
  'webhook-crm-sync': { event: 'webhook', source: 'deal_created', finish: 'stage', tag: 'Enterprise Deal' },
  'schedule-renewal-nudge': { event: 'schedule', finish: 'tag', tag: 'Renewal Contacted' },
  'telegram-onboarding': {
    event: 'message',
    text: '/onboard',
    reply: 'Automation',
    finish: 'assign',
    field: 'service_line',
  },
  'viber-vip-concierge': {
    event: 'message',
    text: 'vip',
    reply: 'Call me',
    finish: 'assign',
    team: 'Concierge',
  },
  'contact-score-escalate': { event: 'contact', finish: 'tag', tag: 'Sales Ready' },
  'agency-approval-gate': {
    event: 'message',
    text: 'discount',
    reply: '72',
    approved: true,
    finish: 'send_yes',
  },
  'wa-clinic-triage': {
    event: 'message',
    text: 'consult',
    reply: 'Follow-up',
    finish: 'handoff',
    field: 'visit_type',
  },
  'webchat-demo-qualifier': {
    event: 'message',
    text: 'demo',
    reply: '11-50',
    finish: 'self',
    field: 'team_seats',
  },
  'sms-appointment-confirm': {
    event: 'message',
    text: 'confirm',
    finish: 'assign_resched',
    tag: 'Confirmation requested',
  },
  'line-salon-booking': {
    event: 'message',
    text: 'cut',
    reply: 'Haircut',
    finish: 'assign',
    field: 'salon_service',
  },
  'telegram-bug-report': {
    event: 'message',
    text: 'issue',
    reply: 'Blank page',
    finish: 'assign',
    team: 'Engineering',
  },
  'email-support-triage': { event: 'message', text: 'outage', finish: 'escalate', team: 'Escalations' },
  'ig-brand-brief': {
    event: 'message',
    text: 'media kit',
    reply: 'Two posts in March',
    finish: 'route',
    field: 'brand_brief',
  },
  'ig-newsletter': {
    event: 'comment',
    text: 'DIGEST',
    reply: 'photo',
    finish: 'save',
    field: 'digest_topic',
  },
  'ig-affiliate': {
    event: 'story',
    text: 'affiliate',
    reply: 'Artists',
    approved: true,
    finish: 'route',
    tag: 'Affiliate shortlist',
  },
  'fb-stockist': { event: 'comment', text: 'local store', reply: 'Hull', finish: 'route', team: 'Retail' },
  'wa-fit': { event: 'message', text: 'sizing', reply: 'Measuring tips', finish: 'measure' },
  'webchat-renewal': { event: 'message', text: 'cancel my renewal', finish: 'route', team: 'Subscriptions' },
  'webchat-access': {
    event: 'message',
    text: 'large print',
    reply: 'Larger menu',
    finish: 'route',
    team: 'Customer Care',
  },
  'tg-review': {
    event: 'message',
    text: '/review',
    reply: 'COPY homepage',
    finish: 'copy',
    team: 'Editorial',
  },
}

test('the entire gallery has independently specified journeys', () => {
  assert.ok(templates.length >= 40)
  assert.deepEqual(new Set(templates.map((t) => t.id)), new Set(Object.keys(journeys)))
})

function verify(id: string, journey: Journey) {
  const { graph } = templates.find((t) => t.id === id)!
  assert.deepEqual(validateGraph(graph), [])
  const trigger = graph.nodes.find((n) => n.type === 'trigger')!.data
  const text = journey.text || ''
  const meta: Data = { source: journey.source, total: 1500 }
  assert.ok(matches(trigger, { type: journey.event, text, channel: trigger.channel, meta }))
  if (trigger.channel)
    assert.equal(matches(trigger, { type: journey.event, text, channel: 'other', meta }), false)
  const input = {
    text,
    meta,
    contact: { id: 'lead', name: 'Ada', score: 65, phone: '+447700900123', tags: ['Renewal Due'] },
    approvals: journey.approved === undefined ? [] : [journey.approved],
  }
  if (journey.reply) {
    const waiting = simulate(graph, input)
    assert.ok(waiting.waiting)
    if (journey.event === 'comment')
      assert.equal(
        waiting.steps.filter((s) => graph.nodes.find((n) => n.id === s.nodeId)!.type === 'message').length,
        1
      )
    const timeout = simulate(graph, { ...input, replies: [''] })
    assert.ok(timeout.steps.some((s) => s.port === 'timeout'))
    assert.equal(timeout.waiting, false)
    assert.deepEqual(timeout.vars.fields, {})
  }
  const result = simulate(graph, { ...input, replies: journey.reply ? [journey.reply] : [] })
  assert.equal(result.waiting, false)
  assert.equal(result.steps.at(-1)?.nodeId, journey.finish)
  if (journey.field) assert.equal(result.vars.fields[journey.field], journey.reply)
  if (journey.tag) assert.ok(result.vars.tags.includes(journey.tag))
  if (journey.team) assert.equal(graph.nodes.find((n) => n.id === journey.finish)?.data.team, journey.team)
  return result
}

for (const [id, journey] of Object.entries(journeys))
  test('Gallery · ' + id, () => {
    verify(id, journey)
  })

test('Negative replies and rejections leave the contact untagged', () => {
  for (const [id, finish] of [
    ['ig-affiliate', 'done'],
    ['ig-newsletter', 'end'],
    ['fb-replay-dm', 'stop'],
    ['agency-approval-gate', 'send_no'],
  ]) {
    const result = verify(id, {
      ...journeys[id],
      reply: 'no',
      approved: false,
      tag: undefined,
      field: undefined,
      team: undefined,
      finish,
    })
    assert.deepEqual(result.vars.tags, ['Renewal Due'])
    assert.deepEqual(result.vars.fields, {})
  }
})
