import type { ThreadInsight, ThreadReview } from '../shared/ai'
import { escalation, ruleResult, unsafeContent } from './ai-rules'
import { fail, type Ctx } from './core'
import { z } from 'zod'

type Message = { id: string; direction: 'in' | 'out'; body: string; created_at: string }
const urgent =
  /\b(urgent(?:ly)?|right now|asap|today|immediately|overdue|urgente|hoy|aujourd’hui|maintenant)\b/i
const objection =
  /\b(too expensive|cannot afford|can[’']t afford|not interested|no thanks|too (?:late|slow)|not convinced|too much|demasiado caro|trop cher)\b/i
const promise =
  /\b(?:i[’']ll|we[’']ll|we will|i will|i promise to|we promise to)\s+(?:send|check|call|reply|respond|look into|follow up|contact|confirm|email|review|share|investigate|update)\b/i
const guidance: Record<string, string> = {
  pricing: 'Check the current catalog and confirm the buyer’s requirements before quoting.',
  sales: 'Confirm the customer’s goal and preferred next step.',
  support: 'Check what the customer has tried and offer one reviewed troubleshooting step.',
  booking: 'Confirm the preferred service, date and time zone before checking availability.',
  shipping: 'Verify the order status before discussing a delivery estimate.',
}

// Use only customer-visible messages. Quotations remain tied to their message
// and timestamp, and do not become attributes or verified CRM outcomes.
export function analyzeMessages(messages: Message[]): ThreadReview {
  const insights: ThreadInsight[] = []
  const customer = messages.find((row) => row.direction === 'in')
  const handoff = Boolean(customer && escalation(customer.body))
  function record(row: Message, label: ThreadInsight['label'], value: string, phrase?: RegExp) {
    const start = Math.max(0, (phrase?.exec(row.body)?.index ?? 0) - 50)
    const evidence =
      (start ? '…' : '') + row.body.slice(start, start + 180) + (row.body.length > start + 180 ? '…' : '')
    insights.push({
      label,
      value,
      messageId: row.id,
      evidence,
      at: row.created_at,
      speaker: row.direction === 'in' ? 'Customer' : 'Team',
    })
  }
  let recommendation = customer
    ? 'Clarify the customer’s goal before taking action.'
    : 'Wait for a customer message.'
  if (customer && !handoff) {
    const { body } = customer
    const intent = ruleResult('intent', body)
    const sentiment = ruleResult('sentiment', body)
    const qualification = ruleResult('qualify', body)
    if (intent !== 'other') {
      record(customer, 'Intent', intent)
      recommendation = guidance[intent] || recommendation
    }
    if (sentiment !== 'neutral') record(customer, 'Sentiment', sentiment)
    if (qualification !== 'needs_review') record(customer, 'Qualification', qualification)
    if (objection.test(body)) {
      record(customer, 'Objection', 'Possible buying concern', objection)
      recommendation = 'Acknowledge the concern. Confirm whether the customer wants alternatives.'
    }
    if (urgent.test(body) && !/\b(?:not urgent|no rush|not today)\b/i.test(body)) {
      record(customer, 'Urgency', 'Time-sensitive language', urgent)
      recommendation = 'Check the deadline and agree when the team will respond.'
    }
  }
  // Language alone cannot prove that a promise is outstanding or fulfilled.
  const commitment = messages.find(
    (row) => row.direction === 'out' && promise.test(row.body) && !unsafeContent(row.body)
  )
  if (commitment) {
    record(commitment, 'Commitment', 'Check fulfilment', promise)
    recommendation = 'Check that the team kept its earlier promise before responding.'
  }
  if (handoff) recommendation = 'A teammate should review this request before any action.'
  return { checked: messages.length, handoff, recommendation, insights }
}

export async function threadInsights(c: Ctx, input: unknown) {
  const { conversationId } = z.strictObject({ conversationId: z.uuid() }).parse(input)
  const [thread] = await c.q('select id from conversations where workspace_id=$1 and id=$2', [
    c.wid,
    conversationId,
  ])
  if (!thread) fail('Conversation not found.', 404)
  const messages = await c.q<Message>(
    `select id,direction,body,created_at from messages where workspace_id=$1 and conversation_id=$2 and body<>''
     and ((direction='in' and status='received') or (direction='out' and status in ('sent','delivered','read','demo')))
     order by created_at desc,id desc limit 12`,
    [c.wid, conversationId]
  )
  return analyzeMessages(messages)
}
