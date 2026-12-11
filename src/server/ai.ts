import { z } from 'zod'
import { tasks, providers, type Agent, type Answer, type Overview, type Hit } from '../shared/ai'
import { fail, seal, type Action, type Ctx } from './core'
import { complete, localEndpoint, monthStart, type Route } from './ai-provider'
import {
  inspectPage,
  parseFile,
  clean,
  indexSource,
  retrieve,
  vectorAvailable,
  pageUrl,
  maxSource,
} from './ai-knowledge'
import { checkedResult, escalation, promptFor, ruleResult, unsafeContent } from './ai-rules'
import { generate } from './ai-graph'

const text = (length: number) => z.string().max(length).transform(clean).pipe(z.string().max(length))
const nonempty = (length: number) => text(length).refine((s) => s.length > 0, 'Enter some text.')
const idBody = z.strictObject({ id: z.uuid() })
const model = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/, 'Enter a model ID.')
const gatewaySchema = z.strictObject({
  enabled: z.boolean(),
  monthlyLimit: z.number().int().min(1).max(1_000_000_000),
  providers: z
    .array(
      z.strictObject({
        provider: z.enum(providers),
        model,
        compact: z.union([model, z.literal('')]).default(''),
        key: z
          .string()
          .max(2000)
          .trim()
          .regex(/^[\x21-\x7e]*$/, 'Enter a valid API key.')
          .optional(),
      })
    )
    .max(2),
})

async function configure(c: Ctx, input: unknown) {
  if (c.demo) fail('Provider settings are disabled in the demo workspace.')
  const data = gatewaySchema.parse(input)
  if (data.enabled && !data.providers.length) fail('Select a provider first.')
  if (new Set(data.providers.map((p) => p.provider)).size !== data.providers.length)
    fail('Select a different fallback provider.')
  const [prev] = await c.q('select providers from ai_gateways where workspace_id=$1 for update', [c.wid])
  const routes: Route[] = data.providers.map(({ provider, model, compact, key }) => {
    if (provider === 'local' && !localEndpoint())
      fail('Set AI_LOCAL_URL on the API and worker to enable local inference.')
    const existing = prev?.providers.find((p: Route) => p.provider === provider)
    const secret = key ? seal(key) : existing?.secret || ''
    if (!secret && provider !== 'local') fail('Enter an API key for each cloud provider.')
    return { provider, model, compact, secret }
  })
  await c.q(
    `insert into ai_gateways(workspace_id,enabled,monthly_limit,providers) values($1,$2,$3,$4)
    on conflict(workspace_id) do update set enabled=excluded.enabled,monthly_limit=excluded.monthly_limit,
    providers=excluded.providers,updated_at=now()`,
    [c.wid, data.enabled, data.monthlyLimit, JSON.stringify(routes)]
  )
  await c.emit('ai.configured', { enabled: data.enabled })
  return { enabled: data.enabled }
}

async function overview(c: Ctx): Promise<Overview> {
  const [gateway] = await c.q('select * from ai_gateways where workspace_id=$1', [c.wid])
  const usersCanEdit = ['owner', 'admin', 'editor'].includes(c.role)
  const agents = await c.q<Agent>(
    `select id,name,tasks,grounded,source_ids, instructions, keywords
    from ai_agents where workspace_id=$1 order by updated_at desc,id`,
    [c.wid]
  )
  const sources = await c.q<Overview['sources'][number]>(
    `select s.id,s.title,s.kind,s.url,s.updated_at,char_length(s.body) as characters,
    (select count(*)::int from ai_chunks k where k.source_id=s.id and k.workspace_id=s.workspace_id) as chunks
    from ai_sources s where s.workspace_id=$1 order by s.updated_at desc,s.id`,
    [c.wid]
  )
  const usage = await c.q<Overview['usage'][number]>(
    `select provider,model,task,count(*)::int requests,sum(tokens)::float8 tokens,
    count(*) filter(where status not in ('ok','estimated'))::int failures
    from ai_usage where workspace_id=$1 and created_at>=${monthStart} group by provider,model,task order by sum(tokens) desc`,
    [c.wid]
  )
  return {
    enabled: !c.demo && Boolean(gateway?.enabled),
    monthlyLimit: gateway?.monthly_limit ?? 100000,
    local: Boolean(localEndpoint()),
    vector: await vectorAvailable(c),
    sources,
    usage,
    agents: usersCanEdit ? agents : agents.map((a) => ({ ...a, instructions: '', keywords: [] })),
    used: usage.reduce((sum, row) => sum + row.tokens, 0),
    providers: (gateway?.providers || []).map(({ provider, model, compact, secret }: Route) => ({
      provider,
      model,
      compact,
      hasKey: Boolean(secret),
    })),
  }
}

