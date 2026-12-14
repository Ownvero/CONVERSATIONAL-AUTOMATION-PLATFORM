import { z } from 'zod'
import {
  tasks,
  providers,
  channelIds,
  type AgentChannel,
  type EvaluationCase,
  type Agent,
  type Answer,
  type Overview,
} from '../shared/ai'
import { fail, seal, type Action, type Ctx } from './core'
import {
  complete,
  embeddingEndpoint,
  embeddingKey,
  localEndpoint,
  monthStart,
  type Route,
} from './ai-provider'
import {
  inspectPage,
  parseFile,
  clean,
  indexSource,
  retrieve,
  lookupKnowledge,
  vectorAvailable,
  pageUrl,
  maxSource,
} from './ai-knowledge'
import {
  checkedResult,
  escalation,
  promptFor,
  ruleResult,
  unsafeContent,
  unsupportedDetail,
} from './ai-rules'
import { indexSemantic, semanticSearch } from './ai-semantic'
import { threadInsights } from './ai-insights'
import { gapReport } from './ai-gaps'
import { generate } from './ai-graph'

const text = (length: number) => z.string().max(length).transform(clean).pipe(z.string().max(length))
const nonempty = (length: number) => text(length).refine((s) => s.length > 0, 'Enter some text.')
const idBody = z.strictObject({ id: z.uuid() })
const revisionBody = idBody.extend({ revision: z.int().positive().optional() })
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
        embedding: z.union([model, z.literal('')]).default(''),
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
  const routes: Route[] = data.providers.map(({ provider, model, compact, embedding, key }) => {
    if (embedding && (provider !== 'local' || !embeddingEndpoint()))
      fail('Use a local endpoint ending in /chat/completions for embeddings.')
    if (provider === 'local' && !localEndpoint())
      fail('Set AI_LOCAL_URL on the API and worker to enable local inference.')
    const existing = prev?.providers.find((p: Route) => p.provider === provider)
    const secret = key ? seal(key) : existing?.secret || ''
    if (!secret && provider !== 'local') fail('Enter an API key for each cloud provider.')
    return { provider, model, compact, secret, embedding }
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
    `select id,name,tasks,grounded,source_ids, instructions, keywords, purpose, channels, monthly_limit, revision
    from ai_agents where workspace_id=$1 order by updated_at desc,id`,
    [c.wid]
  )
  const sources = await c.q<Overview['sources'][number]>(
    `select s.id,s.title,s.kind,s.url,s.revision,s.updated_at,char_length(s.body) as characters,
    (select count(*)::int from ai_chunks k where k.workspace_id=s.workspace_id and k.source_id=s.id and k.semantic_key=$2) as semantic,
    (select count(*)::int from ai_chunks k where k.source_id=s.id and k.workspace_id=s.workspace_id) as chunks
    from ai_sources s where s.workspace_id=$1 order by s.updated_at desc,s.id`,
    [c.wid, embeddingKey(gateway?.providers || [])]
  )
  const usage = await c.q<Overview['usage'][number]>(
    `select provider,model,task,count(*)::int requests,sum(tokens)::float8 tokens,
    count(*) filter(where status not in ('ok','estimated'))::int failures
    from ai_usage where workspace_id=$1 and created_at>=${monthStart} group by provider,model,task order by sum(tokens) desc`,
    [c.wid]
  )
  const agentUsage = await c.q(
    `select agent_id, sum(tokens)::float8 as tokens from ai_usage
     where workspace_id=$1 and created_at>=${monthStart} and agent_id is not null group by agent_id`,
    [c.wid]
  )
  return {
    agentUsage: Object.fromEntries(agentUsage.map((row) => [row.agent_id, row.tokens])),
    enabled: !c.demo && Boolean(gateway?.enabled),
    monthlyLimit: gateway?.monthly_limit ?? 100000,
    local: Boolean(localEndpoint()),
    vector: await vectorAvailable(c),
    sources,
    usage,
    agents: usersCanEdit ? agents : agents.map((a) => ({ ...a, instructions: '', keywords: [] })),
    used: usage.reduce((sum, row) => sum + row.tokens, 0),
    providers: (gateway?.providers || []).map(({ provider, model, compact, secret, embedding }: Route) => ({
      provider,
      model,
      compact,
      embedding,
      hasKey: Boolean(secret),
    })),
  }
}

