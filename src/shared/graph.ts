import { z } from 'zod'

export type Kind =
  | 'trigger'
  | 'message'
  | 'condition'
  | 'delay'
  | 'wait'
  | 'split'
  | 'subflow'
  | 'update'
  | 'tag'
  | 'score'
  | 'http'
  | 'notify'
  | 'assign'
  | 'ai'
  | 'set'
  | 'end'
export type Data = Record<string, any>
export type Block = {
  id: string
  type: Kind
  position: { x: number; y: number }
  data: Data
}
export type Edge = {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
}
export type Graph = { nodes: Block[]; edges: Edge[] }
export type Issue = { nodeId: string; message: string }
export const kinds: Kind[] = [
  'trigger',
  'message',
  'condition',
  'delay',
  'wait',
  'split',
  'subflow',
  'update',
  'tag',
  'score',
  'http',
  'notify',
  'assign',
  'ai',
  'set',
  'end',
]

export const defaults: Record<Kind, Data> = {
  trigger: { event: 'message', channel: '', match: 'contains' },
  message: { text: '' },
  condition: { field: 'text', op: 'contains', value: '' },
  delay: { seconds: 60 },
  wait: { seconds: 86400, variable: 'reply' },
  split: { percent: 50, sticky: true },
  subflow: { flowId: '' },
  update: { field: 'stage', value: 'Qualified' },
  tag: { tag: '', remove: false },
  score: { amount: 10 },
  http: { url: '', method: 'GET', variable: 'response' },
  notify: { text: '' },
  assign: { team: '', human: true },
  ai: { task: 'reply', text: '{{text}}', variable: 'answer' },
  set: { variable: 'result', value: '' },
  end: {},
}
export function ports(n: Block): string[] {
  switch (n.type) {
    case 'condition':
      return ['yes', 'no']
    case 'split':
      return ['a', 'b']
    case 'wait':
      return ['reply', 'timeout']
    case 'end':
      return []
    default:
      return ['next']
  }
}
// Allow incomplete editor values but never arbitrary nested React children.
const draftText = z.string().max(32768)
const draftData = z
  .strictObject({
    label: draftText,
    event: draftText,
    channel: draftText,
    match: draftText,
    keyword: draftText,
    source: draftText,
    at: draftText,
    tag: draftText,
    text: draftText,
    field: draftText,
    op: draftText,
    value: draftText,
    seconds: z.number(),
    variable: draftText,
    percent: z.number(),
    sticky: z.boolean(),
    flowId: draftText,
    remove: z.boolean(),
    amount: z.number(),
    url: draftText,
    method: draftText,
    body: draftText,
    team: draftText,
    userId: draftText,
    human: z.boolean(),
    task: draftText,
    agentId: draftText,
    instructions: draftText,
    media: z.strictObject({ type: draftText, url: draftText }).partial(),
    template: z.strictObject({ name: draftText, language: draftText }).partial(),
    buttons: z.array(draftText).max(50),
    quickReplies: z.array(draftText).max(50),
    carousel: z
      .array(
        z
          .strictObject({
            title: draftText,
            subtitle: draftText,
            image: draftText,
            url: draftText,
          })
          .partial()
      )
      .max(50),
  })
  .partial()
export const graphSchema = z.strictObject({
  nodes: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
        type: z.enum(kinds),
        position: z.strictObject({
          x: z.number().min(-1e6).max(1e6),
          y: z.number().min(-1e6).max(1e6),
        }),
        data: draftData,
      })
    )
    .max(250),
  edges: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(240),
        source: z.string().max(80),
        target: z.string().max(80),
        sourceHandle: z.string().max(20).nullish(),
      })
    )
    .max(500),
})

const channels = [
  '',
  'instagram',
  'messenger',
  'whatsapp',
  'telegram',
  'tiktok',
  'line',
  'viber',
  'email',
  'sms',
  'webchat',
] as const
const blocked = ['__proto__', 'constructor', 'prototype']
const safeKey = (s: string) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(s) && !blocked.includes(s)
const path = z
  .string()
  .refine((s) => s.length <= 256 && s.split('.').every(safeKey), 'Use a field name like fields.city')
