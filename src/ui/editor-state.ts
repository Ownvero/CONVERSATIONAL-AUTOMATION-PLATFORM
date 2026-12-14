import { defaults, hasCommentTrigger, ports, type Block, type Graph, type Kind } from '../shared/graph'

export interface Draft {
  name: string
  draft: Graph
}
export type Flow = Draft & {
  id: string
  status: 'draft' | 'live' | 'paused'
  revision: number
  version: number
  updated_at: string
  runs: number
  completed: number
  experiments?: { node_id: string; version: number; a: number; b: number }[]
}
// Graph IDs also work on private, non-TLS test hosts where randomUUID is unavailable.
export const blockId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('')
export type Origin = { id: string; port: string }

export const entry = (g: Graph) => g.nodes.find((n) => n.type === 'trigger')
export const destination = (g: Graph, origin: Origin) =>
  g.edges.find((e) => e.source === origin.id && (e.sourceHandle || 'next') === origin.port)?.target
export function connect(g: Graph, origin: Origin, target: string): Graph {
  const source = g.nodes.find((n) => n.id === origin.id)
  if (
    !source ||
    !ports(source).includes(origin.port) ||
    source.id === target ||
    (target && !g.nodes.some((n) => n.id === target && n.type !== 'trigger'))
  )
    return g
  if ((destination(g, origin) || '') === target) return g
  const edges = g.edges.filter((e) => e.source !== origin.id || (e.sourceHandle || 'next') !== origin.port)
  if (target) edges.push({ id: blockId(), source: origin.id, sourceHandle: origin.port, target })
  return { ...g, edges }
}

/** Comment threads allow only a private text reply until the contact responds.
 * A join is restricted if any incoming path has not received a reply yet. */
export function privateReply(g: Graph, target: string) {
  const trigger = entry(g)
  if (!trigger || !hasCommentTrigger(trigger.data)) return false
  const queue = [trigger.id]
  const visited = new Set<string>()
  for (const id of queue) {
    if (id === target) return true
    if (visited.has(id)) continue
    visited.add(id)
    for (const edge of g.edges)
      if (edge.source === id && edge.sourceHandle !== 'reply') queue.push(edge.target)
  }
  return false
}

export function addBlock(g: Graph, type: Kind, position: Block['position'], origin?: Origin) {
  const node: Block = { id: blockId(), type, position, data: structuredClone(defaults[type]) }
  const next: Graph = { ...g, nodes: [...g.nodes, node] }
  return { node, graph: origin ? connect(next, origin, node.id) : next }
}
export function without(g: Graph, ids: string[], edgeIds: string[] = []): Graph {
  const removed = new Set(g.nodes.filter((n) => n.type !== 'trigger' && ids.includes(n.id)).map((n) => n.id))
  const nodes = g.nodes.filter((n) => !removed.has(n.id))
  const edges = g.edges.filter(
    (e) => !edgeIds.includes(e.id) && !removed.has(e.source) && !removed.has(e.target)
  )
  return edges.length === g.edges.length && nodes.length === g.nodes.length ? g : { nodes, edges }
}
export function selection(g: Graph, ids: string[]): Graph {
  const nodes = g.nodes.filter((n) => n.type !== 'trigger' && ids.includes(n.id))
  const selected = new Set(nodes.map((n) => n.id))
  const edges = g.edges.filter((e) => selected.has(e.source) && selected.has(e.target))
  return { nodes, edges }
}
export function paste(g: Graph, clipboard: Graph) {
  const remap = new Map(clipboard.nodes.map((n) => [n.id, blockId()]))
  let offset = 60
  while (
    clipboard.nodes.some((n) =>
      g.nodes.some((o) => o.position.x === n.position.x + offset && o.position.y === n.position.y + offset)
    )
  )
    offset += 60
  const nodes = clipboard.nodes.map((n) => ({
    ...structuredClone(n),
    id: remap.get(n.id)!,
    position: { x: n.position.x + offset, y: n.position.y + offset },
  }))
  const edges = clipboard.edges.map((e) => ({
    ...e,
    id: blockId(),
    source: remap.get(e.source)!,
    target: remap.get(e.target)!,
  }))
  return {
    graph: { nodes: [...g.nodes, ...nodes], edges: [...g.edges, ...edges] },
    ids: nodes.map((n) => n.id),
  }
}

