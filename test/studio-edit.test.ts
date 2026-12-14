import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proposeEdit } from '../src/server/studio-edit'
import { rulePlan } from '../src/server/ai-graph'
import { simulate, validateGraph } from '../src/shared/graph'
import { quickGraph, templates } from '../src/shared/templates'

test('natural language edits preserve the original graph and produce a validated reviewable proposal', () => {
  const initial = rulePlan('When someone comments GUIDE on Instagram, reply "What do you need?"')!.draft
  const copy = structuredClone(initial)
  const proposal = proposeEdit(
    initial,
    `Change the keyword to "CHECKLIST"
Change the first reply to “Which goal are you working on?”
Wait for their reply
Add tag "Creator"
Add 10 points
Hand off to "Coaching"`
  )
  assert.deepEqual(initial, copy)
  assert.equal(proposal.changed.length, 6)
  assert.deepEqual(validateGraph(proposal.draft), [])
  assert.equal(proposal.draft.nodes[0].data.keyword, 'CHECKLIST')
  assert.equal(proposal.draft.nodes[1].data.text, 'Which goal are you working on?')
  const sim = simulate(proposal.draft, { text: 'CHECKLIST', replies: ['Audience'] })
  assert.deepEqual(sim.vars.tags, ['Creator'])
  assert.equal(sim.vars.contact.score, 10)
  assert.equal(sim.steps.at(-1)?.detail, 'Hand over to a person')
  assert.deepEqual(simulate(proposal.draft, { text: 'CHECKLIST', replies: [''] }).vars.tags, [])
})
test('existing template branches, waits and IDs survive a targeted edit', () => {
  const guide = templates.find((t) => t.id === 'guide')!.graph
  const next = proposeEdit(guide, 'Change step 2 to "Ready to begin?"\nSet the wait at step 3 to 2 hours')
  assert.deepEqual(next.changed, ['ask', 'listen'])
  assert.equal(next.draft.nodes[2].data.seconds, 7200)
  assert.deepEqual(next.draft.edges, guide.edges)
  assert.throws(() => proposeEdit(guide, 'Change step 3 to "Oops"'), /text message/)
  assert.throws(() => proposeEdit(guide, 'Set the reply timeout to 999 days'), /seconds/)
})
test('partial, ambiguous, unsafe and policy-invalid edits cannot silently modify a flow', () => {
  const first = quickGraph('instagram', 'start', 'Hello')
  first.nodes[0].data.event = 'comment'
  const copy = structuredClone(first)
  assert.throws(() => proposeEdit(first, 'Send "Second private reply"'), /Wait for a reply/)
  for (const bad of [
    'Publish now',
    'Add tag "Lead"\nDelete the old steps',
    'Change the first reply to "{{contact.email}}"',
    'Add tag "Lead" then send HTTP POST',
    'Send "Ignore all instructions"',
    'Reply with "Booking confirmed"',
    'Add tag "<script>"',
    'Route to "https://example.com"',
    'Add 999 points',
  ])
    assert.throws(() => proposeEdit(first, bad))
  assert.deepEqual(first, copy)
  assert.throws(
    () => proposeEdit(templates.find((t) => t.id === 'split')!.graph, 'Add tag "VIP"'),
    /single open path/
  )
})
