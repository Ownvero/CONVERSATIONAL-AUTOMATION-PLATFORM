import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inBusinessHours, nextBusinessOpening, nextOccurrence } from '../src/shared/workflow-time'
import { validateGraph, simulate } from '../src/shared/graph'
import { compileGuidedAutomation } from '../src/shared/guided'
import { quickGraph } from '../src/shared/templates'
import { privateReply } from '../src/ui/editor-state'

test('business hours support narrow windows, overnight work and DST gaps without early delivery', () => {
  const hours = { timezone: 'Europe/London', days: [1], start: '09:07', end: '09:08' }
  const after = new Date('2026-12-14T09:08:30Z')
  assert.equal(nextBusinessOpening(hours, after).toISOString(), '2026-12-21T09:07:00.000Z')
  const night = { ...hours, start: '22:00', end: '02:00' }
  assert.ok(inBusinessHours(night, new Date('2026-12-15T01:30:00Z')))
  assert.equal(inBusinessHours(night, new Date('2026-12-15T02:00:00Z')), false)
  const missing = { ...hours, days: [0], start: '01:15', end: '01:16' }
  assert.equal(
    nextBusinessOpening(missing, new Date('2026-03-29T00:00:00Z')).toISOString(),
    '2026-04-05T00:15:00.000Z'
  )
  assert.equal(
    nextBusinessOpening({ ...missing, end: '03:00' }, new Date('2026-03-29T00:00:00Z')).toISOString(),
    '2026-03-29T01:00:00.000Z'
  )
})
test('recurring schedules retain UTC and month anchors across short months, leap years and missed runs', () => {
  const first = new Date('2028-01-31T09:30:00Z')
  const feb = nextOccurrence(first, 'monthly', first)!
  assert.equal(feb.toISOString(), '2028-02-29T09:30:00.000Z')
  assert.equal(nextOccurrence(first, 'monthly', feb)?.toISOString(), '2028-03-31T09:30:00.000Z')
  assert.equal(
    nextOccurrence(first, 'monthly', new Date('2029-02-01'))?.toISOString(),
    '2029-02-28T09:30:00.000Z'
  )
  assert.equal(
    nextOccurrence(first, 'weekly', new Date('2028-02-09'))?.toISOString(),
    '2028-02-14T09:30:00.000Z'
  )
  assert.equal(
    nextOccurrence(first, 'daily', new Date('2028-02-09'))?.toISOString(),
    '2028-02-09T09:30:00.000Z'
  )
  assert.equal(nextOccurrence(first, 'none', new Date('2028-02-09')), null)
})
test('secondary entry points use the same channel restrictions and one-private-reply checks', () => {
  const graph = quickGraph('instagram', 'hello', 'Hi!')
  graph.nodes[0].data.secondaryTriggers = [{ event: 'comment', keyword: 'guide' }]
  assert.ok(privateReply(graph, 'answer'))
  graph.nodes[1].data.buttons = ['Next']
  assert.match(validateGraph(graph)[0].message, /text-only/)
  delete graph.nodes[1].data.buttons
  graph.nodes[0].data.channel = 'whatsapp'
  assert.match(validateGraph(graph)[0].message, /Comment triggers/)
  graph.nodes[0].data.secondaryTriggers = [{ event: 'keyword' }]
  assert.match(validateGraph(graph)[0].message, /keyword/)
})
test('guided capture waits before delivering links, ignores irrelevant media restrictions and rejects credentialed links', () => {
  const request = {
    name: 'Capture',
    goal: 'lead_capture_dm' as const,
    keywords: 'start',
    openingMessage: 'Your goal?',
    linkUrl: 'https://example.test/guide',
    mediaId: '123',
  }
  const { graph } = compileGuidedAutomation(request)
  assert.equal(graph.nodes[0].data.source, undefined)
  const timeout = simulate(graph, { text: 'start', replies: [''] })
  assert.equal(
    timeout.steps.some((step) => step.detail.includes(request.linkUrl)),
    false
  )
  const reply = simulate(graph, { text: 'start', replies: ['Reach'] })
  assert.equal(reply.steps.filter((step) => step.detail.includes(request.linkUrl)).length, 1)
  assert.throws(
    () => compileGuidedAutomation({ ...request, linkUrl: 'https://name:secret@example.test/guide' }),
    /HTTPS/
  )
})

test('simulation advances an injected clock through business-day delays before testing the condition', () => {
  const draft = quickGraph('webchat', 'hi', 'Hello')
  draft.nodes[1].type = 'delay'
  draft.nodes[1].data = {
    seconds: 120,
    businessHours: { timezone: 'UTC', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' },
  }
  draft.nodes.push({
    id: 'open',
    type: 'condition',
    position: { x: 0, y: 360 },
    data: { field: 'text', op: 'business_hours', value: '09:00-09:05@UTC' },
  })
  draft.edges.push({ id: 'after', source: 'answer', target: 'open' })
  for (const port of ['yes', 'no']) {
    draft.nodes.push({ id: port, type: 'end', position: { x: 0, y: 540 }, data: {} })
    draft.edges.push({ id: port, source: 'open', sourceHandle: port, target: port })
  }
  assert.deepEqual(validateGraph(draft), [])
  assert.equal(
    simulate(draft, { text: 'hi', now: new Date('2026-12-11T16:59:00Z') }).steps.at(-1)?.nodeId,
    'yes'
  )
  draft.nodes[2].data.value = '25:00-27:30@UTC'
  assert.match(validateGraph(draft)[0].message, /business hours/)
})