// Topological layering places a join below all its inputs. Preserve invalid
// components as editable blocks at the bottom rather than losing draft data.
export function arrange(g: Graph): Graph {
  const degree = new Map(g.nodes.map((n) => [n.id, 0]))
  const layers = new Map<string, number>()
  for (const e of g.edges) degree.set(e.target, (degree.get(e.target) || 0) + 1)
  const queue = g.nodes
    .filter((n) => !degree.get(n.id))
    .sort((a, b) => Number(b.type === 'trigger') - Number(a.type === 'trigger'))
  const rows: Block[][] = []
  for (const n of queue) {
    const row = layers.get(n.id) || 0
    ;(rows[row] ||= []).push(n)
    for (const port of ports(n)) {
      const target = destination(g, { id: n.id, port })
      const next = g.nodes.find((o) => o.id === target)
      if (!next) continue
      layers.set(next.id, Math.max(layers.get(next.id) || 0, row + 1))
      degree.set(next.id, degree.get(next.id)! - 1)
      if (degree.get(next.id) === 0) queue.push(next)
    }
  }
  rows.push(g.nodes.filter((n) => !queue.includes(n)))
  const positions = new Map<string, Block['position']>()
  rows.forEach((row, y) =>
    row.forEach((n, x) => positions.set(n.id, { x: (x - (row.length - 1) / 2) * 330, y: y * 181 }))
  )
  return { ...g, nodes: g.nodes.map((n) => ({ ...n, position: positions.get(n.id)! })) }
}

export class History {
  current: Draft
  undo: Draft[] = []
  redo: Draft[] = []
  private group = ''
  private last = 0
  constructor(initial: Draft) {
    this.current = initial
  }
  reset(draft: Draft) {
    this.current = draft
    this.undo = []
    this.redo = []
    this.group = ''
  }
  change(next: Draft, group = '') {
    if (this.current.draft === next.draft && this.current.name === next.name) return
    const now = Date.now()
    if (!group || group !== this.group || now - this.last > 800) {
      this.undo.push(this.current)
      if (this.undo.length > 80) this.undo.shift()
    }
    this.last = now
    this.group = group
    this.redo = []
    this.current = next
  }
  move(action: 'undo' | 'redo') {
    const prev = this[action].pop()
    if (!prev) return
    this[action === 'undo' ? 'redo' : 'undo'].push(this.current)
    this.group = ''
    this.current = prev
  }
}

/** Only one revision may be outstanding. If edits arrive mid-request, persist
 * the latest snapshot against the acknowledged revision before releasing. */
export class SaveQueue {
  saved: Draft
  revision: number
  private active?: Promise<void>
  // A dropped response may hide a committed write, even if the user has
  // just undone that write locally. Reconfirm against the server on retry.
  private uncertain = false
  get needsConfirmation() {
    return this.uncertain
  }
  get pending() {
    return !!this.active
  }
  hasChanges(current: Draft) {
    return this.pending || this.uncertain || this.saved !== current
  }
  reset(draft: Draft, revision: number) {
    if (this.active) throw new Error('Wait for the current save to finish.')
    this.saved = draft
    this.revision = revision
    this.uncertain = false
  }
  constructor(initial: Draft, revision: number) {
    this.saved = initial
    this.revision = revision
  }
  flush(latest: () => Draft, persist: (draft: Draft, revision: number) => Promise<{ revision: number }>) {
    if (this.active) return this.active
    const drain = async () => {
      while (this.uncertain || this.saved !== latest()) {
        const draft = latest()
        const result = await persist(draft, this.revision).catch((error) => {
          if (!error?.status || error.status >= 500) this.uncertain = true
          throw error
        })
        this.uncertain = false
        this.revision = result.revision
        this.saved = draft
      }
    }
    this.active = drain().finally(() => {
      this.active = undefined
    })
    return this.active
  }
}

// PostgreSQL jsonb can reorder object keys. A retry after a lost response
// may accept only this exact revision, name, graph and published version.
export function matchesSave(flow: Flow, sent: Draft, revision: number, version: number) {
  if (flow.revision !== revision + 1 || flow.version !== version || flow.name !== sent.name.trim())
    return false
  const encode = (g: Graph) =>
    JSON.stringify(g, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]])
          )
        : value
    )
  return encode(flow.draft) === encode(sent.draft)
}
