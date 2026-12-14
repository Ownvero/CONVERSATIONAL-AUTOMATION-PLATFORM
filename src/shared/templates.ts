import type { Block, Edge, Graph, Kind } from './graph'

export interface AutomationTemplate {
  id: string
  name: string
  category: 'Creators' | 'Ecommerce' | 'Agencies' | 'Services'
  description: string
  graph: Graph
}

// Rows and lanes describe graph coordinates. Omitted destinations end the path.
// Explicit destinations make these templates portable across workspaces.
type Step = [
  id: string,
  type: Kind,
  data: Block['data'],
  row: number,
  lane: number,
  to?: string | Record<string, string>,
]
function build(...steps: Step[]): Graph {
  const edges: Edge[] = []
  const nodes = steps.map(([id, type, data, row, lane, to]) => {
    for (const [port, target] of Object.entries(typeof to === 'string' ? { next: to } : to || {})) {
      edges.push({ id: id + '_' + port, source: id, sourceHandle: port, target })
    }
    return { id, type, data, position: { x: lane * 330, y: row * 181 } }
  })
  return { nodes, edges }
}

export function blankGraph(): Graph {
  return build(['start', 'trigger', { event: 'message' }, 0, 0])
}

export function quickGraph(channel: string, keyword: string, text: string): Graph {
  return build(
    ['start', 'trigger', { event: 'keyword', channel, keyword, match: 'contains' }, 0, 0, 'answer'],
    ['answer', 'message', { text }, 1, 0]
  )
}

