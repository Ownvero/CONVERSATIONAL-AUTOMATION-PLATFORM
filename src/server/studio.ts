import { proposeEdit } from './studio-edit'
import { z } from 'zod'
import { graphSchema, graphWarnings, validateGraph, type Graph } from '../shared/graph'
import { resolveChannelState, providerRegistry } from '../shared/channel-registry'
import { supportedTemplate } from '../shared/whatsapp'
import { approved, testAudience, unified } from './instagram-meta'
import { type Action, type Ctx, fail, id } from './core'

const flow = z.strictObject({ id: z.uuid() })

// Check the editor's unsaved graph without publishing, calling a provider or
// starting a run. Credentials and channel configuration stay on the server.
// The sender re-evaluates these conditions against the actual recipient.
export async function reviewDraft(c: Ctx, graph: Graph) {
  const trigger = graph.nodes.find((n) => n.type === 'trigger')!.data
  const channel: string = trigger.channel || ''
  const label = providerRegistry[channel as keyof typeof providerRegistry]?.name || channel
  const issues: string[] = []
  const warnings = graphWarnings(graph).map((issue) => issue.message)
  const events = [trigger.event, ...(trigger.secondaryTriggers || []).map((d: { event: string }) => d.event)]
  const sends = graph.nodes.some((n) => n.type === 'message')
  if (trigger.event === 'schedule' && new Date(trigger.at).getTime() <= Date.now())
    issues.push('Choose a future schedule time.')
  if (events.some((e) => ['message', 'keyword', 'comment', 'mention', 'story', 'referral'].includes(e))) {
    if (!channel) warnings.push('The trigger can match events across multiple channels.')
    if (!trigger.keyword && !trigger.source)
      warnings.push('The main trigger has no keyword or source filter.')
  }
  if (events.includes('webhook'))
    warnings.push('The calling integration needs the flows/webhook scope and a matching contact.')
  if (!channel || trigger.event === 'subflow' || c.demo) return { issues, warnings, demo: c.demo }

  const connections = await c.q(
    `select id,status,channel,config,config->>'expiresAt' expires_at, secret<>'' has_secret
     from connections where workspace_id=$1 and channel=$2`,
    [c.wid, channel]
  )
  const connected = connections.filter(
    (account) => resolveChannelState(account) === 'connected' && (channel === 'webchat' || account.has_secret)
  )
  if (!connected.length)
    issues.push(`Connect ${label} in ${channel === 'webchat' ? 'Settings' : 'Channels'} before publishing.`)
  else {
    if (connected.length > 1)
      warnings.push(
        `This trigger applies to all ${connected.length} connected ${label} accounts matching the source.`
      )
    if (channel === 'instagram') {
      const eligible = connected.filter((row) =>
        row.config.unified
          ? (!sends || approved()) &&
            (!events.includes('comment') ||
              (row.config.studioCommentsAt && approved() && testAudience() === ''))
          : !unified() && (!sends || process.env.INSTAGRAM_LIVE_SENDS !== 'false')
      )
      if (!eligible.length)
        issues.push(
          events.includes('comment')
            ? 'Enable Instagram sending and route unmatched comments to Studio under Channels. A test audience restricts this route.'
            : 'Enable Instagram sending and check the account login method under Channels.'
        )
      else if (eligible.length !== connected.length)
        warnings.push(
          'Some connected Instagram accounts cannot use this workflow. Review their routing and send settings.'
        )
      if (events.includes('comment'))
        warnings.push('An account rule matching the same Instagram comment takes priority.')
    }
    const templates = graph.nodes.filter((n) => n.type === 'message' && n.data.template)
    if (templates.length) {
      const approvedRows = await c.q(
        `select name,language,connection_id,body,usable,category,variables,components from whatsapp_templates
         where workspace_id=$1 and connection_id=any($2::uuid[]) and status='APPROVED'`,
        [c.wid, connected.map((row) => row.id)]
      )
      for (const { data } of templates) {
        const { name, language } = data.template
        const approvals = approvedRows.filter(
          (row) =>
            row.name === name && row.language === language && row.body === data.text && supportedTemplate(row)
        )
        if (!approvals.length)
          issues.push(`Sync or replace the approved WhatsApp template ${name} (${language}).`)
        else if (approvals.length < connected.length)
          warnings.push(
            `Some accounts lack WhatsApp approval for ${name} (${language}). Messages on those accounts will be blocked.`
          )
      }
    }
  }
  return { issues, warnings, demo: c.demo }
}

export function studioActions(
  bind: (c: Ctx, f: { id: string; draft: Graph }) => Promise<unknown>
): Record<string, Action> {
  return {
    'flows/propose-edit': {
      role: 'editor',
      read: true,
      run: async (c, input) => {
        const p = flow.extend({ draft: graphSchema, prompt: z.string().trim().min(1).max(2000) }).parse(input)
        const proposal = proposeEdit(p.draft, p.prompt)
        await bind(c, { id: p.id, draft: proposal.draft })
        return proposal
      },
    },
    'flows/check': {
      role: 'editor',
      read: true,
      run: async (c, input) => {
        const p = z.strictObject({ id: z.uuid().optional(), draft: graphSchema }).parse(input)
        if (Buffer.byteLength(JSON.stringify(p.draft)) > 512 * 1024) fail('Keep the workflow under 512 KiB')
        const errors = validateGraph(p.draft)
        if (errors.length) fail(errors[0].message)
        await bind(c, { id: p.id || id(), draft: p.draft })
        return reviewDraft(c, p.draft)
      },
    },
    'flows/drafts': {
      role: 'editor',
      read: true,
      run: async (c, input) =>
        c.q(
          `select revision,name,saved_at,jsonb_array_length(draft->'nodes') as steps
         from flow_drafts where workspace_id=$1 and flow_id=$2 order by revision desc limit 20`,
          [c.wid, flow.parse(input).id]
        ),
    },
    'flows/draft': {
      role: 'editor',
      read: true,
      run: async (c, input) => {
        const p = flow.extend({ revision: z.int().positive() }).parse(input)
        const [snapshot] = await c.q(
          'select revision,name,saved_at,draft from flow_drafts where workspace_id=$1 and flow_id=$2 and revision=$3',
          [c.wid, p.id, p.revision]
        )
        if (!snapshot) fail('This saved draft is unavailable.', 404)
        return snapshot
      },
    },
  }
}
