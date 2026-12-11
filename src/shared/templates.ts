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
]
