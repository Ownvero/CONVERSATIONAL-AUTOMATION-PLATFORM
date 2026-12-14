import type { Agent, Provider, Task } from '../shared/ai'
import type { Ctx } from './core'
import { fail, hash, tenant, unseal } from './core'
import { safeFetch } from './safe'

export type Route = { provider: Provider; model: string; compact: string; secret: string; embedding?: string }
type Request = { url: string; headers: Record<string, string>; body: string; local: boolean }
type Transport = (request: Request) => Promise<{ status: number; body: string }>
type Operation = Task | 'generate' | 'embed'

export const monthStart = "date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'"
const compactTasks = new Set(['classify', 'qualify', 'sentiment', 'intent', 'extract'])

/** Only a deployment operator can set the destination for private inference. */
export function localEndpoint() {
  try {
    const url = new URL(process.env.AI_LOCAL_URL || '')
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search)
      return ''
    return url.href
  } catch {
    return ''
  }
}

export function providerRequest(
  provider: Provider,
  model: string,
  key: string,
  system: string,
  user: string,
  limit: number
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  let url: string
  let body: unknown
  switch (provider) {
    case 'anthropic':
      url = 'https://api.anthropic.com/v1/messages'
      headers['anthropic-version'] = '2023-06-01'
      headers['x-api-key'] = key
      body = { model, system, max_tokens: limit, messages: [{ role: 'user', content: user }] }
      break
    case 'gemini':
      url =
        'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(model) +
        ':generateContent'
      headers['x-goog-api-key'] = key
      body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: limit },
      }
      break
    default:
      url =
        provider === 'local'
          ? localEndpoint()
          : provider === 'openai'
            ? 'https://api.openai.com/v1/chat/completions'
            : 'https://api.x.ai/v1/chat/completions'
      if (!url) throw Error('Local inference is unavailable')
      if (key) headers.authorization = 'Bearer ' + key
      body = {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        ...(provider === 'openai' ? { max_completion_tokens: limit, store: false } : { max_tokens: limit }),
      }
  }
  return { url, headers, body: JSON.stringify(body), local: provider === 'local' }
}

export function providerResult(provider: Provider, data: any) {
  let text: unknown
  let tokens: unknown
  let stopped = false
  switch (provider) {
    case 'anthropic':
      text = data?.content
        ?.filter((p: any) => p.type === 'text')
        .map((p: any) => p.text)
        .join('')
      tokens =
        data?.usage?.input_tokens +
        data?.usage?.output_tokens +
        (data?.usage?.cache_creation_input_tokens || 0) +
        (data?.usage?.cache_read_input_tokens || 0)
      stopped = Boolean(
        (data?.stop_reason && !['end_turn', 'stop_sequence'].includes(data.stop_reason)) ||
        data?.content?.some((p: any) => !['text', 'thinking', 'redacted_thinking'].includes(p?.type))
      )
      break
    case 'gemini': {
      const first = data?.candidates?.[0]
      text = first?.content?.parts
        ?.filter((p: any) => !p.thought)
        .map((p: any) => p.text)
        .join('')
      tokens = data?.usageMetadata?.totalTokenCount
      stopped = Boolean(
        data?.promptFeedback?.blockReason ||
        (first?.finishReason && first.finishReason !== 'STOP') ||
        first?.content?.parts?.some(
          (p: any) => p?.functionCall || p?.functionResponse || p?.executableCode || p?.codeExecutionResult
        )
      )
      break
    }
    default: {
      const first = data?.choices?.[0]
      text = first?.message?.content
      tokens = data?.usage?.total_tokens
      stopped = Boolean(
        first?.message?.refusal ||
        first?.message?.tool_calls ||
        first?.message?.function_call ||
        (first?.finish_reason && first.finish_reason !== 'stop')
      )
    }
  }
  return {
    text: typeof text === 'string' && !stopped ? text.trim() : '',
    stopped,
    tokens:
      typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0 && tokens < 1_000_000_000
        ? tokens
        : null,
  }
}

async function request({ url, headers, body, local }: Request) {
  const limit = 256 * 1024
  const timeout = 12_000
  if (!local) return safeFetch(url, { method: 'POST', headers, body, limit, timeout })
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
  const reader = res.body?.getReader()
  if (!reader) throw Error('Empty response')
  const data: Buffer[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > limit) throw Error('Oversized response')
      data.push(Buffer.from(chunk.value))
    }
  } finally {
    await reader.cancel()
  }
  return { status: res.status, body: Buffer.concat(data).toString('utf8') }
}

/**
 * Commit a reservation before any paid request. A worker crash, timeout or
 * outer transaction rollback retains the upper estimate in the ledger.
 * The single gateway row serializes reservations per workspace only.
 */