const reserved = ['contact', 'meta', 'fields', 'text', 'event', 'name', 'tags', 'channel']
const variable = z
  .string()
  .refine(
    (s) => safeKey(s) && !reserved.includes(s),
    'Choose a new variable name using letters, digits and underscores'
  )
const seconds = z.number().int().min(1).max(31536000)
const text = z.string().max(10000)
const nonempty = z.string().trim().min(1).max(10000)
const url = z
  .string()
  .max(2048)
  .refine((s) => {
    try {
      const u = new URL(s)
      return u.protocol === 'https:' && !u.username && !u.password && !/[{}\s]/.test(s)
    } catch {
      return false
    }
  }, 'Use an absolute HTTPS URL without credentials or variables')
const labels = z.array(z.string().trim().min(1).max(20))
const label = z.string().max(150).optional()
const optionalId = z.union([z.uuid(), z.literal('')]).optional()
const card = z
  .strictObject({
    title: nonempty.max(80),
    subtitle: z.string().max(80).optional(),
    url: z.union([url, z.literal('')]).optional(),
    image: z.union([url, z.literal('')]).optional(),
  })
  .refine((c) => !!(c.subtitle?.trim() || c.image), 'Add a subtitle or an image')
const schemas: Record<Kind, z.ZodType> = {
  trigger: z.strictObject({
    label,
    event: z.enum([
      'message',
      'keyword',
      'comment',
      'story',
      'mention',
      'referral',
      'contact',
      'form',
      'schedule',
      'subflow',
      'webhook',
    ]),
    channel: z.enum(channels).optional(),
    match: z.enum(['contains', 'starts', 'exact']).optional(),
    keyword: z.string().max(1000).optional(),
    source: z.string().max(250).optional(),
    at: z.string().max(80).optional(),
    tag: z.string().max(120).optional(),
  }),
  message: z
    .strictObject({
      label,
      text,
      buttons: labels.max(3).optional(),
      quickReplies: labels.max(13).optional(),
      carousel: z.array(card).max(10).optional(),
      template: z
        .strictObject({
          name: z.string().regex(/^[a-z0-9_]{1,512}$/),
          language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
        })
        .optional(),
    })
    .extend({
      media: z
        .strictObject({
          type: z.enum(['image', 'video', 'audio', 'file']),
          url,
        })
        .optional(),
    }),
  condition: z.strictObject({
    label,
    field: path,
    op: z.enum(['eq', 'neq', 'contains', 'gt', 'lt', 'exists', 'tag']),
    value: text,
  }),
  delay: z.strictObject({ label, seconds }),
  wait: z.strictObject({ label, seconds, variable }),
  split: z.strictObject({
    label,
    percent: z.number().int().min(1).max(99),
    sticky: z.boolean().optional(),
  }),
  subflow: z.strictObject({ label, flowId: z.uuid() }),
  update: z.strictObject({
    label,
    field: z
      .string()
      .refine(
        (s) =>
          ['name', 'email', 'phone', 'stage'].includes(s) || (s.startsWith('fields.') && safeKey(s.slice(7))),
        'Choose name, email, phone, stage or fields.your_field'
      ),
    value: text.max(4000),
  }),
  tag: z.strictObject({
    label,
    tag: nonempty.max(120),
    remove: z.boolean().optional(),
  }),
  score: z.strictObject({
    label,
    amount: z.number().int().min(-1000000).max(1000000),
  }),
  http: z.strictObject({
    label,
    url,
    method: z.enum(['GET', 'POST']),
    body: text.optional(),
    variable,
  }),
  notify: z.strictObject({ label, text: nonempty }),
  assign: z
    .strictObject({
      label,
      team: z.string().max(120).optional(),
      userId: optionalId,
      human: z.boolean().optional(),
    })
    .refine((d) => !!(d.team?.trim() || d.userId || d.human), 'Select a teammate, team or human handoff'),
  ai: z.strictObject({
    label,
    task: z.enum(['reply', 'classify', 'extract', 'retrieve', 'qualify']),
    agentId: optionalId,
    instructions: z.string().max(4000).optional(),
    text: nonempty,
    variable,
  }),
  set: z.strictObject({ label, variable, value: text }),
  end: z.strictObject({ label }),
}