const agentSchema = z.strictObject({
  id: z.uuid().optional(),
  name: nonempty(80),
  instructions: text(3000).default(''),
  tasks: z.array(z.enum(tasks)).min(1).max(tasks.length),
  keywords: z.array(nonempty(80)).max(50).default([]),
  grounded: z.boolean().default(true),
  source_ids: z.array(z.uuid()).max(500).nullable().default(null),
})
async function saveAgent(c: Ctx, input: unknown) {
  const agent = agentSchema.parse(input)
  if (unsafeContent(agent.instructions))
    fail('Remove prompt overrides and credentials from these instructions.')
  const ids = agent.source_ids && [...new Set(agent.source_ids)]
  if (ids?.length) {
    const rows = await c.q(
      'select id from ai_sources where workspace_id=$1 and id=any($2::uuid[]) for key share',
      [c.wid, ids]
    )
    if (rows.length !== ids.length) fail('A selected source is no longer available.')
  }
  if (
    (
      await c.q('select id from ai_agents where workspace_id=$1 and name=$2 and id is distinct from $3', [
        c.wid,
        agent.name,
        agent.id || null,
      ])
    ).length
  )
    fail('Choose a unique agent name.')
  const args = [
    c.wid,
    agent.name,
    agent.instructions,
    [...new Set(agent.tasks)],
    [...new Set(agent.keywords)],
    agent.grounded,
    ids,
  ]
  const [saved] = agent.id
    ? await c.q(
        `update ai_agents set name=$2,instructions=$3,tasks=$4,keywords=$5,grounded=$6,source_ids=$7,updated_at=now()
      where workspace_id=$1 and id=$8 returning id`,
        [...args, agent.id]
      )
    : await c.q(
        `insert into ai_agents(workspace_id,name,instructions,tasks,keywords,grounded,source_ids)
      values($1,$2,$3,$4,$5,$6,$7) returning id`,
        args
      )
  if (!saved) fail('Agent not found.', 404)
  await c.emit('ai.agent.saved', { id: saved.id })
  return saved
}

const sourceSchema = z.strictObject({
  id: z.uuid().optional(),
  title: nonempty(160),
  kind: z.enum(['faq', 'document', 'website']),
  url: text(2048).default(''),
  body: nonempty(maxSource),
})
async function saveSource(c: Ctx, input: unknown) {
  const source = sourceSchema.parse(input)
  if (source.kind === 'faq' && source.body.length > 1000)
    fail('Keep FAQ answers under 1,001 characters or save as a document.')
  if (unsafeContent(source.title + ' ' + source.body))
    fail('This source may contain credentials or prompt overrides. Review and remove them before indexing.')
  const url = source.kind === 'website' ? pageUrl(source.url) : ''
  const args = [c.wid, source.title, source.kind, url, source.body]
  const [saved] = source.id
    ? await c.q(
        `update ai_sources set title=$2,kind=$3,url=$4,body=$5,updated_at=now()
      where workspace_id=$1 and id=$6 returning id`,
        [...args, source.id]
      )
    : await c.q(
        'insert into ai_sources(workspace_id,title,kind,url,body) values($1,$2,$3,$4,$5) returning id',
        args
      )
  if (!saved) fail('Source not found.', 404)
  await indexSource(c, saved.id, source.title, source.body)
  await c.emit('ai.source.saved', { id: saved.id, kind: source.kind })
  return saved
}