type AgentRevision = Pick<Agent, 'id' | 'revision'>
async function reserve(
  wid: string,
  route: Route,
  task: Operation,
  model: string,
  estimate: number,
  agent?: AgentRevision
) {
  return tenant(wid, async (c) => {
    if (c.demo) return null
    const [config] = await c.q('select * from ai_gateways where workspace_id=$1 for update', [wid])
    if (
      !config?.enabled ||
      !config.providers.some(
        (p: Route) =>
          p.provider === route.provider &&
          p.secret === route.secret &&
          p.model === route.model &&
          p.compact === route.compact &&
          p.embedding === route.embedding
      )
    )
      return null
    const policy =
      agent &&
      (
        await c.q(
          'select monthly_limit from ai_agents where workspace_id=$1 and id=$2 and revision=$3 for share',
          [wid, agent.id, agent.revision]
        )
      )[0]
    // Recheck after waiting for the gateway lock, including on provider fallback.
    if (agent && !policy) return null
    const [spent] = await c.q(
      `select coalesce(sum(tokens),0) as total,
       coalesce(sum(tokens) filter(where agent_id=$2),0) as agent_total from ai_usage
      where workspace_id=$1 and created_at>=${monthStart}`,
      [wid, agent?.id || null]
    )
    const allowed =
      Number(spent.total) + estimate <= config.monthly_limit &&
      (policy?.monthly_limit == null || Number(spent.agent_total) + estimate <= policy.monthly_limit)
    const [row] = await c.q(
      `insert into ai_usage(workspace_id,provider,model,task,tokens,status,agent_id)
      values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [
        wid,
        route.provider,
        model,
        task,
        allowed ? estimate : 0,
        allowed ? 'reserved' : 'blocked',
        agent?.id || null,
      ]
    )
    return allowed ? (row.id as string) : null
  })
}

type Outcome = { provider: Provider; text: string } | null
export async function complete(
  c: Ctx,
  task: Exclude<Operation, 'embed'>,
  system: string,
  user: string,
  transport: Transport = request,
  agent?: AgentRevision
): Promise<Outcome> {
  if (c.demo) return null
  const [config] = await c.q('select providers from ai_gateways where workspace_id=$1 and enabled', [c.wid])
  if (!config) return null
  const maxOutput = task === 'generate' ? 1750 : compactTasks.has(task) ? 450 : 1000
  const estimate = Buffer.byteLength(system) + Buffer.byteLength(user) + maxOutput + 256
  for (const route of config.providers as Route[]) {
    if (route.provider === 'local' && !localEndpoint()) continue
    const model = (compactTasks.has(task) && route.compact) || route.model
    let attempt: string | null
    try {
      attempt = await reserve(c.wid, route, task, model, estimate, agent)
    } catch {
      return null
    }
    if (!attempt) return null
    let tokens = estimate
    let status = 'failed'
    let stopped = false
    let text = ''
    try {
      const key = route.secret ? unseal(route.secret) : ''
      const res = await transport(providerRequest(route.provider, model, key, system, user, maxOutput))
      if (res.status >= 200 && res.status < 300) {
        const parsed = providerResult(route.provider, JSON.parse(res.body))
        tokens = parsed.tokens ?? estimate
        stopped = parsed.stopped
        text = parsed.text
        if (text) status = parsed.tokens ? 'ok' : 'estimated'
      } else if ([400, 401, 403, 404, 429].includes(res.status)) {
        status = 'rejected'
        tokens = 0
      }
    } catch {
      // Never log credentials, model data or provider errors.
    }
    try {
      await settle(c.wid, attempt, status, tokens)
    } catch {
      return null
    }
    if (stopped) return null
    if (text) return { provider: route.provider, text }
  }
  return null
}

function settle(wid: string, attempt: string, status: string, tokens: number) {
  return tenant(wid, (x) =>
    x.q(
      `update ai_usage set status=$3,tokens=$4
     where workspace_id=$1 and id=$2 and status='reserved'`,
      [x.wid, attempt, status, tokens]
    )
  )
}

// Never accept a destination from a workspace, source or model. Only the
// companion endpoint of the operator-configured local chat URL is supported.
export function embeddingEndpoint() {
  const chat = localEndpoint()
  return chat.endsWith('/chat/completions') ? chat.slice(0, -'/chat/completions'.length) + '/embeddings' : ''
}
export function embeddingKey(routes: Route[]) {
  const model = routes.find((r) => r.provider === 'local')?.embedding
  const url = embeddingEndpoint()
  return model && url ? hash(JSON.stringify([url, model])) : null
}

function normalizeVectors(result: unknown, count: number) {
  if (!Array.isArray(result) || result.length !== count) throw Error()
  const vectors: number[][] = []
  for (const row of result) {
    const { index, embedding } = row
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= count ||
      vectors[index] ||
      !Array.isArray(embedding) ||
      embedding.length < 8 ||
      embedding.length > 1024 ||
      !embedding.every(Number.isFinite)
    )
      throw Error()
    const magnitude = Math.hypot(...embedding)
    if (!Number.isFinite(magnitude) || magnitude === 0) throw Error()
    vectors[index] = embedding.map((value) => value / magnitude)
  }
  if (vectors.some((row) => row.length !== vectors[0].length)) throw Error()
  return vectors
}

export async function embed(c: Ctx, route: Route, input: string[]) {
  const url = embeddingEndpoint()
  const model = route.embedding
  if (c.demo || !url || !model || route.provider !== 'local' || !input.length || input.length > 8)
    fail('Local embeddings are unavailable.')
  const body = JSON.stringify({ model, input })
  const estimate = Buffer.byteLength(body) + 256
  const attempt = await reserve(c.wid, route, 'embed', model, estimate)
  if (!attempt) fail('Check your model settings and remaining token budget.')
  let status = 'failed'
  let tokens = estimate
  let vectors: number[][] | undefined
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (route.secret) headers.authorization = 'Bearer ' + unseal(route.secret)
    const response = await request({ url, headers, body, local: true })
    if (response.status === 200) {
      const parsed = JSON.parse(response.body)
      vectors = normalizeVectors(parsed.data, input.length)
      const used = parsed.usage?.total_tokens
      if (Number.isSafeInteger(used) && used > 0 && used < 1_000_000_000) {
        tokens = used
        status = 'ok'
      } else status = 'estimated'
    } else if ([400, 401, 403, 404, 429].includes(response.status)) {
      status = 'rejected'
      tokens = 0
    }
  } catch {
    // Fail closed and retain the estimate for ambiguous or malformed results.
  }
  await settle(c.wid, attempt, status, tokens)
  if (!vectors) fail('Embedding request failed. Check the local model and its output dimensions.', 502)
  return vectors
}