export function messageError(d: Data, channel = '', privateReply = false): string | undefined {
  const { media, template, text } = d
  const buttons = d.buttons?.length || 0,
    replies = d.quickReplies?.length || 0,
    cards = d.carousel?.length || 0
  const rich = [media, template, buttons, replies, cards].filter(Boolean).length
  const meta = ['instagram', 'messenger'].includes(channel)
  if (rich > 1) return 'Use one message format per block'
  if (channel === 'tiktok') return 'Outbound TikTok messaging is unavailable'
  if (!text.trim() && !media && !cards) return 'Enter message text'
  if (!channel && rich) return 'Choose a trigger channel for rich messages'
  if (privateReply && rich) return 'A private comment reply must be text only'
  if (
    (buttons || replies) &&
    !(channel === 'line' && !buttons) &&
    !['telegram', 'whatsapp', 'instagram', 'messenger'].includes(channel)
  )
    return 'This channel cannot send interactive replies'
  if (channel === 'whatsapp' && replies > 3) return 'WhatsApp supports up to three replies'
  if (template && channel !== 'whatsapp') return 'Templates require WhatsApp'
  if (cards && (!meta || text.trim())) return 'Carousels require Instagram or Messenger and no message text'
  if (media) {
    if (!['instagram', 'messenger', 'telegram', 'whatsapp', 'email', 'sms'].includes(channel))
      return 'Use a text link for attachments on this channel'
    if (channel === 'instagram' && media.type === 'file') return 'Instagram requires an image, audio or video'
    if (text.trim() && (meta || (channel === 'whatsapp' && media.type === 'audio')))
      return 'Send the caption as a separate message'
  }
  const limits: Record<string, number> = {
    instagram: buttons ? 640 : 1000,
    line: 5000,
    viber: 7000,
    messenger: buttons ? 640 : 2000,
    whatsapp: buttons || replies || media ? 1024 : 4096,
    telegram: media ? 1024 : 4096,
    sms: 1600,
  }
  const max = limits[channel] || 10000
  if (text.length > max) return 'Shorten this message to ' + max + ' characters'
  const choices = [...(d.buttons || []), ...(d.quickReplies || [])].map((b: string) => b.trim())
  if (new Set(choices).size !== choices.length) return 'Use distinct reply labels'
  for (const button of choices) {
    if (!button.trim() || button.length > 20) return 'Reply labels must be between 1 and 20 characters'
  }
}
export function validateGraph(g: Graph): Issue[] {
  const result = graphSchema.safeParse(g)
  if (!result.success)
    return result.error.issues.slice(0, 10).map((i) => ({
      nodeId: g?.nodes?.[Number(i.path[1])]?.id || '',
      message: i.path.join('.') + ' ' + i.message,
    }))
  const issues: Issue[] = []
  const add = (nodeId: string, message: string) => issues.push({ nodeId, message })
  const starts = g.nodes.filter((n) => n.type === 'trigger')
  if (starts.length !== 1) add(starts[1]?.id || '', 'Use exactly one trigger')
  const start = starts[0]
  const channel = start?.data.channel || ''
  const nodes = new Map<string, Block>()
  const valid = new Set<string>()
  for (const n of g.nodes) {
    if (nodes.has(n.id)) add(n.id, 'Duplicate block ID')
    nodes.set(n.id, n)
    const r = schemas[n.type].safeParse(n.data)
    if (!r.success) {
      for (const x of r.error.issues.slice(0, 3))
        add(n.id, [x.path.join('.'), x.message].filter(Boolean).join(' — '))
      continue
    }
    valid.add(n.id)
    const d = n.data
    if (n.type === 'trigger') {
      if (
        (d.event === 'keyword' || d.keyword?.trim()) &&
        !d.keyword?.split(',').some((s: string) => s.trim())
      )
        add(n.id, 'Add at least one keyword')
      if (d.event === 'webhook' && !d.source?.trim()) add(n.id, 'Give the webhook a name')
      if (['form', 'contact'].includes(d.event) && d.channel)
        add(n.id, 'Use any channel for contact or form triggers')
      if (d.event === 'schedule') {
        if (!d.tag?.trim()) add(n.id, 'Choose an audience tag')
        if (!d.at || !z.iso.datetime({ offset: true }).safeParse(d.at).success)
          add(n.id, 'Choose a date and time with a time zone')
      }
      if (d.channel && ['story', 'mention'].includes(d.event) && d.channel !== 'instagram')
        add(n.id, 'Story and mention triggers require Instagram')
      if (d.channel && d.event === 'comment' && !['instagram', 'messenger'].includes(d.channel))
        add(n.id, 'Comment triggers require Instagram or a Facebook Page')
    }
    if (
      ['form', 'contact'].includes(start?.data.event) &&
      ['message', 'assign', 'notify', 'wait'].includes(n.type)
    )
      add(
        n.id,
        'Contact and form events lack a verified conversation. Use an inbound event or a webhook with an identity.'
      )
    if (n.type === 'message') {
      if (
        start?.data.event === 'schedule' &&
        (!['telegram', 'sms', 'email', 'whatsapp'].includes(channel) ||
          (channel === 'whatsapp' && !d.template))
      )
        add(n.id, 'Scheduled messages need email, SMS, Telegram or an approved WhatsApp template')
      const err = messageError(d, channel)
      if (err) add(n.id, err)
    }
    if (
      n.type === 'condition' &&
      ['lt', 'gt'].includes(d.op) &&
      !d.value.includes('{{') &&
      !Number.isFinite(Number(d.value))
    )
      add(n.id, 'Enter a number or a variable for this comparison')
    if (n.type === 'update' && !d.value.includes('{{')) {
      if (d.field === 'email' && d.value && (!z.email().safeParse(d.value).success || d.value.length > 254))
        add(n.id, 'Use a valid email address or a variable')
      if (d.field === 'phone' && d.value && !/^\+[1-9]\d{6,14}$/.test(d.value))
        add(n.id, 'Use an international phone number or a variable')
      if (['name', 'stage'].includes(d.field) && (!d.value.trim() || d.value.trim().length > 120))
        add(n.id, 'Enter between 1 and 120 characters')
      if (d.field.startsWith('fields.') && d.value.length > 2048)
        add(n.id, 'Custom fields accept up to 2,048 characters')
    }
    if (n.type === 'condition' && ['contains', 'tag', 'gt', 'lt'].includes(d.op) && !d.value.trim())
      add(n.id, 'Enter the comparison value')
  }
  const edgeIds = new Set<string>(),
    out = new Map<string, Map<string, string>>()
  for (const e of g.edges) {
    const src = nodes.get(e.source)
    if (edgeIds.has(e.id)) add(e.source, 'Duplicate connection ID')
    edgeIds.add(e.id)
    if (!src || !nodes.has(e.target)) {
      add(e.source, 'A connected block is missing')
      continue
    }
    const port = e.sourceHandle || 'next'
    if (!ports(src).includes(port)) add(e.source, 'Unknown output ' + port)
    const entries = out.get(src.id) || new Map<string, string>()
    if (entries.has(port)) add(src.id, 'Use only one connection for ' + port)
    entries.set(port, e.target)
    out.set(src.id, entries)
  }
  for (const n of g.nodes) {
    if (['condition', 'trigger', 'wait', 'split'].includes(n.type)) {
      for (const port of ports(n))
        if (port !== 'timeout' && !out.get(n.id)?.has(port)) add(n.id, 'Connect the ' + port + ' output')
    }
  }
  const seen = new Set<string>(),
    visiting = new Set<string>()
  function walk(id: string) {
    if (visiting.has(id)) {
      add(id, 'This path forms a cycle')
      return
    }
    if (seen.has(id)) return
    seen.add(id)
    visiting.add(id)
    for (const target of out.get(id)?.values() || []) walk(target)
    visiting.delete(id)
  }
  if (start) walk(start.id)
  for (const n of g.nodes) if (!seen.has(n.id)) add(n.id, 'Unreachable from the trigger')
  for (const n of g.nodes) walk(n.id)
  if (start?.data.event === 'comment') {
    const states = new Set<string>()
    function inspect(id: string, sent: boolean) {
      const key = id + '/' + sent
      if (states.has(key)) return
      states.add(key)
      const n = nodes.get(id)!
      if (n.type === 'message' && valid.has(id)) {
        if (sent) add(id, 'Wait for a reply before sending a follow-up')
        else if (messageError(n.data, channel, true) && !messageError(n.data, channel))
          add(id, 'Send a text-only private reply')
        sent = true
      }
      for (const [port, target] of out.get(id) || []) if (port !== 'reply') inspect(target, sent)
    }
    inspect(start.id, false)
  }
  return issues
}

