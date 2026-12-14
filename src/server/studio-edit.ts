import { isDeepStrictEqual } from 'node:util'
import { graphSchema, validateGraph, type Graph, type Block, type Kind } from '../shared/graph'
import { fail } from './core'
import { escalation, unsafeContent } from './ai-rules'
import { phrase } from './ai-graph'

// Each instruction must be fully recognized. Never splice free-form model
// output, node JSON, expressions or arbitrary commands into a live flow.
function literal(raw: string, max = 850) {
  const text = phrase(max).safeParse(raw)
  if (!text.success || escalation(raw)) fail('Use plain text without sensitive requests, links or variables.')
  return text.data
}

function append(g: Graph, type: Kind, data: Block['data']) {
  // A single open successor gives a unique insertion site. Never guess
  // which side of a split, timeout, approval or handoff the user intended.
  const open = g.nodes.filter((n) => n.type !== 'end' && !g.edges.some((e) => e.source === n.id))
  const prev = open[0]
  if (open.length !== 1 || ['condition', 'split', 'approval', 'assign'].includes(prev.type))
    fail('Choose a single open path first or add this step on the canvas.')
  let number = g.nodes.length + 1
  while (g.nodes.some((n) => n.id === 'edit_' + number) || g.edges.some((e) => e.id === 'link_' + number))
    number++
  const id = 'edit_' + number
  const position = { x: prev.position.x, y: prev.position.y + 181 }
  while (
    g.nodes.some(
      (n) => Math.abs(n.position.x - position.x) < 270 && Math.abs(n.position.y - position.y) < 170
    )
  )
    position.x += 330
  g.nodes.push({ id, type, data, position })
  g.edges.push({
    id: 'link_' + number,
    source: prev.id,
    target: id,
    sourceHandle: prev.type === 'wait' ? 'reply' : 'next',
  })
}

function change(g: Graph, line: string) {
  const trigger = g.nodes.find((n) => n.type === 'trigger')
  if (!trigger) fail('Choose a trigger before editing.')
  const keyword = line.match(
    /^(?:change|set|replace) (?:the )?(?:trigger )?keywords? (?:to|with) "([^"]+)"$/i
  )
  if (keyword) {
    if (!['keyword', 'message', 'comment', 'story', 'mention'].includes(trigger.data.event))
      fail('Choose a message, comment or story trigger for keyword matching.')
    trigger.data.keyword = literal(keyword[1], 80)
    if (trigger.data.event === 'message') trigger.data.event = 'keyword'
    return
  }
  const text = line.match(
    /^(?:change|set|replace) (?:the )?(first (?:reply|message)|opening (?:reply|message)|step \d{1,3}) (?:to|with) "([^"]+)"$/i
  )
  if (text) {
    const number = text[1].match(/\d+/)?.[0]
    const target = number
      ? g.nodes[Number(number) - 1]
      : g.nodes.find((n) => n.id === g.edges.find((e) => e.source === trigger.id)?.target)
    if (target?.type !== 'message' || target.data.template || target.data.media || target.data.carousel)
      fail('Choose an existing text message by step number.')
    target.data.text = literal(text[2])
    return
  }
  const wait = line.match(
    /^(?:change|set) (?:the )?(?:reply timeout|wait|delay)(?: at step (\d{1,3}))? to (\d{1,5}) (seconds?|minutes?|hours?|days?)$/i
  )
  if (wait) {
    const kind = /\bdelay\b/i.test(line) ? 'delay' : 'wait'
    const candidates = wait[1] ? [g.nodes[Number(wait[1]) - 1]] : g.nodes.filter((n) => n.type === kind)
    if (candidates.length !== 1 || candidates[0]?.type !== kind)
      fail(`Specify a single ${kind} step, for example “Set the ${kind} at step 3 to 2 hours”.`)
    const factor = ({ s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[wait[3][0].toLowerCase()]
    candidates[0].data.seconds = Number(wait[2]) * factor
    return
  }
  const tag = line.match(/^(?:add (?:the )?tag|tag(?: (?:them|the contact))?(?: (?:as|with))?) "([^"]+)"$/i)
  if (tag) return append(g, 'tag', { tag: literal(tag[1], 80) })
  const score = line.match(/^add (\d{1,3}) (?:lead )?points?$/i)
  if (score && Number(score[1]) > 0 && Number(score[1]) <= 500)
    return append(g, 'score', { amount: Number(score[1]) })
  const handoff = line.match(/^(?:hand off|assign|route)(?: (?:them|the conversation))? to "([^"]+)"$/i)
  if (handoff) return append(g, 'assign', { team: literal(handoff[1], 80), human: true })
  const message = line.match(/^(?:send|reply with|add (?:a )?message) "([^"]+)"$/i)
  if (message) return append(g, 'message', { text: literal(message[1]) })
  if (/^wait for (?:a |their )?reply$/i.test(line)) {
    if (g.nodes.some((n) => n.data.variable === 'reply'))
      fail('A reply variable already exists. Add a named wait on the canvas.')
    return append(g, 'wait', { variable: 'reply', seconds: 86400 })
  }
  fail('Try one supported instruction per line. Put new text in double quotes.')
}

export function proposeEdit(input: Graph, prompt: string) {
  const graph = graphSchema.parse(input)
  if (prompt.length > 2000 || unsafeContent(prompt)) fail('Use short, safe instructions.')
  const lines = prompt
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim())
  if (!lines.length || lines.length > 6) fail('Enter one to six changes, one per line.')
  for (const line of lines) change(graph, line.trim().replace(/[“”]/g, '"').replace(/\.$/, ''))
  const [error] = validateGraph(graph)
  if (error) fail(error.message)
  if (Buffer.byteLength(JSON.stringify(graph)) > 512 * 1024) fail('Keep the workflow under 512 KiB')
  const changed = graph.nodes
    .filter((node, i) => !isDeepStrictEqual(node.data, input.nodes[i]?.data))
    .map((n) => n.id)
  if (!changed.length) fail('These instructions made no changes.')
  return { draft: graph, changed }
}
