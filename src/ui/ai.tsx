'use client'
import { useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Bot,
  ChartNoAxesColumn,
  ChevronRight,
  FileSearch,
  FlaskConical,
  Headphones,
  Layers,
  MessagesSquare,
  Pencil,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react'
import {
  agentChannels,
  channelIds,
  type AgentChannel,
  providerLabels,
  taskLabels,
  tasks,
  type Agent,
  type Answer,
  type Hit,
  type Overview,
  type Provider,
  type Source,
  type Task,
} from '../shared/ai'
import { AgentDialog, ProvidersDialog, SourceDialog, UsageDialog, failure, kinds } from './ai-dialogs'
import { api, Badge, Button, Empty, ErrorBox, Loading, Page, useApp, useData } from './kit'
import { Checks, KnowledgeGaps } from './ai-review'
import './ai.css'

const canEdit = (role: string) => ['owner', 'admin', 'editor'].includes(role)
function Status({ data, show }: { data: Overview; show: () => void }) {
  const provider = data.providers[0]
  const active = data.enabled && provider
  return (
    <div className="card ai-status">
      <div className="row ai-wide">
        <span className="ai-orb">
          <Layers size={19} />
        </span>
        <div className="ai-wide">
          <div className="ai-bold">
            {active
              ? providerLabels[provider.provider] + ' · ' + provider.model
              : 'Local rules and knowledge'}
          </div>
          <small className="muted">
            {active
              ? data.providers[1]
                ? 'Fallback to ' + providerLabels[data.providers[1].provider]
                : 'Single model provider'
              : 'Model calls are off'}
          </small>
        </div>
      </div>
      <div className="ai-budget">
        <div className="row ai-between">
          <span>Monthly tokens</span>
          <span>
            {data.used.toLocaleString()} / {data.monthlyLimit.toLocaleString()}
          </span>
        </div>
        <progress
          aria-label="Monthly token budget"
          value={Math.min(data.used, data.monthlyLimit)}
          max={data.monthlyLimit}
        />
      </div>
      <Button variant="outline" size="sm" onClick={show}>
        <ChartNoAxesColumn size={15} />
        View usage
      </Button>
    </div>
  )
}
const hint: Partial<Record<Task, string>> = {
  classify: 'Labels: Pricing, Support, Feedback',
  translate: 'Spanish',
  reply: 'Keep the answer brief',
  qualify: 'Qualify customers who want a demo',
  summary: 'Highlight any open questions',
}
function Playground({ data, agent, reload }: { data: Overview; agent?: Agent; reload: () => void }) {
  const available = agent?.tasks || tasks
  const [task, choose] = useState<Task>(available[0])
  const [testChannel, setTestChannel] = useState<AgentChannel>(agent?.channels?.[0] || 'instagram')
  const [checks, showChecks] = useState(false)
  const { user } = useApp()
  const models = data.enabled && !agent?.channels && agent?.monthly_limit !== 0
  const [message, setMessage] = useState('')
  const [instructions, setInstructions] = useState('')
  const [answer, setAnswer] = useState<Answer>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const direct = task === 'knowledge' || (task === 'reply' && (agent?.grounded ?? true))
  async function run() {
    setBusy(true)
    setError('')
    setAnswer(undefined)
    try {
      setAnswer(
        await api(agent?.channels ? 'ai/preview' : 'ai/assist', {
          ...(agent?.channels ? { channel: testChannel } : {}),
          text: message,
          task,
          instructions: direct ? '' : instructions,
          agentId: agent?.id,
        })
      )
      reload()
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Agent playground" className="card ai-aside stack">
      <div className="row">
        <FlaskConical size={18} />
        <h2>Test {agent?.name || 'workspace defaults'}</h2>
      </div>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        {agent?.channels && (
          <label className="field">
            Preview channel
            <select
              value={testChannel}
              disabled={busy}
              onChange={(e) => {
                setAnswer(undefined)
                setTestChannel(e.target.value as AgentChannel)
              }}
            >
              {channelIds.map((k) => (
                <option key={k} value={k}>
                  {agentChannels[k]}
                </option>
              ))}
            </select>
            <small className="muted">Channel previews use local rules and knowledge only.</small>
          </label>
        )}
        <label className="field">
          Task
          <select
            value={task}
            disabled={busy}
            onChange={(e) => {
              choose(e.target.value as Task)
              setInstructions('')
              setAnswer(undefined)
            }}
          >
            {available.map((t) => (
              <option key={t} value={t}>
                {taskLabels[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Customer message
          <textarea
            rows={4}
            maxLength={16000}
            required
            value={message}
            disabled={busy}
            placeholder={direct ? 'Ask a question about a saved source' : 'Enter a message to analyze'}
            onChange={(e) => {
              setMessage(e.target.value)
              setAnswer(undefined)
            }}
          />
        </label>
        {!direct && (models || task === 'classify' || task === 'translate') && (
          <label className="field">
            {task === 'translate'
              ? 'Target language'
              : task === 'classify'
                ? 'Labels or instructions'
                : 'Extra instructions'}
            <input
              value={instructions}
              disabled={busy}
              required={task === 'translate'}
              maxLength={4000}
              placeholder={hint[task] || 'Optional'}
              onChange={(e) => {
                setInstructions(e.target.value)
                setAnswer(undefined)
              }}
            />
          </label>
        )}
        {task === 'translate' && !models ? (
          <div className="ai-notice">
            Translation requires model access. For channel-restricted agents, use a permitted Inbox thread.
          </div>
        ) : (
          <Button type="submit" disabled={busy || !message.trim()}>
            <Play size={15} />
            {busy ? 'Running…' : 'Run test'}
          </Button>
        )}
        <small className="muted">
          {direct
            ? 'Direct match from saved knowledge.'
            : models
              ? 'This test may use model tokens.'
              : 'Uses local rules.'}{' '}
          No message will be sent.
        </small>
      </form>
      <ErrorBox error={error} />
      <div aria-live="polite">
        {answer && (
          <div className="ai-result stack">
            <div className="row ai-between">
              <strong>{answer.handoff ? 'Human review' : 'Result'}</strong>
              <Badge tone={answer.handoff ? 'amber' : 'green'}>
                {answer.handoff
                  ? 'Handoff'
                  : answer.provider === 'rules'
                    ? 'Local rules'
                    : answer.provider === 'knowledge'
                      ? 'Knowledge'
                      : providerLabels[answer.provider as Provider]}
              </Badge>
            </div>
            <div className="ai-pre">{answer.text}</div>
            {answer.sources.map((hit) => (
              <span key={hit.id} className="row muted">
                <BookOpen size={14} />
                <span>{hit.title}</span> · v{hit.revision}
              </span>
            ))}
          </div>
        )}
      </div>
      {agent && canEdit(user.role) && (
        <Button variant="outline" onClick={() => showChecks(true)}>
          Regression checks
        </Button>
      )}
      {agent && checks && <Checks agent={agent} close={() => showChecks(false)} />}
    </section>
  )
}
function AgentRow({
  agent,
  used,
  selected,
  select,
  edit,
}: {
  agent: Agent
  used: number
  selected: boolean
  select: () => void
  edit?: () => void
}) {
  const Icon = agent.tasks.includes('reply') ? Headphones : agent.tasks.includes('qualify') ? Sparkles : Bot
  return (
    <div className={'ai-agent' + (selected ? ' ai-selected' : '')}>
      <button type="button" className="ai-pick" aria-pressed={selected} onClick={select}>
        <span className={'ai-orb ' + (Icon === Sparkles ? 'ai-mint' : '')}>
          <Icon size={19} />
        </span>
        <span className="ai-agent-content">
          <span className="ai-bold">{agent.name}</span>
          {agent.purpose && <span>{agent.purpose}</span>}
          <span className="muted">
            {agent.channels === null
              ? 'All channels'
              : agent.channels.length
                ? agent.channels.map((k) => agentChannels[k]).join(', ')
                : 'No channels'}
            {' · '}
            {agent.monthly_limit === 0
              ? 'Rules and knowledge only'
              : used.toLocaleString() +
                (agent.monthly_limit === null ? '' : ' / ' + agent.monthly_limit.toLocaleString()) +
                ' tokens this month'}
          </span>
          <span className="muted">
            {agent.source_ids === null
              ? 'All sources'
              : agent.source_ids.length === 1
                ? '1 source'
                : agent.source_ids.length + ' sources'}
            {agent.tasks.includes('reply') && (agent.grounded ? ' · Exact quotes' : ' · Generated replies')}
          </span>
          <span className="row ai-wrap ai-tags">
            {agent.tasks.map((task) => (
              <Badge key={task}>{taskLabels[task]}</Badge>
            ))}
          </span>
        </span>
      </button>
      {edit && (
        <Button size="icon" variant="ghost" aria-label={'Edit ' + agent.name} onClick={edit}>
          <Pencil size={15} />
        </Button>
      )}
    </div>
  )
}

export function Agents() {
  const { user, workspace, go } = useApp()
  const { data, error, reload } = useData<Overview>('ai/list')
  const [dialog, open] = useState<'providers' | 'usage' | 'new' | Agent>()
  const [selected, choose] = useState('')
  const edit = canEdit(user.role),
    admin = ['owner', 'admin'].includes(user.role)
  const agent = data?.agents.find((a) => a.id === selected) || data?.agents[0]
  const close = () => open(undefined)
  function saved(id?: string) {
    if (id) choose(id)
    reload()
    close()
  }
  return (
    <Page
      title="AI agents"
      description="Choose what each agent can do, then test its answers before going live."
      actions={
        <>
          {admin && !workspace.demo && (
            <Button variant="outline" onClick={() => open('providers')} disabled={!data}>
              <Settings2 size={16} />
              Providers
            </Button>
          )}
          {edit && (
            <Button onClick={() => open('new')} disabled={!data}>
              <Plus size={16} />
              New agent
            </Button>
          )}
        </>
      }
    >
      <ErrorBox error={error} />
      {!data ? (
        error ? (
          <Button variant="outline" onClick={reload}>
            Retry
          </Button>
        ) : (
          <Loading />
        )
      ) : (
        <div className="ai-flow">
          <Status data={data} show={() => open('usage')} />
          <div className="ai-layout">
            <div className="ai-left stack">
              <div className="card ai-list">
                <header className="row ai-between">
                  <h2>Your agents</h2>
                  <Badge>{data.agents.length}</Badge>
                </header>
                {!data.agents.length ? (
                  <Empty
                    title="Create your first agent"
                    description="Give your agent a job, choose its sources and decide when a teammate should take over."
                    action={
                      edit ? (
                        <Button onClick={() => open('new')}>
                          <Plus size={16} />
                          New agent
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  data.agents.map((a) => (
                    <AgentRow
                      agent={a}
                      used={data.agentUsage[a.id] || 0}
                      key={a.id}
                      selected={agent?.id === a.id}
                      select={() => choose(a.id)}
                      edit={edit ? () => open(a) : undefined}
                    />
                  ))
                )}
              </div>
              <div className="ai-notice row">
                <ShieldCheck size={18} />
                <span>
                  Agents can suggest answers and analyze text. Sensitive requests go to a teammate for
                  approval.
                </span>
              </div>
              <div className="row ai-wrap">
                <Button variant="outline" onClick={() => go('knowledge')}>
                  <BookOpen size={16} />
                  Knowledge <ArrowUpRight size={14} />
                </Button>
                {edit && (
                  <Button variant="ghost" onClick={() => go('automations', 'generate')}>
                    <Workflow size={16} />
                    Describe an automation <ArrowUpRight size={14} />
                  </Button>
                )}
              </div>
            </div>
            {user.role !== 'viewer' && (
              <Playground key={JSON.stringify(agent)} data={data} agent={agent} reload={reload} />
            )}
          </div>
          {dialog === 'providers' && <ProvidersDialog data={data} close={close} saved={saved} />}
          {dialog === 'usage' && <UsageDialog data={data} close={close} />}
          {dialog && (dialog === 'new' || typeof dialog === 'object') && (
            <AgentDialog
              agent={dialog === 'new' ? undefined : dialog}
              data={data}
              close={close}
              saved={saved}
            />
          )}
        </div>
      )}
    </Page>
  )
}

function Retrieval({
  data,
  open,
  reload,
}: {
  data: Overview
  open: (id: string) => void
  reload: () => void
}) {
  const { user } = useApp()
  const vector = data.vector
  const model =
    data.enabled && canEdit(user.role) && data.providers.find((p) => p.provider === 'local')?.embedding
  const indexed = data.sources.reduce((n, row) => n + row.semantic, 0)
  const left = data.sources.reduce((n, row) => n + row.chunks, 0) - indexed
  const [semantic, setSemantic] = useState(false)
  const [indexing, setIndexing] = useState(false)
  async function index() {
    setIndexing(true)
    setError('')
    setHits(undefined)
    try {
      await api('ai/index-semantic')
      reload()
    } catch (e) {
      setError(failure(e))
    } finally {
      setIndexing(false)
    }
  }
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function search() {
    setBusy(true)
    setError('')
    setHits(undefined)
    try {
      setHits(await api(model && semantic ? 'ai/semantic-search' : 'ai/search', { query }))
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Knowledge search" className="card ai-aside stack">
      <div className="row">
        <FileSearch size={18} />
        <h2>Test retrieval</h2>
      </div>
      <p className="muted">See which passages match a customer’s question across all sources.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <label className="field">
          Question
          <textarea
            rows={3}
            placeholder="When will my order ship?"
            disabled={busy}
            required
            maxLength={2000}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHits(undefined)
            }}
          />
        </label>
        {model && (
          <div className="stack ai-group">
            <label className="row ai-check">
              <input
                type="checkbox"
                checked={semantic}
                disabled={!indexed || busy || indexing}
                onChange={(e) => {
                  setSemantic(e.target.checked)
                  setHits(undefined)
                }}
              />
              Search by meaning
            </label>
            <small className="muted">
              {indexed} passages indexed with {model}. Manual indexing and semantic queries send text to your
              local model and use tokens. Suggestions are for review only.
            </small>
            {left > 0 && (
              <Button variant="outline" size="sm" onClick={() => void index()} disabled={busy || indexing}>
                {indexing
                  ? 'Indexing…'
                  : 'Index next ' + Math.min(8, left) + ' ' + (left === 1 ? 'passage' : 'passages')}
              </Button>
            )}
          </div>
        )}
        <Button type="submit" disabled={busy || indexing || !query.trim()}>
          <Search size={15} />
          {busy ? 'Searching…' : 'Find passages'}
        </Button>
      </form>
      <small className="muted">
        {vector ? 'Word and trigram search' : 'Word search'} runs locally. Agent permissions and reply
        thresholds can narrow these results.
      </small>
      <ErrorBox error={error} />
      <div aria-live="polite" className="stack">
        {hits &&
          (!hits.length ? (
            <p className="muted">No matches. Try another phrase or add an answer to the library.</p>
          ) : (
            hits.map((hit) => (
              <button key={hit.id} type="button" className="ai-hit" onClick={() => open(hit.id)}>
                <span className="row ai-between">
                  <strong>
                    {hit.title} · v{hit.revision}
                  </strong>
                  <ChevronRight size={16} />
                </span>
                <span className="ai-pre">{hit.excerpt}</span>
              </button>
            ))
          ))}
      </div>
    </section>
  )
}

export function Knowledge() {
  const { user, go } = useApp()
  const { data, error, reload } = useData<Overview>('ai/list')
  const [dialog, open] = useState<string>()
  const [question, review] = useState<string>()
  const [filter, setFilter] = useState<Source['kind'] | ''>('')
  const [text, setText] = useState('')
  const edit = canEdit(user.role)
  const close = () => {
    open(undefined)
    review(undefined)
  }
  function saved() {
    reload()
    close()
  }
  const sources = (data?.sources || []).filter(
    (s) =>
      (!filter || filter === s.kind) &&
      (s.title + ' ' + s.url).toLowerCase().includes(text.trim().toLowerCase())
  )
  return (
    <Page
      title="Knowledge"
      description="Manage the answers, documents and web pages your agents can quote."
      actions={
        <>
          {edit && (
            <Button variant="outline" onClick={() => open('gaps')}>
              Knowledge gaps
            </Button>
          )}
          <Button variant="outline" onClick={() => go('agents')}>
            <Bot size={16} />
            AI agents
          </Button>
          {edit && (
            <Button onClick={() => open('new')} disabled={!data}>
              <Plus size={16} />
              Add source
            </Button>
          )}
        </>
      }
    >
      <ErrorBox error={error} />
      {!data ? (
        error ? (
          <Button variant="outline" onClick={reload}>
            Retry
          </Button>
        ) : (
          <Loading />
        )
      ) : (
        <div className="ai-layout">
          <div className="card ai-list">
            <header className="row ai-between ai-wrap">
              <h2>Source library</h2>
              <Badge>
                {data.sources.length} {data.sources.length === 1 ? 'source' : 'sources'}
              </Badge>
            </header>
            <div className="ai-filter">
              <div className="ai-find">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Search source titles"
                  placeholder="Search titles or URLs"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </div>
              <select
                aria-label="Source type"
                value={filter}
                onChange={(e) => setFilter(e.target.value as Source['kind'] | '')}
              >
                <option value="">All types</option>
                {Object.entries(kinds).map(([k, r]) => (
                  <option key={k} value={k}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            {!sources.length ? (
              <Empty
                title={data.sources.length ? 'No matching sources' : 'Add your first source'}
                description={
                  data.sources.length
                    ? 'Try another title or source type.'
                    : 'Begin with a question your customers often ask.'
                }
                action={
                  edit && !data.sources.length ? (
                    <Button onClick={() => open('new')}>
                      <MessagesSquare size={16} />
                      Add an FAQ
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              sources.map((s) => {
                const { icon: Icon, name } = kinds[s.kind]
                return (
                  <button key={s.id} type="button" className="ai-source" onClick={() => open(s.id)}>
                    <span className={'ai-orb ai-' + s.kind}>
                      <Icon size={18} />
                    </span>
                    <span className="ai-agent-content">
                      <span className="ai-bold">{s.title}</span>
                      <small className="muted">
                        {name} · v{s.revision} · {s.chunks.toLocaleString()}{' '}
                        {s.chunks === 1 ? 'passage' : 'passages'} · {s.characters.toLocaleString()} characters
                      </small>
                    </span>
                    <small className="muted ai-date">
                      {new Date(s.updated_at).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </small>
                    <ChevronRight size={16} />
                  </button>
                )
              })
            )}
          </div>
          <Retrieval
            key={data.sources.map((s) => s.updated_at).join('')}
            data={data}
            open={open}
            reload={reload}
          />
          {dialog === 'gaps' && edit && (
            <KnowledgeGaps
              close={close}
              draft={(q) => {
                review(q)
                open('new')
              }}
            />
          )}
          {dialog && dialog !== 'gaps' && (
            <SourceDialog
              question={question}
              id={dialog === 'new' ? undefined : dialog}
              close={close}
              saved={saved}
              canEdit={edit}
            />
          )}
        </div>
      )}
    </Page>
  )
}