export function lookup(vars: Data, field: string): unknown {
  const parts = field.split('.')
  let current: any = vars
  for (const key of parts) {
    if (!safeKey(key) || !current || typeof current !== 'object' || !Object.hasOwn(current, key))
      return undefined
    current = current[key]
  }
  return current
}

export function interpolate(s: string, vars: Data): string {
  let remaining = 32768
  return s
    .replace(/{{\s*([\w.]{1,256})\s*}}/g, (_, key) => {
      if (remaining <= 0) return ''
      const val = lookup(vars, key)
      if (val == null) return ''
      const out = (typeof val === 'object' ? JSON.stringify(val) : String(val)).slice(0, remaining)
      remaining -= out.length
      return out
    })
    .slice(0, 32768)
}

export function nextNode(graph: Graph, n: Block, port: string) {
  return graph.edges.find((e) => e.source === n.id && (e.sourceHandle || 'next') === port)?.target
}
export function bucket(seed: string) {
  let value = 2166136261
  for (let i = 0; i < seed.length; i++) value = Math.imul(value ^ seed.charCodeAt(i), 16777619)
  return (value >>> 0) % 100
}
export function choose(n: Block, v: Data, seed: string) {
  const d = n.data
  if (n.type === 'split') {
    const key = d.sticky && v.contact?.id ? v.contact.id : seed
    return bucket(key + '/' + n.id) < d.percent ? 'a' : 'b'
  }
  if (n.type !== 'condition') return 'next'
  const field = lookup(v, d.field),
    a = String(field ?? '').toLowerCase(),
    b = interpolate(d.value, v).toLowerCase()
  let yes = false
  switch (d.op) {
    case 'eq':
      yes = a === b
      break
    case 'neq':
      yes = a !== b
      break
    case 'exists':
      yes = field != null && a !== ''
      break
    case 'contains':
      yes = !!b && a.includes(b)
      break
    case 'gt':
    case 'lt':
      if (a.trim() && b.trim() && Number.isFinite(+a) && Number.isFinite(+b))
        yes = d.op === 'gt' ? +a > +b : +a < +b
      break
    case 'tag':
      yes = v.tags?.some((x: string) => x.toLowerCase() === b)
      break
  }
  return yes ? 'yes' : 'no'
}

