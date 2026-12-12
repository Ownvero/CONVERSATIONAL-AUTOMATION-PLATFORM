import test from 'node:test'
import assert from 'node:assert/strict'
import { blankGraph, quickGraph, templates } from '../src/shared/templates'
import { simulate, validateGraph, graphSchema, type Graph } from '../src/shared/graph'
import {
  addBlock,
  arrange,
  connect,
  destination,
  entry,
  History,
  matchesSave,
  paste,
  privateReply,
  SaveQueue,
  selection,
  without,
  type Draft,
} from '../src/ui/editor-state'

test('all template graphs are valid, portable and have distinct IDs', () => {
  assert.deepEqual(
    new Set(templates.map((t) => t.category)),
    new Set(['Creators', 'Ecommerce', 'Agencies', 'Services'])
  )
  assert.equal(templates.length, new Set(templates.map((t) => t.id)).size)
  for (const template of templates) {
    assert.deepEqual(validateGraph(template.graph), [], template.name)
    assert.equal(graphSchema.safeParse(template.graph).success, true)
    const result = simulate(template.graph, { text: 'hello', replies: ['yes'], contact: { name: 'Sam' } })
    assert.ok(result.steps.length > 1)
    assert.equal(
      result.steps.some((s) => s.port === 'error'),
      false
    )
    assert.equal(result.waiting, false)
  }
})
test('comment template waits for input, keeps contact data local and respects timeout', () => {
  const g = templates.find((t) => t.id === 'guide')!.graph
  const args = { text: 'guide', contact: { name: 'Kris', score: 2, fields: {} } }
  const waiting = simulate(g, args)
  assert.equal(waiting.waiting, true)
  assert.equal(waiting.steps.length, 3)
  const timeout = simulate(g, { ...args, replies: [''] })
  assert.equal(timeout.steps.at(-1)?.nodeId, 'done')
  assert.equal(timeout.vars.contact.score, 2)
  const replied = simulate(g, { ...args, replies: ['Sales'] })
  assert.equal(replied.vars.contact.score, 7)
  assert.equal(replied.vars.fields.content_goal, 'Sales')
  assert.deepEqual(args.contact, { name: 'Kris', score: 2, fields: {} })
})
test('quick reply validates content and preserves dynamic text', () => {
  const draft = quickGraph('instagram', 'hours', 'Hi {{name}}')
  assert.deepEqual(validateGraph(draft), [])
  assert.equal(simulate(draft, { text: 'hours', contact: { name: 'Ada' } }).steps.at(-1)?.detail, 'Hi Ada')
  assert.equal(validateGraph(quickGraph('sms', '', '')).length, 2)
  assert.deepEqual(
    validateGraph(blankGraph()).map((i) => i.nodeId),
    ['start']
  )
})
test('connections replace a port atomically and reject invalid endpoints', () => {
  const origin = { id: 'start', port: 'next' }
  const first = addBlock(blankGraph(), 'end', { x: 0, y: 100 }, origin)
  const second = addBlock(first.graph, 'tag', { x: 0, y: 200 }, origin)
  assert.equal(destination(first.graph, origin), first.node.id)
  assert.equal(destination(second.graph, origin), second.node.id)
  assert.equal(second.graph.edges.length, 1)
  assert.equal(connect(second.graph, origin, 'start'), second.graph)
  assert.equal(connect(second.graph, origin, 'missing'), second.graph)
  assert.equal(connect(second.graph, { ...origin, port: 'invalid' }, first.node.id), second.graph)
  assert.equal(connect(second.graph, origin, '').edges.length, 0)
})
test('multi-step clipboard clones only internal edges, preserves port bindings and deep-copies content', () => {
  const g = templates.find((t) => t.id === 'finder')!.graph
  const fragment = selection(g, ['start', 'ask', 'wait', 'save'])
  assert.deepEqual(
    fragment.nodes.map((n) => n.id),
    ['ask', 'wait', 'save']
  )
  assert.equal(fragment.edges.length, 2)
  const { graph, ids } = paste(g, fragment)
  assert.equal(graph.nodes.length, g.nodes.length + 3)
  assert.equal(new Set(graph.nodes.map((n) => n.id)).size, graph.nodes.length)
  assert.equal(new Set(graph.edges.map((e) => e.id)).size, graph.edges.length)
  assert.equal(destination(graph, { id: ids[1], port: 'reply' }), ids[2])
  graph.nodes.at(-3)!.data.quickReplies[0] = 'Edited'
  assert.equal(g.nodes[1].data.quickReplies[0], 'Under $50')
  assert.deepEqual(without(graph, [...ids, 'start']), g)
})
test('arrangement preserves joins and broken cycles without losing blocks', () => {
  const g = templates.find((t) => t.id === 'split')!.graph
  let draft = addBlock(g, 'end', { x: 0, y: 0 })
  let graph: Graph = draft.graph
  for (const id of ['a', 'b']) graph = connect(graph, { id, port: 'next' }, draft.node.id)
  const layout = arrange(graph)
  assert.equal(layout.nodes.length, graph.nodes.length)
  assert.deepEqual(validateGraph(layout), [])
  assert.ok(layout.nodes.at(-1)!.position.y > layout.nodes.at(-2)!.position.y)
  const cycle = arrange(connect(graph, { id: 'a', port: 'next' }, 'split'))
  assert.equal(cycle.nodes.length, graph.nodes.length)
  assert.equal(
    validateGraph(cycle).some((i) => i.message.includes('cycle')),
    true
  )
  assert.ok(entry(cycle))
})
test('history groups typing, preserves snapshots, and clears redo after edits', () => {
  const initial = { name: 'Draft', draft: blankGraph() }
  const h = new History(initial)
  h.change({ ...initial, name: 'Draft 1' }, 'name')
  h.change({ ...initial, name: 'Draft 12' }, 'name')
  assert.equal(h.undo.length, 1)
  h.move('undo')
  assert.equal(h.current, initial)
  h.move('redo')
  assert.equal(h.current.name, 'Draft 12')
  h.move('undo')
  h.change({ ...initial, name: 'Draft 3' })
  h.move('redo')
  assert.equal(h.current.name, 'Draft 3')
  for (let i = 0; i < 150; i++) h.change({ ...initial, name: 'Draft ' + i })
  assert.equal(h.undo.length, 80)
})
test('save queue serializes edits that arrive during an acknowledgement', async () => {
  let current = { name: 'Initial', draft: blankGraph() }
  const queue = new SaveQueue(current, 10)
  const { promise, resolve } = Promise.withResolvers<void>()
  const requests: [string, number][] = []
  const persist = async (d: Draft, revision: number) => {
    requests.push([d.name, revision])
    await promise
    return { revision: revision + 1 }
  }
  current = { ...current, name: 'First' }
  const saving = queue.flush(() => current, persist)
  current = { ...current, name: 'Second' }
  assert.equal(
    queue.flush(() => current, persist),
    saving
  )
  current = { ...current, name: 'Third' }
  assert.deepEqual(requests, [['First', 10]])
  resolve()
  await saving
  assert.deepEqual(requests, [
    ['First', 10],
    ['Third', 11],
  ])
  assert.equal(queue.saved, current)
  assert.equal(queue.revision, 12)
})
test('failed autosaves retain the last acknowledged revision and can retry', async () => {
  const initial = { name: 'Initial', draft: blankGraph() }
  const queue = new SaveQueue(initial, 2)
  const current = { ...initial, name: 'Updated' }
  await assert.rejects(
    queue.flush(
      () => current,
      async () => {
        throw new Error('conflict')
      }
    ),
    /conflict/
  )
  assert.equal(queue.saved, initial)
  assert.equal(queue.revision, 2)
  await queue.flush(
    () => current,
    async (_draft, revision) => ({ revision: revision + 1 })
  )
  assert.equal(queue.saved, current)
  assert.equal(queue.revision, 3)
})
test('comment content may use rich formats only after a reply on every path', () => {
  const g = templates.find((t) => t.id === 'guide')!.graph
  assert.equal(privateReply(g, 'ask'), true)
  assert.equal(privateReply(g, 'guide'), false)
  const joined = connect(g, { id: 'listen', port: 'timeout' }, 'guide')
  assert.equal(privateReply(joined, 'guide'), true)
  assert.equal(privateReply(quickGraph('instagram', 'guide', 'hello'), 'answer'), false)
})