export const templates: AutomationTemplate[] = [
  {
    id: 'guide',
    name: 'Comment to DM',
    category: 'Creators',
    description:
      'Send a private reply to GUIDE comments. Ask about goals before sharing a three-step content guide.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'comment', channel: 'instagram', keyword: 'GUIDE', match: 'contains' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        {
          label: 'Private reply',
          text: 'Thanks for requesting the content guide! What would you like your next post to achieve?',
        },
        1,
        0,
        'listen',
      ],
      ['listen', 'wait', { variable: 'goal', seconds: 86400 }, 2, 0, { reply: 'interest', timeout: 'done' }],
      ['interest', 'tag', { tag: 'Content guide' }, 3, -0.5, 'score'],
      ['done', 'end', { label: 'No reply' }, 3, 0.5],
      ['score', 'score', { amount: 5 }, 4, -0.5, 'note'],
      ['note', 'update', { field: 'fields.content_goal', value: '{{goal}}' }, 5, -0.5, 'guide'],
      [
        'guide',
        'message',
        {
          label: 'Share the guide',
          text: 'Here’s the three-step guide.\n1. Start with one problem your reader faces.\n2. Show a real example of how you solved it.\n3. End with one action the reader can take today.',
        },
        6,
        -0.5,
      ]
    ),
  },
  {
    id: 'facebook-page',
    name: 'Facebook comment to lead',
    category: 'Agencies',
    description:
      'Respond to QUOTE on a Page post, ask for project details in Messenger and tag people who reply.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'comment', channel: 'messenger', keyword: 'QUOTE', match: 'contains' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        { text: 'Thanks for asking for a quote. What would you like help with?' },
        1,
        0,
        'wait',
      ],
      ['wait', 'wait', { variable: 'project', seconds: 86400 }, 2, 0, { reply: 'save', timeout: 'end' }],
      ['end', 'end', { label: 'No response' }, 3, 0.5],
      ['save', 'update', { field: 'fields.project', value: '{{project}}' }, 3, -0.5, 'tag'],
      ['tag', 'tag', { tag: 'Quote requested' }, 4, -0.5, 'confirm'],
      ['confirm', 'message', { text: 'Thank you! We’ve saved your project details for our team.' }, 5, -0.5]
    ),
  },
  {
    id: 'concierge',
    name: 'Support concierge',
    category: 'Services',
    description: 'Route web chat requests to billing or support and hand the conversation to a teammate.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'keyword', channel: 'webchat', keyword: 'help', match: 'exact' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        {
          text: 'How can we help? For a billing question, include “billing” in your reply. Please leave out payment details.',
        },
        1,
        0,
        'wait',
      ],
      ['wait', 'wait', { variable: 'request', seconds: 3600 }, 2, 0, { reply: 'route' }],
      [
        'route',
        'condition',
        { field: 'request', op: 'contains', value: 'billing' },
        3,
        0,
        { yes: 'billing', no: 'support' },
      ],
      ['billing', 'assign', { team: 'Billing', human: true }, 4, -0.5],
      ['support', 'assign', { team: 'Support', human: true }, 4, 0.5]
    ),
  },
  {
    id: 'booking',
    name: 'Appointment requests',
    category: 'Services',
    description:
      'Collect preferred times on WhatsApp and pass the request to the booking team for confirmation.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'keyword', channel: 'whatsapp', keyword: 'book', match: 'contains' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        { text: 'When would you like to visit? Send your preferred day, time and time zone.' },
        1,
        0,
        'wait',
      ],
      ['wait', 'wait', { variable: 'preference', seconds: 43200 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.booking_preference', value: '{{preference}}' }, 3, 0, 'answer'],
      [
        'answer',
        'message',
        { text: 'Thanks! We’ll check availability and confirm a time with you here.' },
        4,
        0,
        'handoff',
      ],
      ['handoff', 'assign', { team: 'Bookings', human: true }, 5, 0]
    ),
  },
  {
    id: 'finder',
    name: 'Gift finder',
    category: 'Ecommerce',
    description:
      'Offer gift suggestions based on a shopper’s budget. Save their preference for the next conversation.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'keyword', channel: 'messenger', keyword: 'gift', match: 'contains' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        { text: 'Which budget suits you best?', quickReplies: ['Under $50', '$50 or more'] },
        1,
        0,
        'wait',
      ],
      ['wait', 'wait', { variable: 'budget', seconds: 1800 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.gift_budget', value: '{{budget}}' }, 3, 0, 'route'],
      [
        'route',
        'condition',
        { field: 'budget', op: 'contains', value: 'Under' },
        4,
        0,
        { yes: 'small', no: 'large' },
      ],
      [
        'small',
        'message',
        { text: 'Try a pocket notebook or a set of illustrated cards. Which style do they like?' },
        5,
        -0.5,
      ],
      [
        'large',
        'message',
        {
          text: 'Consider a personalized journal with a matching pen. Would you like help choosing a color?',
        },
        5,
        0.5,
      ]
    ),
  },
  {
    id: 'story',
    name: 'Story to waitlist',
    category: 'Creators',
    description:
      'Respond to Instagram story replies that mention a launch. Record interest when someone answers yes.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'story', channel: 'instagram', keyword: 'launch', match: 'contains' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        { text: 'Would you like us to put your name on the early access list? Reply YES to join.' },
        1,
        0,
        'wait',
      ],
      ['wait', 'wait', { variable: 'choice', seconds: 7200 }, 2, 0, { reply: 'check' }],
      ['check', 'condition', { field: 'choice', op: 'eq', value: 'yes' }, 3, 0, { yes: 'tag', no: 'done' }],
      ['tag', 'tag', { tag: 'Early access' }, 4, -0.5, 'confirm'],
      ['done', 'end', {}, 4, 0.5],
      ['confirm', 'message', { text: 'You’re on the early access list. Thanks for joining!' }, 5, -0.5]
    ),
  },
  {
    id: 'intake',
    name: 'Client intake',
    category: 'Agencies',
    description: 'Tag new form submissions, score leads with a phone number and update the pipeline stage.',
    graph: build(
      ['start', 'trigger', { event: 'form' }, 0, 0, 'tag'],
      ['tag', 'tag', { tag: 'Form enquiry' }, 1, 0, 'check'],
      [
        'check',
        'condition',
        { field: 'contact.phone', op: 'exists', value: '' },
        2,
        0,
        { yes: 'score', no: 'enrich' },
      ],
      ['score', 'score', { amount: 10 }, 3, -0.5, 'stage'],
      ['enrich', 'tag', { tag: 'Missing phone' }, 3, 0.5],
      ['stage', 'update', { field: 'stage', value: 'Qualified' }, 4, -0.5]
    ),
  },
  {
    id: 'split',
    name: 'Welcome experiment',
    category: 'Agencies',
    description: 'Compare two Telegram welcome messages with a 50/50 split and tag contacts by variant.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'keyword', channel: 'telegram', keyword: '/start', match: 'starts' },
        0,
        0,
        'split',
      ],
      ['split', 'split', { percent: 50, sticky: true }, 1, 0, { a: 'tag_a', b: 'tag_b' }],
      ['tag_a', 'tag', { tag: 'Welcome A' }, 2, -0.5, 'a'],
      ['tag_b', 'tag', { tag: 'Welcome B' }, 2, 0.5, 'b'],
      ['a', 'message', { text: 'Welcome! Tell us about the project you’re working on.' }, 3, -0.5],
      [
        'b',
        'message',
        { text: 'What would help you most today?', buttons: ['Project estimate', 'Talk to the team'] },
        3,
        0.5,
      ]
    ),
  },
  {
    id: 'returns',
    name: 'Return requests',
    category: 'Ecommerce',
    description: 'Ask web shoppers for an order reference, add an internal note and hand off to returns.',
    graph: build(
      [
        'start',
        'trigger',
        { event: 'keyword', channel: 'webchat', keyword: 'return,exchange', match: 'contains' },
        0,
        0,
        'ask',
      ],
      [
        'ask',
        'message',
        {
          text: 'Please send your order number so the returns team can help you. Leave out payment details.',
        },
        1,
        0,
        'wait',
      ],
      ['wait', 'wait', { variable: 'order', seconds: 3600 }, 2, 0, { reply: 'note' }],
      ['note', 'notify', { text: 'Review return request for order {{order}}.' }, 3, 0, 'handoff'],
      ['handoff', 'assign', { team: 'Returns', human: true }, 4, 0]
    ),
  },
  {
    id: 'ig-reel-lead-magnet',
    name: 'Reel checklist delivery',
    category: 'Creators',
    description:
      'Turn Instagram Reel comments into email leads, save their address, add points and deliver the checklist.',
    graph: build(
      ['start', 'trigger', { event: 'comment', channel: 'instagram', keyword: 'CHECKLIST', match: 'contains' }, 0, 0, 'dm'],
      ['dm', 'message', { label: 'Private reply', text: 'Want the free Reel checklist? Reply with your best email address and I will send it right here.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'email_reply', seconds: 86400 }, 2, 0, { reply: 'save_email', timeout: 'end_no' }],
      ['end_no', 'end', { label: 'No reply' }, 3, 0.5],
      ['save_email', 'update', { field: 'fields.lead_email', value: '{{email_reply}}' }, 3, -0.5, 'tag'],
      ['tag', 'tag', { tag: 'Reel checklist' }, 4, -0.5, 'score'],
      ['score', 'score', { amount: 15 }, 5, -0.5, 'send'],
      ['send', 'message', { text: 'Got it! Here is your Reel checklist: 1) Hook in 2s 2) Clear proof 3) Single call to action.' }, 6, -0.5]
    ),
  },
  {
    id: 'ig-mention-thankyou',
    name: 'Story mention VIP thank-you',
    category: 'Creators',
    description: 'Thank followers who mention you in an Instagram Story, tag them as advocates and offer a tip.',
    graph: build(
      ['start', 'trigger', { event: 'mention', channel: 'instagram' }, 0, 0, 'tag'],
      ['tag', 'tag', { tag: 'Story advocate' }, 1, 0, 'score'],
      ['score', 'score', { amount: 20 }, 2, 0, 'thanks'],
      ['thanks', 'message', { text: 'Thank you so much for sharing our story! Reply PERK if you would like a community bonus.' }, 3, 0, 'wait'],
      ['wait', 'wait', { variable: 'perk_reply', seconds: 43200 }, 4, 0, { reply: 'check' }],
      ['check', 'condition', { field: 'perk_reply', op: 'contains', value: 'perk' }, 5, 0, { yes: 'send_perk', no: 'done' }],
      ['send_perk', 'message', { text: 'Here’s a story tip. Pair a behind-the-scenes clip with one short question that invites a reply.' }, 6, -0.5],
      ['done', 'end', {}, 6, 0.5]
    ),
  },
  {
    id: 'ig-dm-pricing-intent',
    name: 'Instagram pricing intent router',
    category: 'Creators',
    description: 'Detect pricing questions in Instagram DMs using intent matching and route creators or brands.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'instagram', keyword: 'how much cost, pricing rates, sponsorship fee', match: 'intent' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Are you inquiring for a personal coaching spot or a brand partnership?', quickReplies: ['Coaching', 'Brand deal'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'track', seconds: 21600 }, 2, 0, { reply: 'branch' }],
      ['branch', 'condition', { field: 'track', op: 'contains', value: 'brand' }, 3, 0, { yes: 'brand', no: 'coaching' }],
      ['brand', 'assign', { team: 'Partnerships', human: true }, 4, -0.5],
      ['coaching', 'message', { text: 'Our 1:1 coaching cohorts open monthly. Reply JOIN to get the syllabus.' }, 4, 0.5]
    ),
  },
  {
    id: 'ig-ad-welcome',
    name: 'Click-to-IG Ad qualifier',
    category: 'Creators',
    description: 'Greet prospects arriving from an Instagram ad referral, capture their objective and tag by interest.',
    graph: build(
      ['start', 'trigger', { event: 'referral', channel: 'instagram' }, 0, 0, 'welcome'],
      ['welcome', 'message', { text: 'Welcome! What caught your eye in the video?', quickReplies: ['Templates', '1:1 Audit', 'Community'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'ad_goal', seconds: 14400 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.ad_interest', value: '{{ad_goal}}' }, 3, 0, 'tag'],
      ['tag', 'tag', { tag: 'IG Ad Lead' }, 4, 0, 'reply'],
      ['reply', 'message', { text: 'Awesome — we noted {{ad_goal}} and will tailor recommendations for you.' }, 5, 0]
    ),
  },
  {
    id: 'ig-course-waitlist',
    name: 'Course launch segmenter',
    category: 'Creators',
    description: 'Turn COURSE comments into a segmented waitlist separating beginners from experienced builders.',
    graph: build(
      ['start', 'trigger', { event: 'comment', channel: 'instagram', keyword: 'COURSE', match: 'contains' }, 0, 0, 'priv'],
      ['priv', 'message', { label: 'Private reply', text: 'Thanks for your interest in the course! Reply BEGINNER or PRO so we send the right preview.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'level', seconds: 86400 }, 2, 0, { reply: 'check' }],
      ['check', 'condition', { field: 'level', op: 'contains', value: 'pro' }, 3, 0, { yes: 'tag_pro', no: 'tag_beg' }],
      ['tag_pro', 'tag', { tag: 'Course Pro' }, 4, -0.5, 'msg_pro'],
      ['tag_beg', 'tag', { tag: 'Course Beginner' }, 4, 0.5, 'msg_beg'],
      ['msg_pro', 'message', { text: 'You are on the Pro track waitlist — advanced workshops included.' }, 5, -0.5],
      ['msg_beg', 'message', { text: 'You are on the Foundations waitlist — we start from step one.' }, 5, 0.5]
    ),
  },
  {
    id: 'fb-replay-dm',
    name: 'Facebook workshop replay request',
    category: 'Creators',
    description: 'Route workshop replay requests to the event team in Messenger when someone comments REPLAY on your Facebook Page post.',
    graph: build(
      ['start', 'trigger', { event: 'comment', channel: 'messenger', keyword: 'REPLAY', match: 'contains' }, 0, 0, 'priv'],
      ['priv', 'message', { text: 'Would you like our team to send you the workshop replay and notes? Reply YES to request them here.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'want_notes', seconds: 43200 }, 2, 0, { reply: 'confirm', timeout: 'stop' }],
      ['confirm', 'condition', { field: 'want_notes', op: 'eq', value: 'yes' }, 3, -0.5, { yes: 'tag', no: 'stop' }],
      ['stop', 'end', {}, 4, 0.5],
      ['tag', 'tag', { tag: 'Workshop replay' }, 4, -0.5, 'route'],
      ['route', 'assign', { team: 'Events', human: true }, 5, -0.5]
    ),
  },
  {
    id: 'wa-order-status',
    name: 'WhatsApp order lookup',
    category: 'Ecommerce',
    description: 'Ask WhatsApp shoppers for an order number, log an internal note and escalate to fulfillment.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'whatsapp', keyword: 'order,tracking,where is my', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Happy to check your shipment! Please reply with your order number (for example #1042).' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'order_no', seconds: 7200 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.last_order', value: '{{order_no}}' }, 3, 0, 'note'],
      ['note', 'notify', { text: 'Customer requested WhatsApp tracking update for order {{order_no}}.' }, 4, 0, 'assign'],
      ['assign', 'assign', { team: 'Fulfillment', human: true }, 5, 0]
    ),
  },
  {
    id: 'wa-back-in-stock',
    name: 'WhatsApp restock alert signup',
    category: 'Ecommerce',
    description: 'Capture product SKU interest on WhatsApp, tag the shopper and record preference for inventory teams.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'whatsapp', keyword: 'restock,sold out', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Which item and size are you waiting for?' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'sku', seconds: 14400 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.restock_item', value: '{{sku}}' }, 3, 0, 'tag'],
      ['tag', 'tag', { tag: 'Restock waitlist' }, 4, 0, 'score'],
      ['score', 'score', { amount: 10 }, 5, 0, 'done'],
      ['done', 'message', { text: 'Noted {{sku}}! Our team will update you once inventory arrives (subject to opt-in).' }, 6, 0]
    ),
  },
  {
    id: 'sms-vip-drop',
    name: 'SMS VIP drop preferences',
    category: 'Ecommerce',
    description: 'Respond to SMS keyword VIP, capture shopper style preference and tag for upcoming collections.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'sms', keyword: 'VIP', match: 'exact' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Welcome to early access! Reply MENS, WOMENS or HOME for tailored updates. Reply STOP to opt out.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'dept', seconds: 14400 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.department', value: '{{dept}}' }, 3, 0, 'tag'],
      ['tag', 'tag', { tag: 'SMS VIP' }, 4, 0, 'confirm'],
      ['confirm', 'message', { text: 'Saved your {{dept}} preference. Thanks for joining!' }, 5, 0]
    ),
  },
  {
    id: 'email-quote-followup',
    name: 'Email quote triage',
    category: 'Ecommerce',
    description: 'Extract project details from inbound quote emails, score the lead and notify the sales desk.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'email', keyword: 'quote,wholesale,bulk', match: 'contains' }, 0, 0, 'extract'],
      ['extract', 'ai', { task: 'extract', text: '{{text}}', variable: 'lead_info' }, 1, 0, 'tag'],
      ['tag', 'tag', { tag: 'Wholesale inquiry' }, 2, 0, 'score'],
      ['score', 'score', { amount: 25 }, 3, 0, 'note'],
      ['note', 'notify', { text: 'Inbound quote email triaged. Extracted data: {{lead_info}}' }, 4, 0, 'assign'],
      ['assign', 'assign', { team: 'Sales', human: true }, 5, 0]
    ),
  },
  {
    id: 'messenger-ad-discount',
    name: 'Messenger ad shopping preferences',
    category: 'Ecommerce',
    description: 'Welcome shoppers from a Facebook Ad referral, ask their category and route offer questions to the shop team.',
    graph: build(
      ['start', 'trigger', { event: 'referral', channel: 'messenger' }, 0, 0, 'greet'],
      ['greet', 'message', { text: 'Thanks for tapping our offer! What are you shopping for today?', quickReplies: ['Skincare', 'Bundles', 'Gifts'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'cat', seconds: 10800 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.shop_category', value: '{{cat}}' }, 3, 0, 'tag'],
      ['tag', 'tag', { tag: 'Messenger Ad' }, 4, 0, 'code'],
      ['code', 'message', { text: 'Thanks! What would you like to know about {{cat}}?' }, 5, 0, 'route'],
      ['route', 'assign', { team: 'Retail', human: true }, 6, 0]
    ),
  },
  {
    id: 'line-product-quiz',
    name: 'LINE guided product quiz',
    category: 'Ecommerce',
    description: 'Run a two-branch recommendation quiz over LINE quick replies and save the customer profile.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'line', keyword: 'quiz,recommend', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Choose your top priority today:', quickReplies: ['Hydration', 'Brightening'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'skin_goal', seconds: 7200 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.skin_goal', value: '{{skin_goal}}' }, 3, 0, 'cond'],
      ['cond', 'condition', { field: 'skin_goal', op: 'contains', value: 'Hydration' }, 4, 0, { yes: 'hyd', no: 'bri' }],
      ['hyd', 'message', { text: 'We recommend our Daily Barrier Serum paired with Gel Moisturizer.' }, 5, -0.5],
      ['bri', 'message', { text: 'Try our Vitamin C Essence followed by SPF 50 Fluid.' }, 5, 0.5]
    ),
  },
  {
    id: 'webhook-crm-sync',
    name: 'Webhook high-value deal router',
    category: 'Agencies',
    description: 'React to inbound CRM deal webhooks, branch on deal size and promote enterprise leads automatically.',
    graph: build(
      ['start', 'trigger', { event: 'webhook', source: 'deal_created' }, 0, 0, 'check'],
      ['check', 'condition', { field: 'meta.total', op: 'gt', value: '1000' }, 1, 0, { yes: 'vip_tag', no: 'std_tag' }],
      ['vip_tag', 'tag', { tag: 'Enterprise Deal' }, 2, -0.5, 'vip_score'],
      ['std_tag', 'tag', { tag: 'Standard Deal' }, 2, 0.5, 'std_score'],
      ['vip_score', 'score', { amount: 50 }, 3, -0.5, 'stage'],
      ['std_score', 'score', { amount: 10 }, 3, 0.5],
      ['stage', 'update', { field: 'stage', value: 'Qualified' }, 4, -0.5]
    ),
  },
  {
    id: 'schedule-renewal-nudge',
    name: 'Scheduled email renewal check-in',
    category: 'Agencies',
    description: 'Send a scheduled email check-in to contacts tagged Renewal Due with recorded permission.',
    graph: build(
      ['start', 'trigger', { event: 'schedule', channel: 'email', tag: 'Renewal Due', at: '2027-01-15T09:00:00Z' }, 0, 0, 'send'],
      ['send', 'message', { text: 'Hi {{name}}, your renewal window is coming up next month. Reply here if you would like to review your plan.' }, 1, 0, 'tag'],
      ['tag', 'tag', { tag: 'Renewal Contacted' }, 2, 0]
    ),
  },
  {
    id: 'telegram-onboarding',
    name: 'Telegram client onboarding',
    category: 'Agencies',
    description: 'Onboard agency clients via Telegram /onboard with inline buttons, service capture and account assignment.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'telegram', keyword: '/onboard', match: 'starts' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Welcome! Which service are we launching together?', buttons: ['Paid Social', 'Automation', 'Full Retainer'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'service', seconds: 43200 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.service_line', value: '{{service}}' }, 3, 0, 'tag'],
      ['tag', 'tag', { tag: 'Onboarding' }, 4, 0, 'assign'],
      ['assign', 'assign', { team: 'Account Managers', human: true }, 5, 0]
    ),
  },
  {
    id: 'viber-vip-concierge',
    name: 'Viber VIP concierge intake',
    category: 'Agencies',
    description: 'Capture VIP client inquiries on Viber, tag their account and route directly to the concierge desk.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'viber', keyword: 'concierge,vip', match: 'contains' }, 0, 0, 'greet'],
      ['greet', 'message', { text: 'Welcome to VIP Concierge. Please describe your request and preferred callback window.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'vip_request', seconds: 14400 }, 2, 0, { reply: 'tag' }],
      ['tag', 'tag', { tag: 'Viber VIP' }, 3, 0, 'note'],
      ['note', 'notify', { text: 'Viber VIP request: {{vip_request}}' }, 4, 0, 'assign'],
      ['assign', 'assign', { team: 'Concierge', human: true }, 5, 0]
    ),
  },
  {
    id: 'contact-score-escalate',
    name: 'Hot lead score promotion',
    category: 'Agencies',
    description: 'Automatically promote contacts to Hot Lead when their score exceeds 50 on any CRM profile update.',
    graph: build(
      ['start', 'trigger', { event: 'contact' }, 0, 0, 'check'],
      ['check', 'condition', { field: 'contact.score', op: 'gt', value: '50' }, 1, 0, { yes: 'promote', no: 'done' }],
      ['promote', 'update', { field: 'stage', value: 'Hot Lead' }, 2, -0.5, 'tag'],
      ['tag', 'tag', { tag: 'Sales Ready' }, 3, -0.5],
      ['done', 'end', {}, 2, 0.5]
    ),
  },
  {
    id: 'agency-approval-gate',
    name: 'Approved VIP discount workflow',
    category: 'Agencies',
    description: 'Require manager approval before sending a custom discount code over web chat.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'webchat', keyword: 'discount,enterprise deal', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Tell us your estimated team size and our manager will review a custom rate.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'team_size', seconds: 7200 }, 2, 0, { reply: 'approve' }],
      ['approve', 'approval', { prompt: 'Approve custom discount for team size {{team_size}}?', team: 'Sales' }, 3, 0, { approved: 'send_yes', rejected: 'send_no' }],
      ['send_yes', 'message', { text: 'Good news — your custom enterprise offer has been approved! Our team will share the proposal.' }, 4, -0.5],
      ['send_no', 'message', { text: 'Thank you for reaching out. Our standard plans are the best fit for your team size.' }, 4, 0.5]
    ),
  },
  {
    id: 'wa-clinic-triage',
    name: 'WhatsApp clinic pre-screening',
    category: 'Services',
    description: 'Triage appointment type with WhatsApp reply buttons and hand off safely to clinic staff.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'whatsapp', keyword: 'consult,appointment', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Which visit type do you need?', quickReplies: ['New patient', 'Follow-up', 'Lab results'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'visit_type', seconds: 14400 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.visit_type', value: '{{visit_type}}' }, 3, 0, 'note'],
      ['note', 'notify', { text: 'WhatsApp triage selected: {{visit_type}}. Confirm scheduling manually.' }, 4, 0, 'handoff'],
      ['handoff', 'assign', { team: 'Clinic Desk', human: true }, 5, 0]
    ),
  },
  {
    id: 'webchat-demo-qualifier',
    name: 'Web chat SaaS demo qualifier',
    category: 'Services',
    description: 'Qualify website visitors asking for a demo, save their team size and route enterprise buyers.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'webchat', keyword: 'demo,trial,walkthrough', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'How many teammates will use the platform? Reply with 1-10, 11-50, or 50+.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'seats', seconds: 3600 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.team_seats', value: '{{seats}}' }, 3, 0, 'check'],
      ['check', 'condition', { field: 'seats', op: 'eq', value: '50+' }, 4, 0, { yes: 'ent', no: 'self' }],
      ['ent', 'assign', { team: 'Enterprise Sales', human: true }, 5, -0.5],
      ['self', 'message', { text: 'You can start a self-serve walkthrough right away, or reply here with any questions.' }, 5, 0.5]
    ),
  },
  {
    id: 'sms-appointment-confirm',
    name: 'SMS appointment confirmation',
    category: 'Services',
    description: 'Record CONFIRM or RESCHEDULE replies for the booking team to verify against the calendar.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'sms', keyword: 'confirm,reschedule', match: 'exact' }, 0, 0, 'branch'],
      ['branch', 'condition', { field: 'text', op: 'contains', value: 'confirm' }, 1, 0, { yes: 'tag_ok', no: 'assign_resched' }],
      ['tag_ok', 'tag', { tag: 'Confirmation requested' }, 2, -0.5, 'ack'],
      ['ack', 'message', { text: 'We received your confirmation request. Our team will check the booking.' }, 3, -0.5, 'assign_resched'],
      ['assign_resched', 'assign', { team: 'Scheduling', human: true }, 4, 0]
    ),
  },
  {
    id: 'line-salon-booking',
    name: 'LINE salon booking assistant',
    category: 'Services',
    description: 'Collect service type on LINE and hand off to front desk for confirmation.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'line', keyword: 'book,salon,cut', match: 'contains' }, 0, 0, 'svc'],
      ['svc', 'message', { text: 'Which service would you like to book?', quickReplies: ['Haircut', 'Color', 'Treatment'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'service', seconds: 14400 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.salon_service', value: '{{service}}' }, 3, 0, 'reply'],
      ['reply', 'message', { text: 'Thanks! We noted {{service}} and our front desk will confirm an open slot shortly.' }, 4, 0, 'assign'],
      ['assign', 'assign', { team: 'Front Desk', human: true }, 5, 0]
    ),
  },
  {
    id: 'telegram-bug-report',
    name: 'Telegram issue intake & routing',
    category: 'Services',
    description: 'Gather structured bug report details in Telegram, attach an internal note and escalate to Engineering.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'telegram', keyword: 'bug,broken,issue', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Sorry you ran into trouble! Please describe what happened and which screen you were on.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'bug_desc', seconds: 7200 }, 2, 0, { reply: 'tag' }],
      ['tag', 'tag', { tag: 'Bug Report' }, 3, 0, 'note'],
      ['note', 'notify', { text: 'Telegram bug report: {{bug_desc}}' }, 4, 0, 'assign'],
      ['assign', 'assign', { team: 'Engineering', human: true }, 5, 0]
    ),
  },
  {
    id: 'email-support-triage',
    name: 'Email urgent incident escalation',
    category: 'Services',
    description: 'Inspect inbound support emails for outage keywords, route urgent cases immediately or send acknowledgment.',
    graph: build(
      ['start', 'trigger', { event: 'message', channel: 'email' }, 0, 0, 'urgent'],
      ['urgent', 'condition', { field: 'text', op: 'contains', value: 'outage' }, 1, 0, { yes: 'note_esc', no: 'ack' }],
      ['note_esc', 'notify', { text: 'Urgent outage email detected: {{text}}' }, 2, -0.5, 'escalate'],
      ['escalate', 'assign', { team: 'Escalations', human: true }, 3, -0.5],
      ['ack', 'message', { text: 'Thanks for emailing support! We received your request and will reply within one business day.' }, 2, 0.5]
    ),
  },
  {
    id: 'ig-brand-brief',
    name: 'Brand partnership brief',
    category: 'Creators',
    description: 'Collect the campaign, deliverables and deadline in an Instagram DM, then route the brief for review.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'instagram', keyword: 'media kit, brand collaboration, paid partnership', match: 'intent' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Thanks for thinking of us. What brand, deliverables and launch date do you have in mind?' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'brief', seconds: 86400 }, 2, 0, { reply: 'save' }],
      ['save', 'update', { field: 'fields.brand_brief', value: '{{brief}}' }, 3, 0, 'tag'],
      ['tag', 'tag', { tag: 'Brand enquiry' }, 4, 0, 'review'],
      ['review', 'notify', { text: 'Check brand fit, rights and availability before quoting. Brief from the sender — {{brief}}' }, 5, 0, 'route'],
      ['route', 'assign', { team: 'Partnerships', human: true }, 6, 0]
    ),
  },
  {
    id: 'ig-newsletter',
    name: 'Newsletter sample by topic',
    category: 'Creators',
    description: 'Offer a sample tip by DM after a DIGEST comment and record the chosen topic without subscribing anyone.',
    graph: build(
      ['start', 'trigger', { event: 'comment', channel: 'instagram', keyword: 'DIGEST', match: 'exact' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'For a sample from our newsletter, reply PHOTO or VIDEO. This only requests one tip.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'topic', seconds: 43200 }, 2, 0, { reply: 'photo' }],
      ['photo', 'condition', { field: 'topic', op: 'eq', value: 'photo' }, 3, 0, { yes: 'crop', no: 'video' }],
      ['video', 'condition', { field: 'topic', op: 'eq', value: 'video' }, 4, 0.5, { yes: 'cut', no: 'end' }],
      ['end', 'end', {}, 5, 1],
      ['crop', 'message', { text: 'Before taking a photo, check each corner of the frame. Move closer to remove distracting details.' }, 4, -0.5, 'save'],
      ['cut', 'message', { text: 'Record the same action from two angles. Cut between them in the middle of the movement for a smooth transition.' }, 5, 0, 'save'],
      ['save', 'update', { field: 'fields.digest_topic', value: '{{topic}}' }, 6, 0]
    ),
  },
  {
    id: 'ig-affiliate',
    name: 'Affiliate application review',
    category: 'Creators',
    description: 'Invite a channel description, require team review and record only shortlisted applications.',
    graph: build(
      ['start', 'trigger', { event: 'story', channel: 'instagram', keyword: 'AFFILIATE', match: 'exact' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Where would you share our products, and who follows your work?' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'audience', seconds: 21600 }, 2, 0, { reply: 'review' }],
      ['review', 'approval', { prompt: 'Shortlist this application for a conversation? Applicant description — {{audience}}', team: 'Partnerships' }, 3, 0, { approved: 'shortlist', rejected: 'done' }],
      ['shortlist', 'tag', { tag: 'Affiliate shortlist' }, 4, -0.5, 'route'],
      ['done', 'end', {}, 4, 0.5],
      ['route', 'assign', { team: 'Partnerships', human: true }, 5, -0.5]
    ),
  },
  {
    id: 'fb-stockist',
    name: 'Local stockist enquiry',
    category: 'Ecommerce',
    description: 'Ask Page commenters for a town in private and pass the stockist enquiry to retail staff.',
    graph: build(
      ['start', 'trigger', { event: 'comment', channel: 'messenger', keyword: 'stockist, local store', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Which town or city should we check for a nearby stockist? Please leave out your street address.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'town', seconds: 86400 }, 2, 0, { reply: 'note' }],
      ['note', 'notify', { text: 'Check current retail partners near {{town}} and confirm stock directly.' }, 3, 0, 'route'],
      ['route', 'assign', { team: 'Retail', human: true }, 4, 0]
    ),
  },
  {
    id: 'wa-fit',
    name: 'Size and fit advice',
    category: 'Ecommerce',
    description: 'Help shoppers compare garment measurements or ask a stylist to check a particular item.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'whatsapp', keyword: 'size guide, sizing, fit advice', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Would you like measuring tips or advice on a specific item?', quickReplies: ['Measuring tips', 'Ask a stylist'] }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'fit', seconds: 3600 }, 2, 0, { reply: 'tips' }],
      ['tips', 'condition', { field: 'fit', op: 'eq', value: 'Measuring tips' }, 3, 0, { yes: 'measure', no: 'route' }],
      ['measure', 'message', { text: 'Lay a favourite garment flat. Measure the width and length without stretching it, then compare with the item’s garment measurements.' }, 4, -0.5],
      ['route', 'assign', { team: 'Styling', human: true }, 4, 0.5]
    ),
  },
  {
    id: 'webchat-renewal',
    name: 'Renewal support',
    category: 'Services',
    description: 'Separate requests to stop a renewal from plan questions and flag them for manual review.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'webchat', keyword: 'renewal, renew my plan', match: 'contains' }, 0, 0, 'check'],
      ['check', 'condition', { field: 'text', op: 'contains', value: 'cancel' }, 1, 0, { yes: 'note', no: 'ask' }],
      ['note', 'notify', { text: 'Review the customer’s cancellation request. Verify account ownership before making changes.' }, 2, -0.5, 'route'],
      ['ask', 'message', { text: 'What would you like to know about your next renewal? Please keep billing details private.' }, 2, 0.5, 'route'],
      ['route', 'assign', { team: 'Subscriptions', human: true }, 3, 0]
    ),
  },
  {
    id: 'webchat-access',
    name: 'Accessible service request',
    category: 'Services',
    description: 'Let visitors request an alternative format and route the conversation without adding sensitive profile tags.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'webchat', keyword: 'alternative format, large print, accessibility', match: 'contains' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Which resource and format would help? You can skip this question. We do not need personal or medical details.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'format_request', seconds: 180 }, 2, 0, { reply: 'note', timeout: 'route' }],
      ['note', 'notify', { text: 'Check availability of the requested format — {{format_request}}' }, 3, -0.5, 'route'],
      ['route', 'assign', { team: 'Customer Care', human: true }, 4, 0]
    ),
  },
  {
    id: 'tg-review',
    name: 'Creative review queue',
    category: 'Agencies',
    description: 'Gather client feedback by Telegram and distinguish copy revisions from design requests.',
    graph: build(
      ['start', 'trigger', { event: 'keyword', channel: 'telegram', keyword: '/review', match: 'starts' }, 0, 0, 'ask'],
      ['ask', 'message', { text: 'Which draft needs work? Include COPY for text edits or DESIGN for visual changes, then describe the revision.' }, 1, 0, 'wait'],
      ['wait', 'wait', { variable: 'feedback', seconds: 43200 }, 2, 0, { reply: 'check' }],
      ['check', 'condition', { field: 'feedback', op: 'contains', value: 'COPY' }, 3, 0, { yes: 'copy', no: 'design' }],
      ['copy', 'assign', { team: 'Editorial', human: true }, 4, -0.5],
      ['design', 'condition', { field: 'feedback', op: 'contains', value: 'DESIGN' }, 4, 0.5, { yes: 'visual', no: 'account' }],
      ['visual', 'assign', { team: 'Design', human: true }, 5, 0],
      ['account', 'assign', { team: 'Account Managers', human: true }, 5, 1]
    ),
  },
]