export function initialise(event: Data, contact: Data): Data {
  const { id, name, email, phone, fields = {}, tags = [], stage, source, score = 0 } = contact
  return {
    event: event.type,
    meta: event.meta || {},
    channel: event.channel || '',
    text: event.text || '',
    contact: { id, name, email, phone, fields, tags, stage, source, score },
    name,
    tags,
    fields,
  }
}
export function applyLocal(n: Block, v: Data, input: Data = v) {
  const d = n.data
  switch (n.type) {
    case 'set':
      v[d.variable] = interpolate(d.value, input)
      return d.variable + ' updated'
    case 'tag': {
      const tag = interpolate(d.tag, input).trim()
      v.contact.tags = v.tags = d.remove
        ? v.tags.filter((x: string) => x !== tag)
        : Array.from(new Set([...v.tags, tag]))
      return d.remove ? 'Tag removed' : 'Tag added'
    }
    case 'score':
      v.contact.score += d.amount
      return 'Score ' + (d.amount > 0 ? '+' : '') + d.amount
    case 'update': {
      const value = interpolate(d.value, input)
      if (d.field.startsWith('fields.')) {
        v.contact.fields = v.fields = {
          ...v.fields,
          [d.field.slice(7)]: value,
        }
      } else {
        v.contact[d.field] = value
        if (d.field === 'name') v.name = value
      }
      return d.field + ' updated'
    }
  }
  return ''
}