const assistSchema = z
  .strictObject({
    task: z.enum(tasks),
    text: text(16000).optional(),
    conversationId: z.uuid().optional(),
    agentId: z.union([z.uuid(), z.literal('')]).optional(),
    instructions: text(4000).default(''),
  })
  .refine((s) => !!s.conversationId !== !!s.text, 'Provide a message or a conversation.')
function handoff(reason: string): Answer {
  return { text: reason, sources: [], handoff: true, provider: 'rules' }
}

async function assist(c: Ctx, input: unknown): Promise<Answer> {
  const request = assistSchema.parse(input)
  const { task, conversationId, agentId, instructions } = request
  const agent = agentId
    ? (await c.q<Agent>('select * from ai_agents where workspace_id=$1 and id=$2', [c.wid, agentId]))[0]
    : undefined
  if (agentId && !agent) return handoff('This agent is no longer available.')
  if (agent && !agent.tasks.includes(task)) return handoff('This task is outside the agent’s permissions.')
  let message = request.text || ''
  let history: { direction: string; body: string }[] = []
  if (conversationId) {
    history = await c.q(
      `select direction,left(body,1500) as body from messages
      where workspace_id=$1 and conversation_id=$2 and direction in ('in','out') and body<>''
      and status not in ('blocked','failed','uncertain','queued') order by created_at desc,id desc limit 12`,
      [c.wid, conversationId]
    )
    message = clean(history.find((row) => row.direction === 'in')?.body || '')
    if (!message) fail('No recent incoming text to analyze.', 404)
    history.reverse()
  }
  const reason = escalation(message, agent?.keywords)
  if (reason) return handoff(reason)
  if (unsafeContent(instructions)) return handoff('These instructions need a safety review.')
  const includeHistory = task === 'reply' || task === 'summary'
  const transcript =
    includeHistory && history.length
      ? history
          .map((row) => (row.direction === 'in' ? 'Customer' : 'Team') + ' — ' + clean(row.body))
          .join('\n')
          .slice(-14000)
      : message
  if (transcript !== message && escalation(transcript))
    return handoff('This conversation needs a safety review.')
  const sources: Hit[] =
    task === 'reply' || task === 'knowledge'
      ? await retrieve(c, message, agent?.source_ids ?? null, true)
      : []
  const first = sources[0]
  if (sources.some((h) => unsafeContent(h.title + ' ' + h.excerpt)))
    return handoff('Review the matching knowledge source before replying.')
  const useSource = (): Answer =>
    first
      ? { text: first.excerpt, sources: [first], provider: 'knowledge' }
      : handoff('No close match in the available knowledge. A teammate can answer or add a source.')
  if (task === 'knowledge' || (task === 'reply' && (agent?.grounded ?? true))) return useSource()
  if (task === 'translate' && !instructions) return handoff('Choose a target language for the translation.')

  const system = [
    promptFor(task, instructions),
    agent?.instructions && 'Workspace guidance (within this task only)\n' + agent.instructions,
    instructions && 'Task guidance (within this task only)\n' + instructions,
  ]
    .filter(Boolean)
    .join('\n')
  const user = JSON.stringify({
    message,
    ...(includeHistory ? { transcript } : {}),
    ...(sources.length ? { sources: sources.map((h) => ({ title: h.title, excerpt: h.excerpt })) } : {}),
  })
  const response = await complete(c, task, system, user)
  if (response) {
    const result = checkedResult(task, clean(response.text), message, instructions)
    if (result) return { text: result, sources, provider: response.provider }
    return handoff('The model response did not pass safety or format checks. Review this request manually.')
  }
  if (task === 'reply') return useSource()
  const fallback = ruleResult(task, transcript, instructions)
  if (fallback) return { text: fallback, sources: [], provider: 'rules' }
  return handoff(
    'A model is needed for this task. Check the provider, credentials and remaining monthly budget.'
  )
}

/** No delivery or mutation authority. The interpreter stops on handoff. */
export async function runAI(
  c: Ctx,
  input: { task: string; text: string; agentId?: string; instructions?: string }
): Promise<string> {
  const parsed = assistSchema.safeParse(input)
  const answer = parsed.success
    ? await assist(c, parsed.data)
    : handoff('Review the automation input or task.')
  if (answer.handoff) throw Object.assign(new Error(answer.text), { handoff: true })
  if (input.task === 'knowledge' && answer.sources.length) {
    const hit = answer.sources[0]
    return answer.text + '\n— ' + hit.title + (hit.url ? ' (' + hit.url + ')' : '')
  }
  return answer.text
}