test('undo during a save keeps navigation blocked until the reversal is acknowledged', async () => {
  const original = { name: 'Original', draft: blankGraph() }
  const queue = new SaveQueue(original, 1)
  const history = new History(original)
  history.change({ ...original, name: 'Edited' })
  const first = Promise.withResolvers<void>()
  const requests: [string, number][] = []
  const persist = async (d: Draft, revision: number) => {
    requests.push([d.name, revision])
    await first.promise
    return { revision: revision + 1 }
  }
  const saving = queue.flush(() => history.current, persist)
  history.move('undo')
  assert.equal(history.current, original)
  assert.equal(queue.hasChanges(history.current), true)
  assert.throws(() => queue.reset(original, 2), /current save/)
  assert.equal(
    queue.flush(() => history.current, persist),
    saving
  )
  first.resolve()
  await saving
  assert.deepEqual(requests, [
    ['Edited', 1],
    ['Original', 2],
  ])
  assert.equal(queue.hasChanges(history.current), false)
})

test('a lost response followed by Undo does not falsely mark the editor as saved', async () => {
  const original = { name: 'Original', draft: blankGraph() }
  const queue = new SaveQueue(original, 1)
  const edit = { ...original, name: 'Edited' }
  await assert.rejects(
    queue.flush(
      () => edit,
      async () => {
        throw new Error('The service did not respond.')
      }
    )
  )
  assert.equal(queue.hasChanges(original), true)
  queue.reset(edit, 2)
  assert.equal(queue.hasChanges(edit), false)
  assert.equal(queue.revision, 2)
})

test('recover only the exact committed revision after a lost save response', () => {
  const sent = { name: 'Guide ', draft: blankGraph() }
  const latest = {
    ...sent,
    draft: { edges: sent.draft.edges, nodes: sent.draft.nodes },
    name: 'Guide',
    id: 'flow',
    revision: 5,
    version: 2,
    updated_at: '',
    status: 'live' as const,
    runs: 0,
    completed: 0,
  }
  assert.equal(matchesSave(latest, sent, 4, 2), true)
  assert.equal(matchesSave(latest, sent, 3, 2), false)
  assert.equal(matchesSave(latest, sent, 4, 1), false)
  assert.equal(matchesSave({ ...latest, name: 'Other' }, sent, 4, 2), false)
  assert.equal(
    matchesSave({ ...latest, draft: quickGraph('instagram', 'guide', 'A different reply') }, sent, 4, 2),
    false
  )
})