export function matches(d: Data, e: Data) {
  if ((d.event === 'keyword' ? 'message' : d.event) !== e.type) return false
  if (d.channel && d.channel !== e.channel) return false
  if (d.source?.trim() && ![e.meta?.mediaId, e.meta?.source, e.meta?.formId].includes(d.source.trim()))
    return false
  if (!d.keyword?.trim()) return true
  const text = (e.text || '').trim().toLowerCase()
  return d.keyword
    .toLowerCase()
    .split(',')
    .some((s: string) => {
      const k = s.trim()
      return (
        !!k &&
        (d.match === 'exact' ? text === k : d.match === 'starts' ? text.startsWith(k) : text.includes(k))
      )
    })
}

export function simulate(
  g: Graph,
  input: {
    text: string
    replies?: string[]
    contact?: Data
    seed?: string
    subflows?: Record<string, Graph>
  }
) {
  const steps: {
    nodeId: string
    detail: string
    port: string
    flowId?: string
  }[] = []
  const trigger = g.nodes.find((n) => n.type === 'trigger')
  const vars = initialise(
    {
      text: input.text,
      type: trigger?.data.event === 'keyword' ? 'message' : trigger?.data.event,
      meta: { source: trigger?.data.source },
      channel: trigger?.data.channel,
    },
    structuredClone(input.contact || {})
  )
  let waiting = false,
    reply = 0
  function visit(graph: Graph, depth: number, flowId?: string) {
    if (depth > 8) throw new Error('Nested workflow depth exceeded')
    const issues = validateGraph(graph)
    if (issues.length) {
      steps.push({
        nodeId: issues[0].nodeId,
        detail: issues[0].message,
        port: 'error',
      })
      return false
    }
    let block = graph.nodes.find((n) => n.type === 'trigger')
    while (block && !waiting && steps.length < 500) {
      const d = block.data
      let port = choose(block, vars, input.seed || 'preview')
      let detail = applyLocal(block, vars)
      switch (block.type) {
        case 'trigger':
          detail = 'Started from ' + d.event
          break
        case 'message':
          detail =
            interpolate(d.text, vars) ||
            d.media?.url ||
            d.carousel?.map((x: Data) => x.title).join(', ') ||
            ''
          break
        case 'notify':
          detail = 'Internal note · ' + interpolate(d.text, vars)
          break
        case 'condition':
          detail = d.field + ' → ' + port
          break
        case 'split':
          detail = 'Variant ' + port.toUpperCase()
          break
        case 'wait': {
          const value = input.replies?.[reply++]
          if (value == null) {
            waiting = true
            port = 'waiting'
            detail = 'Waiting for a reply'
          } else if (value === '') {
            port = 'timeout'
            detail = 'Reply timed out'
          } else {
            port = 'reply'
            vars[d.variable] = value
            detail = value
          }
          break
        }
        case 'delay':
          detail = 'Advance ' + d.seconds + 's'
          break
        case 'assign':
          detail = d.human ? 'Hand over to a person' : 'Assign to ' + (d.team || d.userId)
          break
        case 'subflow':
          detail = 'Start nested workflow'
          break
        case 'ai':
        case 'http':
          detail = 'Preview skipped the external request'
          break
        case 'end':
          detail = 'Completed'
          break
      }
      steps.push({
        nodeId: block.id,
        detail,
        port,
        ...(flowId ? { flowId } : {}),
      })
      if (block.type === 'subflow') {
        const child = input.subflows?.[d.flowId]
        if (!child) {
          steps.at(-1)!.detail = 'Nested workflow unavailable in preview'
          return false
        }
        if (!visit(child, depth + 1, d.flowId)) return false
      }
      if (block.type === 'assign' && d.human) return false
      const next = nextNode(graph, block, port)
      block = graph.nodes.find((n) => n.id === next)
    }
    return true
  }
  visit(g, 0)
  return { steps, vars, waiting }
}
