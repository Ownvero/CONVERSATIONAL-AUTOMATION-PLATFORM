import { z } from 'zod'
import { validateGraph, type Block, type Edge, type Graph } from './graph'

export const guidedGoals = [
  'instagram_comment_dm',
  'facebook_comment_dm',
  'instagram_story_reply',
  'keyword_dm',
  'lead_capture_dm',
  'support_handoff',
] as const
export type GuidedGoal = (typeof guidedGoals)[number]

export const guidedInputSchema = z.object({
  name: z.string().trim().min(1, 'Give your automation a name').max(120),
  goal: z.enum(guidedGoals),
  channel: z
    .enum(['instagram', 'messenger', 'whatsapp', 'telegram', 'line', 'viber', 'webchat', 'sms', 'email'])
    .default('instagram'),
  keywords: z.string().trim().min(1, 'Enter at least one keyword or phrase').max(500),
  matchMode: z.enum(['contains', 'exact', 'starts', 'intent']).default('contains'),
  mediaId: z.string().trim().max(64).default(''),
  openingMessage: z.string().trim().min(1, 'Write your opening message').max(900),
  linkUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => {
      if (!v) return true
      try {
        const url = new URL(v)
        return /^https:\/\//i.test(v) && !url.username && !url.password && !/[\s{}]/.test(v)
      } catch {
        return false
      }
    }, 'Use a full HTTPS link without credentials, spaces or variables')
    .default(''),
  askFollowUp: z.boolean().default(false),
  followUpField: z
    .string()
    .trim()
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,40}$/, 'Use letters, numbers or underscores for the field name')
    .default('interest'),
  followUpMessage: z.string().trim().max(900).default(''),
  tag: z.string().trim().max(80).default(''),
  scoreDelta: z.number().int().min(0).max(500).default(0),
  handoffTeam: z.string().trim().max(80).default(''),
  waitSeconds: z.number().int().min(60).max(604800).default(86400),
})

export type GuidedInput = z.input<typeof guidedInputSchema>
export type ParsedGuidedInput = z.infer<typeof guidedInputSchema>

export function compileGuidedAutomation(raw: GuidedInput): {
  name: string
  graph: Graph
  issues: ReturnType<typeof validateGraph>
} {
  const input = guidedInputSchema.parse(raw)
  const nodes: Block[] = []
  const edges: Edge[] = []
  let row = 0
  const addNode = (id: string, type: Block['type'], data: Block['data'], lane = 0) => {
    nodes.push({ id, type, data, position: { x: lane * 330, y: row * 181 } })
    row++
  }
  const link = (source: string, target: string, sourceHandle = 'next') => {
    edges.push({ id: `${source}_${sourceHandle}_${target}`, source, sourceHandle, target })
  }

  const channel =
    input.goal === 'instagram_comment_dm' || input.goal === 'instagram_story_reply'
      ? 'instagram'
      : input.goal === 'facebook_comment_dm'
        ? 'messenger'
        : input.channel

  const triggerEvent =
    input.goal === 'instagram_comment_dm' || input.goal === 'facebook_comment_dm'
      ? 'comment'
      : input.goal === 'instagram_story_reply'
        ? 'story'
        : 'keyword'

  const triggerData: Block['data'] = {
    label: 'Start trigger',
    event: triggerEvent,
    channel,
    keyword: input.keywords,
    match: input.matchMode,
    ...(triggerEvent === 'comment' && input.mediaId ? { source: input.mediaId } : {}),
  }
  addNode('start', 'trigger', triggerData)

  const capture = input.askFollowUp || input.goal === 'lead_capture_dm'
  const openingText =
    input.linkUrl && !capture ? `${input.openingMessage}\n${input.linkUrl}` : input.openingMessage

  addNode('opening', 'message', {
    label: triggerEvent === 'comment' ? 'Private reply' : 'Opening reply',
    text: openingText,
  })
  link('start', 'opening')

  let tail = 'opening'
  let tailPort = 'next'

  if (capture) {
    addNode('wait_reply', 'wait', {
      label: 'Wait for reply',
      variable: input.followUpField || 'interest',
      seconds: input.waitSeconds,
    })
    link(tail, 'wait_reply', tailPort)
    const timeoutRow = row
    nodes.push({
      id: 'no_reply',
      type: 'end',
      data: { label: 'No reply' },
      position: { x: 330, y: timeoutRow * 181 },
    })
    link('wait_reply', 'no_reply', 'timeout')
    tail = 'wait_reply'
    tailPort = 'reply'

    addNode(
      'save_field',
      'update',
      {
        label: 'Save answer',
        field: `fields.${input.followUpField || 'interest'}`,
        value: `{{${input.followUpField || 'interest'}}}`,
      },
      -0.5
    )
    link(tail, 'save_field', tailPort)
    tail = 'save_field'
    tailPort = 'next'
  }

  if (input.tag) {
    addNode('add_tag', 'tag', { label: 'Tag contact', tag: input.tag, remove: false }, capture ? -0.5 : 0)
    link(tail, 'add_tag', tailPort)
    tail = 'add_tag'
    tailPort = 'next'
  }

  if (input.scoreDelta > 0) {
    addNode('add_score', 'score', { label: 'Add lead score', amount: input.scoreDelta }, capture ? -0.5 : 0)
    link(tail, 'add_score', tailPort)
    tail = 'add_score'
    tailPort = 'next'
  }

  if (capture && (input.followUpMessage || input.linkUrl)) {
    const followText = [input.followUpMessage || 'Thanks for replying! Here is your link:', input.linkUrl]
      .filter(Boolean)
      .join('\n')
    addNode('deliver', 'message', { label: 'Send follow-up', text: followText }, -0.5)
    link(tail, 'deliver', tailPort)
    tail = 'deliver'
    tailPort = 'next'
  }

  if (input.goal === 'support_handoff' || input.handoffTeam) {
    addNode(
      'handoff',
      'assign',
      {
        label: 'Hand off to team',
        team: input.handoffTeam || 'Support',
        human: true,
      },
      capture ? -0.5 : 0
    )
    link(tail, 'handoff', tailPort)
  }

  const graph: Graph = { nodes, edges }
  return { name: input.name, graph, issues: validateGraph(graph) }
}