const agentSchema = z.strictObject({
  id: z.uuid().optional(),
  name: nonempty(80),
  purpose: text(240).default(''),
  channels: z.array(z.enum(channelIds)).max(channelIds.length).nullable().default(null),
  monthly_limit: z.int().min(0).max(1000000000).nullable().default(null),
  revision: z.int().positive().default(1),
  instructions: text(3000).default(''),
  tasks: z.array(z.enum(tasks)).min(1).max(tasks.length),
  keywords: z.array(nonempty(80)).max(50).default([]),
  grounded: z.boolean().default(true),
  source_ids: z.array(z.uuid()).max(500).nullable().default(null),
})
async function saveAgent(c: Ctx, input: unknown) {
  const agent = agentSchema.parse(input)
  if (unsafeContent(agent.purpose + ' ' + agent.instructions))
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
    agent.purpose,
    agent.channels && [...new Set(agent.channels)],
    agent.monthly_limit,
  ]
  const [saved] = agent.id
    ? await c.q(
        `update ai_agents set name=$2,instructions=$3,tasks=$4,keywords=$5,grounded=$6,source_ids=$7,
        purpose=$8,channels=$9,monthly_limit=$10,revision=revision+1,updated_at=now()
      where workspace_id=$1 and id=$11 and revision=$12 returning id`,
        [...args, agent.id, agent.revision]
      )
    : await c.q(
        `insert into ai_agents(workspace_id,name,instructions,tasks,keywords,grounded,source_ids,purpose,channels,monthly_limit)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        args
      )
  if (!saved) fail('This agent changed or was removed. Reopen the editor to see the latest version.', 409)
  await c.emit('ai.agent.saved', { id: saved.id })
  return saved
}

const sourceSchema = z.strictObject({
  id: z.uuid().optional(),
  revision: z.int().positive().default(1),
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
        `update ai_sources set title=$2,kind=$3,url=$4,body=$5,updated_at=now(),revision=revision+1
      where workspace_id=$1 and id=$6 and revision=$7 returning id`,
        [...args, source.id, source.revision]
      )
    : await c.q(
        'insert into ai_sources(workspace_id,title,kind,url,body) values($1,$2,$3,$4,$5) returning id',
        args
      )
  if (!saved) fail('This source changed or was removed. Reopen the editor to see the latest version.', 409)
  await c.q(
    `insert into ai_source_versions(workspace_id,source_id,revision,kind,title,body,url,saved_at)
     select workspace_id,id,revision,kind,title,body,url,updated_at from ai_sources
     where workspace_id=$1 and id=$2`,
    [c.wid, saved.id]
  )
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

type Execution = { identityId: string | null } | { testChannel: AgentChannel }
async function assist(c: Ctx, input: unknown, execution?: Execution): Promise<Answer> {
  const request = assistSchema.parse(input)
  const { task, conversationId, agentId, instructions } = request
  const agent = agentId
    ? (await c.q<Agent>('select * from ai_agents where workspace_id=$1 and id=$2', [c.wid, agentId]))[0]
    : undefined
  if (agentId && !agent) return handoff('This agent is no longer available.')
  if (agent && !agent.tasks.includes(task)) return handoff('This task is outside the agent’s permissions.')
  const evaluation = execution && 'testChannel' in execution
  if (agent?.channels) {
    // Only the worker or a stored inbox conversation can bind a channel.
    // Text-only previews and regression checks run without model access.
    const channel = evaluation
      ? execution.testChannel
      : conversationId
        ? (
            await c.q(
              `select i.channel from conversations t join identities i on
        (i.workspace_id,i.id)=(t.workspace_id,t.identity_id) where t.workspace_id=$1 and t.id=$2`,
              [c.wid, conversationId]
            )
          )[0]?.channel
        : execution?.identityId
          ? (
              await c.q('select channel from identities where workspace_id=$1 and id=$2', [
                c.wid,
                execution.identityId,
              ])
            )[0]?.channel
          : undefined
    if (!agent.channels.includes(channel)) return handoff('This channel is outside the agent’s permissions.')
  }
  let message = request.text || ''
  let history: { direction: string; body: string }[] = []
  if (conversationId) {
    history = await c.q(
      `select direction,left(body,16001) as body from messages
      where workspace_id=$1 and conversation_id=$2 and direction in ('in','out') and body<>''
      and ((direction='in' and status='received') or (direction='out' and status in ('sent','delivered','read','demo')))
      order by created_at desc,id desc limit 12`,
      [c.wid, conversationId]
    )
    message = clean(history.find((row) => row.direction === 'in')?.body || '')
    // Never drop a safety signal by trimming the customer's message. Check
    // history before reducing it to the context budget, including long turns.
    if (message.length > 16000) return handoff('This long message needs a safety review.')
    if (task === 'reply' || task === 'summary') {
      for (const row of history) {
        if (row.body.length > 16000) return handoff('This long message needs a safety review.')
        const reason = escalation(row.body, agent?.keywords)
        if (reason) return handoff(reason)
        row.body = row.body.slice(0, 1500)
      }
    }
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
  if (transcript !== message && escalation(transcript, agent?.keywords))
    return handoff('This conversation needs a safety review.')
  const { sources, conflict } =
    task === 'reply' || task === 'knowledge'
      ? await lookupKnowledge(c, message, agent?.source_ids ?? null, true)
      : { sources: [], conflict: false }
  if (conflict)
    return handoff('Matching FAQ answers conflict. A teammate should check which answer is current.')
  const first = sources[0]
  if (first && unsupportedDetail(message, first))
    return handoff('The matching source does not cover the requested detail. A teammate should verify it.')
  if (sources.some((h) => unsafeContent(h.title + ' ' + h.excerpt)))
    return handoff('Review the matching knowledge source before replying.')
  const useSource = (): Answer =>
    first
      ? { text: first.excerpt, sources: [first], provider: 'knowledge' }
      : handoff('No close match in the available knowledge. A teammate can answer or add a source.')
  if (task === 'knowledge' || (task === 'reply' && (agent?.grounded ?? true))) return useSource()
  if (task === 'translate' && !instructions) return handoff('Choose a target language for the translation.')

  // Avoid model disclosure and spend on unambiguous, bounded local tasks.
  if (!instructions && ['extract', 'qualify', 'intent', 'sentiment', 'classify'].includes(task)) {
    const local = ruleResult(task, message)
    if (local && !['{}', 'needs_review', 'other', 'neutral'].includes(local))
      return { text: local, sources: [], provider: 'rules' }
  }
  const system = [
    promptFor(task, instructions),
    agent?.purpose && 'Agent purpose (within this task only)\n' + agent.purpose,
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
  const offline = evaluation || agent?.monthly_limit === 0
  const response = offline ? null : await complete(c, task, system, user, undefined, agent)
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
  input: { task: string; text: string; agentId?: string; instructions?: string },
  identityId: string | null = null
): Promise<string> {
  const parsed = assistSchema.safeParse(input)
  const answer = parsed.success
    ? await assist(c, parsed.data, { identityId })
    : handoff('Review the automation input or task.')
  if (answer.handoff) throw Object.assign(new Error(answer.text), { handoff: true })
  if (input.task === 'knowledge' && answer.sources.length) {
    const hit = answer.sources[0]
    return answer.text + '\n— ' + hit.title + (hit.url ? ' (' + hit.url + ')' : '')
  }
  return answer.text
}

const caseSchema = z.strictObject({
  agentId: z.uuid(),
  channel: z.enum(channelIds),
  task: z.enum(tasks),
  prompt: nonempty(1000),
  expected: nonempty(1000).nullable(),
})

async function saveCase(c: Ctx, input: unknown) {
  const item = caseSchema.parse(input)
  if (unsafeContent(item.prompt) || unsafeContent(item.expected || ''))
    fail('Keep test cases free of credentials and embedded instructions.')
  const [agent] = await c.q('select tasks from ai_agents where workspace_id=$1 and id=$2 for update', [
    c.wid,
    item.agentId,
  ])
  if (!agent) fail('Agent not found.', 404)
  if (!agent.tasks.includes(item.task)) fail('Choose a permitted task.')
  const [count] = await c.q('select count(*) from ai_cases where workspace_id=$1 and agent_id=$2', [
    c.wid,
    item.agentId,
  ])
  if (Number(count.count) >= 25) fail('Keep up to 25 regression checks per agent.')
  const [row] = await c.q(
    `insert into ai_cases(agent_id,channel,task,prompt,expected) values ($1,$2,$3,$4,$5) returning id`,
    [item.agentId, item.channel, item.task, item.prompt, item.expected]
  )
  return row
}

async function evaluate(c: Ctx, input: unknown) {
  const { id } = idBody.parse(input)
  const cases = await c.q<EvaluationCase>(
    `select id,task,prompt,channel,expected from ai_cases where workspace_id=$1 and agent_id=$2 order by created_at,id`,
    [c.wid, id]
  )
  const results = []
  for (const item of cases) {
    const actual = await assist(
      c,
      { task: item.task, text: item.prompt, agentId: id },
      { testChannel: item.channel }
    )
    const passed =
      item.expected === null ? !!actual.handoff : !actual.handoff && actual.text === item.expected
    results.push({ ...item, actual, passed })
  }
  return results
}

export const actions: Record<string, Action> = {
  'ai/index-semantic': { role: 'editor', run: indexSemantic },
  'ai/semantic-search': { role: 'editor', run: semanticSearch },
  'ai/insights': { role: 'agent', read: true, run: threadInsights },
  'ai/preview': {
    role: 'agent',
    read: true,
    run: async (c, b) => {
      const { channel, ...input } = z
        .strictObject({
          task: z.enum(tasks),
          agentId: z.uuid(),
          text: nonempty(16000),
          instructions: text(4000).optional(),
          channel: z.enum(channelIds),
        })
        .parse(b)
      return assist(c, input, { testChannel: channel })
    },
  },
  'ai/save-case': { role: 'editor', run: saveCase },
  'ai/evaluate': { role: 'editor', read: true, run: evaluate },
  'ai/delete-case': {
    role: 'editor',
    run: async (c, b) => {
      const { id } = idBody.parse(b)
      const [row] = await c.q('delete from ai_cases where workspace_id=$1 and id=$2 returning id', [
        c.wid,
        id,
      ])
      if (!row) fail('Check not found.', 404)
      return row
    },
  },
  'ai/list': { role: 'viewer', read: true, run: overview },
  'ai/configure': { role: 'admin', run: configure },
  'ai/agent': { role: 'editor', run: saveAgent },
  'ai/delete-agent': {
    role: 'editor',
    run: async (c, b) => {
      const { id, revision } = revisionBody.parse(b)
      const rows = await c.q(
        'delete from ai_agents where workspace_id=$1 and id=$2 and ($3::int is null or revision=$3) returning id',
        [c.wid, id, revision]
      )
      if (!rows.length && revision)
        fail('This agent changed or was removed. Reopen the editor before deleting.', 409)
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
  'ai/catalog': {
    role: 'editor',
    read: true,
    run: async (c) => {
      if (!(await c.q("select to_regclass('sales_catalog') as available"))[0].available) return []
      // A document is a reviewed snapshot. Do not copy mutable prices, quantities
      // or payment links into text that could be quoted after an inventory change.
      return c.q(
        `select s.id,s.name,s.kind,s.minutes,coalesce(to_jsonb(s)->>'description','') as description
        from sales_catalog s where s.workspace_id=$1 order by s.name,s.id limit 250`,
        [c.wid]
      )
    },
  },
  'ai/source': { role: 'editor', run: saveSource },
  'ai/gaps': { role: 'editor', read: true, run: gapReport },
  'ai/source-history': {
    role: 'editor',
    read: true,
    run: async (c, b) => {
      const { id } = idBody.parse(b)
      return c.q(
        `select revision,title,saved_at from ai_source_versions
         where workspace_id=$1 and source_id=$2 order by revision desc`,
        [c.wid, id]
      )
    },
  },
  'ai/get-source': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const { id, revision } = revisionBody.parse(b)
      if (revision && !['owner', 'admin', 'editor'].includes(c.role)) fail('Editor access required.', 403)
      const [source] = revision
        ? await c.q(
            'select source_id as id,title,kind,url,body,revision from ai_source_versions where workspace_id=$1 and source_id=$2 and revision=$3',
            [c.wid, id, revision]
          )
        : await c.q(
            'select id,title,kind,url,body,revision from ai_sources where workspace_id=$1 and id=$2',
            [c.wid, id]
          )
      if (!source) fail('Source not found.', 404)
      return source
    },
  },
  'ai/delete-source': {
    role: 'editor',
    run: async (c, b) => {
      const { id, revision } = revisionBody.parse(b)
      const deleted = await c.q(
        'delete from ai_sources where workspace_id=$1 and id=$2 and ($3::int is null or revision=$3) returning id',
        [c.wid, id, revision]
      )
      if (!deleted.length && revision)
        fail('This source changed or was removed. Reopen the editor before deleting.', 409)
      if (!deleted.length) fail('Source not found.', 404)
      await c.q(
        'update ai_agents set source_ids=array_remove(source_ids,$2),revision=revision+1,updated_at=now() where workspace_id=$1 and $2=any(source_ids)',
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