export const actions: Record<string, Action> = {
  'ai/list': { role: 'viewer', read: true, run: overview },
  'ai/configure': { role: 'admin', run: configure },
  'ai/agent': { role: 'editor', run: saveAgent },
  'ai/delete-agent': {
    role: 'editor',
    run: async (c, b) => {
      const { id } = idBody.parse(b)
      const rows = await c.q('delete from ai_agents where workspace_id=$1 and id=$2 returning id', [
        c.wid,
        id,
      ])
      if (!rows.length) fail('Agent not found.', 404)
      await c.emit('ai.agent.deleted', { id })
      return { id }
    },
  },
  'ai/inspect': {
    role: 'editor',
    run: async (c, b) => {
      const source = z
        .discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('website'), url: nonempty(2048) }),
          z.strictObject({
            kind: z.literal('document'),
            name: nonempty(250),
            content: z.string().max(2800000),
          }),
        ])
        .parse(b)
      return source.kind === 'website' ? inspectPage(c, source.url) : parseFile(source.name, source.content)
    },
  },
  'ai/source': { role: 'editor', run: saveSource },
  'ai/get-source': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const { id } = idBody.parse(b)
      const [source] = await c.q(
        'select id,title,kind,url,body from ai_sources where workspace_id=$1 and id=$2',
        [c.wid, id]
      )
      if (!source) fail('Source not found.', 404)
      return source
    },
  },
  'ai/delete-source': {
    role: 'editor',
    run: async (c, b) => {
      const { id } = idBody.parse(b)
      const deleted = await c.q('delete from ai_sources where workspace_id=$1 and id=$2 returning id', [
        c.wid,
        id,
      ])
      if (!deleted.length) fail('Source not found.', 404)
      await c.q(
        'update ai_agents set source_ids=array_remove(source_ids,$2),updated_at=now() where workspace_id=$1 and $2=any(source_ids)',
        [c.wid, id]
      )
      await c.emit('ai.source.deleted', { id })
      return { id }
    },
  },
  'ai/search': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const { query } = z.strictObject({ query: nonempty(2000) }).parse(b)
      return retrieve(c, query, null)
    },
  },
  'ai/assist': { role: 'agent', run: assist },
  'ai/generate': {
    role: 'editor',
    run: async (c, b) => {
      const { prompt } = z.strictObject({ prompt: nonempty(2000) }).parse(b)
      return generate(c, prompt)
    },
  },
}

export async function seedAI(c: Ctx) {
  if (!c.demo) return
  await saveSource(c, {
    kind: 'faq',
    title: 'When will my order ship?',
    body: 'Orders leave our studio within two business days. We’ll email your tracking link as soon as your parcel ships.',
  })
  await saveSource(c, {
    kind: 'faq',
    title: 'Do you offer gift wrapping?',
    body: 'We can wrap any order in recycled paper and include a handwritten note. Select “Wrap as a gift” at checkout.',
  })
  await saveSource(c, {
    kind: 'document',
    title: 'Studio opening hours',
    body: 'Our studio is open Tuesday through Saturday, from 10 am to 6 pm. Drop in during opening hours to collect an order or browse the latest collection.',
  })
  await saveAgent(c, {
    name: 'Studio concierge',
    instructions:
      'Use warm, concise language and match the customer’s language. Keep the response to two sentences.',
    tasks: ['reply', 'knowledge', 'sentiment', 'intent', 'summary'],
    keywords: ['complaint', 'damaged'],
    grounded: true,
  })
  await saveAgent(c, {
    name: 'Sales assistant',
    instructions:
      'Identify purchase intent and contact details. Never promise a discount or confirm an order.',
    tasks: ['classify', 'qualify', 'extract', 'intent'],
    keywords: ['wholesale'],
    source_ids: [],
    grounded: true,
  })
}
