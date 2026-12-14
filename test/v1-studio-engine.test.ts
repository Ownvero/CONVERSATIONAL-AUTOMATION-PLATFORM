import test from 'node:test'
import assert from 'node:assert/strict'
import { templates } from '../src/shared/templates'
import {
  choose,
  graphWarnings,
  inBusinessHours,
  matches,
  nextBusinessOpening,
  simulate,
  validateGraph,
} from '../src/shared/graph'
import { compileGuidedAutomation, guidedGoals } from '../src/shared/guided'

test('template library provides at least 30 distinct, independently validated and simulated templates across channels', () => {
  assert.ok(templates.length >= 30, `Expected >= 30 templates, got ${templates.length}`)
  const ids = new Set(templates.map((t) => t.id))
  const names = new Set(templates.map((t) => t.name))
  assert.equal(ids.size, templates.length, 'Template IDs must be unique')
  assert.equal(names.size, templates.length, 'Template names must be unique')

  const coveredChannels = new Set<string>()
  for (const t of templates) {
    const errors = validateGraph(t.graph)
    assert.deepEqual(errors, [], `Template "${t.id}" has validation errors: ${JSON.stringify(errors)}`)
    const warnings = graphWarnings(t.graph)
    assert.deepEqual(warnings, [], `Template "${t.id}" has unresolved variable warnings: ${JSON.stringify(warnings)}`)

    const trigger = t.graph.nodes.find((n) => n.type === 'trigger')!
    coveredChannels.add(trigger.data.channel || trigger.data.event)

    // Deterministically simulate every template with sample trigger text and replies
    const sampleKeyword = (trigger.data.keyword || 'hello').split(',')[0].trim()
    const sim = simulate(t.graph, {
      text: sampleKeyword,
      replies: ['yes pro billing 50+ #1042 Hydration'],
      approvals: [true],
      contact: { id: 'c1', name: 'Ada Lovelace', email: 'ada@example.test', phone: '+447700900123', score: 65, tags: ['Renewal Due'], fields: {} },
    })
    assert.ok(sim.steps.length >= 2, `Template "${t.id}" should execute multiple steps`)
    assert.ok(
      sim.steps.every((s) => s.port !== 'error'),
      `Template "${t.id}" produced simulation error: ${JSON.stringify(sim.steps)}`
    )
  }

  for (const required of ['instagram', 'messenger', 'whatsapp', 'telegram', 'line', 'viber', 'email', 'sms', 'webchat']) {
    assert.ok(coveredChannels.has(required), `Expected template coverage for channel ${required}`)
  }
})

test('Guided Automation compiler produces valid graphs for all creator and business goals without opening the graph editor', () => {
  for (const goal of guidedGoals) {
    const built = compileGuidedAutomation({
      name: 'Guided ' + goal,
      goal,
      channel: 'whatsapp',
      keywords: 'GUIDE, INFO',
      matchMode: 'contains',
      mediaId: goal === 'instagram_comment_dm' ? '1799990001' : '',
      openingMessage: 'Thanks for reaching out! Tell us your goal.',
      linkUrl: 'https://example.com/resource',
      askFollowUp: goal === 'instagram_comment_dm' || goal === 'lead_capture_dm',
      followUpField: 'creator_goal',
      followUpMessage: 'Here is your guide link:',
      tag: 'Guided Lead',
      scoreDelta: 15,
      handoffTeam: goal === 'support_handoff' ? 'Support' : '',
    })
    assert.deepEqual(built.issues, [], `Guided goal ${goal} failed validation: ${JSON.stringify(built.issues)}`)
    assert.deepEqual(graphWarnings(built.graph), [])
    const sim = simulate(built.graph, { text: 'GUIDE', replies: ['Grow my audience'] })
    assert.ok(sim.steps.length >= 2)
    assert.ok(sim.steps.every((s) => s.port !== 'error'))
  }
})

test('graphWarnings detects unresolved variables while ignoring defined and built-in variables', () => {
  const g = compileGuidedAutomation({
    name: 'Warning check',
    goal: 'keyword_dm',
    channel: 'webchat',
    keywords: 'hi',
    openingMessage: 'Hello {{name}}, your code is {{missing_var}} and {{fields.city}}',
  }).graph
  const warnings = graphWarnings(g)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0].message, /missing_var/)
})

test('intent trigger matching, secondaryTriggers and business hours conditions evaluate deterministically', () => {
  assert.equal(
    matches(
      {
        event: 'keyword',
        channel: 'instagram',
        keyword: 'how much cost, pricing info',
        match: 'intent',
        secondaryTriggers: [{ event: 'comment', keyword: 'PRICE', match: 'contains' }],
      },
      { type: 'message', channel: 'instagram', text: 'Hey how much does coaching cost?' }
    ),
    true
  )
  assert.equal(
    matches(
      {
        event: 'keyword',
        channel: 'instagram',
        keyword: 'how much cost',
        match: 'intent',
        secondaryTriggers: [{ event: 'comment', keyword: 'PRICE', match: 'contains' }],
      },
      { type: 'comment', channel: 'instagram', text: 'PRICE please!' }
    ),
    true
  )

  const mondayNoonUtc = new Date('2026-12-14T12:00:00Z')
  const sundayNoonUtc = new Date('2026-12-13T12:00:00Z')
  const hours = { timezone: 'UTC', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' }
  assert.equal(inBusinessHours(hours, mondayNoonUtc), true)
  assert.equal(inBusinessHours(hours, sundayNoonUtc), false)
  const opening = nextBusinessOpening(hours, sundayNoonUtc)
  assert.equal(inBusinessHours(hours, opening), true)
  assert.ok(opening.getTime() > sundayNoonUtc.getTime())

  const condNode = {
    id: 'bh',
    type: 'condition' as const,
    position: { x: 0, y: 0 },
    data: { field: 'text', op: 'business_hours', value: '09:00-17:00@UTC' },
  }
  assert.equal(choose(condNode, {}, 'seed', mondayNoonUtc), 'yes')
  assert.equal(choose(condNode, {}, 'seed', sundayNoonUtc), 'no')
})
