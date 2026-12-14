import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  choose,
  defaults,
  graphSchema,
  initialise,
  interpolate,
  kinds,
  lookup,
  matches,
  messageError,
  ports,
  simulate,
  validateGraph,
  type Graph,
  type Block,
  type Kind,
  type Data,
} from '../src/shared/graph'
import { templates, quickGraph } from '../src/shared/templates'

function block(id: string, type: Kind, data: Data): Block {
  return { id, type, data, position: { x: 1, y: 2 } }
}
function graph(type: Kind, data: Data): Graph {
  return {
    nodes: [block('start', 'trigger', { event: 'message' }), block('test', type, data)],
    edges: [{ id: 'go', source: 'start', target: 'test' }],
  }
}
test('all block kinds have editor defaults and deterministic outputs', () => {
  assert.deepEqual(new Set(kinds), new Set(Object.keys(defaults)))
  for (const k of kinds) {
    const out = ports(block('n', k, defaults[k]))
    assert.deepEqual(
      out,
      k === 'condition'
        ? ['yes', 'no']
        : k === 'wait'
          ? ['reply', 'timeout']
          : k === 'split'
            ? ['a', 'b']
            : k === 'approval'
              ? ['approved', 'rejected']
              : k === 'end'
                ? []
                : ['next']
    )
  }
})
test('draft structure forbids nested arbitrary children, permits edit-in-progress strings and enforces publication rules', () => {
  assert.ok(!graphSchema.safeParse(graph('message', { text: { unsafe: true } })).success)
  assert.ok(!graphSchema.safeParse(graph('message', { text: 'x', quickReplies: [{}] })).success)
  assert.ok(graphSchema.safeParse(graph('message', { text: '' })).success)
  assert.ok(validateGraph(graph('message', { text: '' })).length)
  assert.ok(validateGraph(graph('update', { field: 'fields.__proto__', value: 'x' })).length)
  assert.ok(validateGraph(graph('update', { field: 'suppressed', value: 'false' })).length)
  assert.ok(validateGraph(graph('set', { variable: 'contact', value: 'x' })).length)
  assert.ok(validateGraph(graph('update', { field: 'phone', value: '123' })).length)
  assert.ok(validateGraph(graph('update', { field: 'email', value: 'bad' })).length)
  assert.deepEqual(validateGraph(graph('update', { field: 'email', value: '{{details.email}}' })), [])
  assert.ok(
    validateGraph(graph('http', { method: 'POST', url: 'https://{{host}}/capture', variable: 'data' })).length
  )
  assert.ok(validateGraph(graph('ai', { task: 'function', text: 'Hello', variable: 'a' })).length)
  assert.ok(validateGraph(graph('assign', { human: false })).length)
})
test('publication catches unreachable nodes, cycles, dangling paths, duplicate IDs, missing branches and loops', () => {
  const g = graph('condition', { field: 'text', op: 'exists', value: '' })
  g.nodes.push(block('island', 'end', {}))
  g.edges.push(
    { id: 'yes', source: 'test', target: 'start', sourceHandle: 'yes' },
    { id: 'go', source: 'island', target: 'unknown' }
  )
  const errors = validateGraph(g)
    .map((i) => i.message)
    .join('\n')
  for (const pattern of [/cycle/, /Unreachable/, /Duplicate/, /missing/, /no output/])
    assert.match(errors, pattern)
})
test('channel and private reply configuration is checked before publishing', () => {
  const err = (channel: string, data: Data) => messageError({ text: 'hi', ...data }, channel)
  assert.ok(err('instagram', { media: { type: 'image' } }))
  assert.ok(err('instagram', { buttons: ['go'], text: 'x'.repeat(641) }))
  assert.ok(err('sms', { quickReplies: ['go'] }))
  assert.ok(err('telegram', { buttons: ['yes', 'yes'] }))
  assert.ok(err('whatsapp', { quickReplies: ['go', 'one', 'two', 'three'] }))
  assert.ok(err('messenger', { template: {} }))
  assert.ok(err('tiktok', {}))
  assert.ok(!err('instagram', { text: '', carousel: [{ title: 'a', subtitle: 'b' }] }))
  assert.ok(!err('whatsapp', { buttons: ['yes', 'no'] }))
  const g = quickGraph('instagram', 'guide', 'Private reply')
  g.nodes[0].data.event = 'comment'
  g.nodes.push(block('second', 'message', { text: 'Too early' }))
  g.edges.push({ id: 'next', source: 'answer', target: 'second' })
  assert.match(validateGraph(g)[0].message, /Wait for a reply/)
})
test('keyword, post, channel and form filters use normalized text and exact source identifiers', () => {
  assert.ok(
    matches({ event: 'keyword', keyword: ' GO, Buy ', match: 'exact' }, { type: 'message', text: 'buy' })
  )
  assert.ok(!matches({ event: 'keyword', keyword: 'go', match: 'exact' }, { type: 'message', text: 'goal' }))
  assert.ok(
    matches(
      { event: 'comment', source: '33', keyword: 'go', match: 'starts' },
      { type: 'comment', meta: { mediaId: '33' }, text: 'Gold' }
    )
  )
  assert.ok(!matches({ event: 'form', source: '12' }, { type: 'form', meta: { formId: '123' } }))
  assert.ok(!matches({ event: 'message', channel: 'instagram' }, { type: 'message', channel: 'sms' }))
})
test('interpolation is one pass, bounded and restricted to own fields', () => {
  const v = initialise({ text: '{{name}}', meta: { postId: 3 } }, { name: 'Ada', fields: { city: 'Oxford' } })
  assert.equal(
    interpolate('{{name}} · {{fields.city}} · {{ meta.postId }} · {{text}}', v),
    'Ada · Oxford · 3 · {{name}}'
  )
  assert.equal(interpolate('{{contact.constructor}} {{__proto__}} {{toString}}', v), '  ')
  assert.equal(lookup(v, 'contact.name'), 'Ada')
  assert.equal(interpolate('{{long}}{{long}}', { long: 'x'.repeat(50000) }).length, 32768)
})
test('comparisons handle numbers, missing values and tags, with sticky and event-scoped experiments', () => {
  const v = initialise({}, { id: 'a', tags: ['Premium'], fields: { qty: 2 } })
  const pick = (field: string, op: string, value: string) =>
    choose(block('test', 'condition', { field, op, value }), v, '1')
  assert.equal(pick('tags', 'tag', 'premium'), 'yes')
  assert.equal(pick('fields.qty', 'gt', '1'), 'yes')
  assert.equal(pick('missing', 'lt', '5'), 'no')
  assert.equal(pick('fields.qty', 'neq', '02'), 'yes')
  assert.equal(pick('tags', 'exists', ''), 'yes')
  const seeds = Array.from({ length: 32 }, (_, i) => String(i))
  const variants = (sticky: boolean) =>
    new Set(seeds.map((seed) => choose(block('test', 'split', { sticky, percent: 40 }), v, seed)))
  assert.equal(variants(true).size, 1)
  assert.equal(variants(false).size, 2)
})
test('preview covers wait, reply, timeout, nested return and local mutations without contacting external providers', () => {
  for (const t of templates) assert.deepEqual(validateGraph(t.graph), [], t.name)
  const g = templates.find((t) => t.id === 'guide')!.graph
  assert.ok(simulate(g, { text: 'guide' }).waiting)
  assert.equal(simulate(g, { text: 'guide', replies: [''] }).steps.at(-1)?.nodeId, 'done')
  const r = simulate(g, { text: 'guide', replies: ['sales'] })
  assert.equal(r.vars.fields.content_goal, 'sales')
  assert.equal(r.vars.contact.score, 5)
  assert.deepEqual(r.vars.tags, ['Content guide'])
  const flowId = randomUUID(),
    outer = graph('subflow', { flowId }),
    child = graph('set', { variable: 'x', value: '{{text}}' })
  child.nodes[0].data.event = 'subflow'
  const preview = simulate(outer, { text: 'payload', subflows: { [flowId]: child } })
  assert.equal(preview.steps.at(-1)?.flowId, flowId)
  assert.equal(preview.vars.x, 'payload')
  assert.match(
    simulate(graph('http', { url: 'https://example.org', method: 'GET', variable: 'res' }), {
      text: 'x',
    }).steps.at(-1)!.detail,
    /skipped/
  )
})
