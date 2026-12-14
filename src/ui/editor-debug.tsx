import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Clock,
  CornerDownRight,
  Pause,
  Play,
  RotateCcw,
  Search,
  Send,
  Square,
  StepForward,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, useApp, useData } from './kit'
import {
  interpolate,
  matches,
  simulate,
  validateGraph,
  type Block,
  type Data,
  type Graph,
  type Kind,
} from '../shared/graph'
import { BlockIcon, canEdit, errorMessage, info, Status, summary, title } from './editor-parts'
import { blockId, entry, type Flow } from './editor-state'

type Version = { id: string; version: number; graph: Graph; created_at: string }
type Run = {
  id: string
  flow_id: string
  status: string
  version: number
  correlation: string
  contact_id: string
  contact_name: string
  node_id: string
  created_at: string
  updated_at: string
  due_at: string | null
  pause_reason?: string
  ticket: number
  error?: { code?: string; message?: string }
}
type Step = {
  flow_id: string
  version: number
  node_id: string
  kind: Kind
  port: string
  detail: string
  created_at: string
}
type RunData = {
  run: Run & { vars: Data }
  steps: Step[]
  graph: Graph
  deliveries: { id: string; status: string; reason?: string; created_at: string }[]
  replayBlocked: string | null
}
const dateTime = (at: string) => new Date(at).toLocaleString()
function Variables({ data, label = 'Variables' }: { data: Data; label?: string }) {
  return (
    <details className="ed-vars">
      <summary>{label}</summary>
      <pre>{JSON.stringify(data, null, 2)}</pre>
    </details>
  )
}

import { DraftHistory } from './editor-review'

export function Versions({
  flow,
  close,
  restore,
}: {
  flow: Flow
  close: () => void
  restore: (g: Graph, restoredName?: string) => void
}) {
  const { data, error } = useData<Version[]>('flows/versions', { id: flow.id })
  const { user } = useApp()
  const [selected, setSelected] = useState<Version>()
  const [drafts, setDrafts] = useState(false)
  return (
    <Modal
      open
      title="Version history"
      description="Published snapshots stay fixed for existing runs. Restoring only changes the draft."
      onClose={close}
    >
      {canEdit(user.role) && (
        <div className="ed-tabs">
          <button aria-pressed={!drafts} onClick={() => setDrafts(false)}>
            Published
          </button>
          <button aria-pressed={drafts} onClick={() => setDrafts(true)}>
            Saved drafts
          </button>
        </div>
      )}
      {drafts && canEdit(user.role) ? (
        <DraftHistory
          id={flow.id}
          restore={(past) => {
            restore(past.draft, past.name)
            close()
          }}
        />
      ) : (
        <div className="stack">
          {error && <ErrorBox error={error} />}
          {!data && !error && <Loading />}
          {data && !data.length && (
            <Empty title="No published versions" description="Each publish creates a permanent snapshot." />
          )}
          {selected ? (
            <>
              <div className="row">
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => setSelected(undefined)}
                  aria-label="Back to versions"
                >
                  <ArrowLeft size={16} />
                </Button>
                <strong>Version {selected.version}</strong>
                <small className="muted">{dateTime(selected.created_at)}</small>
              </div>
              <div className="ed-steps">
                {selected.graph.nodes.map((n) => (
                  <div className="ed-step" key={n.id}>
                    <BlockIcon kind={n.type} />
                    <span>
                      <strong>{title(n)}</strong>
                      <small>{summary(n)}</small>
                    </span>
                  </div>
                ))}
              </div>
              <Variables label="Snapshot details" data={selected.graph} />
              {canEdit(user.role) && (
                <Button
                  onClick={() => {
                    restore(selected.graph)
                    close()
                  }}
                >
                  <RotateCcw size={14} />
                  Restore as draft
                </Button>
              )}
            </>
          ) : (
            data?.map((v) => (
              <button key={v.id} className="ed-item" onClick={() => setSelected(v)}>
                <strong>Version {v.version}</strong>
                <small>{dateTime(v.created_at)}</small>
                <Badge>{v.graph.nodes.length} steps</Badge>
              </button>
            ))
          )}
        </div>
      )}
    </Modal>
  )
}

function InspectStep({ step, graph }: { step: Step; graph?: Graph }) {
  const node = graph?.nodes.find((n) => n.id === step.node_id)
  return (
    <details className="ed-step-detail">
      <summary>
        <BlockIcon kind={step.kind} />
        <span>
          <strong>{node ? title(node) : info[step.kind][0]}</strong>
          <small>{step.detail || step.port}</small>
        </span>
        <Status status={step.port === 'error' ? 'failed' : step.port} />
      </summary>
      <div className="ed-note stack">
        <small>
          {dateTime(step.created_at)} · v{step.version} · {step.node_id}
        </small>
        {node ? (
          <Variables label="Step configuration" data={node.data} />
        ) : (
          <small>Nested automation · {step.flow_id}</small>
        )}
      </div>
    </details>
  )
}

function RunView({ id, back, change }: { id: string; back: () => void; change: (id: string) => void }) {
  const { data, error, reload } = useData<RunData>('flows/run', { id })
  const { user } = useApp()
  const [pending, setPending] = useState(false)
  const [decision, setDecision] = useState<{ action: string; ticket: number }>()
  const confirm = decision?.ticket === data?.run.ticket ? decision?.action : undefined
  async function control(action: string) {
    setPending(true)
    try {
      const result = await api<{ id: string }>('flows/control', { id, action, ticket: data?.run.ticket })
      if (action === 'replay') change(result.id)
      else reload()
      setDecision(undefined)
      toast.success(action === 'replay' ? 'Replay started' : 'Execution updated')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setPending(false)
    }
  }
  const run = data?.run
  const approval = run?.status === 'paused' && run.pause_reason === 'approval'
  const ended = run && ['completed', 'failed', 'cancelled'].includes(run.status)
  return (
    <div className="stack">
      <div className="row">
        <Button variant="ghost" size="sm" onClick={back}>
          <ArrowLeft size={14} />
          All runs
        </Button>
        {run && <Status status={run.status} />}
      </div>
      {error && <ErrorBox error={error} />}
      {!data && !error && <Loading />}
      {run && data && (
        <>
          <div className="stack ed-note">
            <strong>
              {run.contact_name || 'Contact'} · Version {run.version}
            </strong>
            <small>
              Started {dateTime(run.created_at)}
              {run.due_at && ' · Due ' + dateTime(run.due_at)}
            </small>
            <small>Run ID · {run.id}</small>
            {run.correlation && <small>Correlation · {run.correlation}</small>}
            {!ended && (
              <small>
                Current step · {data.graph.nodes.find((n) => n.id === run.node_id)?.data.label || run.node_id}
              </small>
            )}
            {run.pause_reason && <small>Paused · {run.pause_reason}</small>}
            {run.error?.message && (
              <ErrorBox error={[run.error.code, run.error.message].filter(Boolean).join(' · ')} />
            )}
          </div>
          {approval && (
            <div className="ed-warning">
              <strong>Approval requested</strong>
              <p>{data.steps.at(-1)?.detail}</p>
            </div>
          )}
          {ended && data.replayBlocked && <small>{data.replayBlocked}</small>}
          {canEdit(user.role) &&
            !(ended && data.replayBlocked) &&
            (confirm ? (
              <div className="stack">
                <div className="ed-warning">
                  {confirm === 'replay'
                    ? 'Start a new run with the original input? Contact updates or other actions can repeat.'
                    : confirm === 'approve'
                      ? 'Approve this step and continue the approved branch?'
                      : confirm === 'reject'
                        ? 'Reject this step and continue the rejection branch?'
                        : 'Cancel this run permanently? Actions already queued may still complete.'}
                </div>
                <div className="row">
                  <Button variant="outline" disabled={pending} onClick={() => setDecision(undefined)}>
                    Go back
                  </Button>
                  <Button
                    variant={confirm === 'approve' ? undefined : 'destructive'}
                    disabled={pending}
                    onClick={() => control(confirm)}
                  >
                    {confirm === 'replay'
                      ? 'Replay run'
                      : confirm === 'approve'
                        ? 'Approve step'
                        : confirm === 'reject'
                          ? 'Reject step'
                          : 'Cancel run'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="row">
                {ended ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDecision({ action: 'replay', ticket: run.ticket })}
                  >
                    <RotateCcw size={14} />
                    Replay
                  </Button>
                ) : (
                  <>
                    {approval ? (
                      <>
                        <Button
                          size="sm"
                          disabled={pending}
                          onClick={() => setDecision({ action: 'approve', ticket: run.ticket })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => setDecision({ action: 'reject', ticket: run.ticket })}
                        >
                          Reject
                        </Button>
                      </>
                    ) : run.status === 'paused' ? (
                      <Button size="sm" disabled={pending} onClick={() => control('resume')}>
                        <Play size={14} />
                        Resume
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => control('pause')}>
                        <Pause size={14} />
                        Pause
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => setDecision({ action: 'cancel', ticket: run.ticket })}
                    >
                      <Square size={13} />
                      Cancel run
                    </Button>
                  </>
                )}
              </div>
            ))}
          {data.deliveries.length > 0 && (
            <div className="stack ed-note">
              <strong>Outbound messages</strong>
              {data.deliveries.map((m) => (
                <div key={m.id}>
                  <span>
                    {dateTime(m.created_at)} · {m.status}
                  </span>
                  {m.reason && <small>{m.reason}</small>}
                </div>
              ))}
            </div>
          )}
          <Variables data={run.vars} label="Current variables" />
          <strong>Execution trace · {data.steps.length}</strong>
          <div>
            {data.steps.map((s, i) => (
              <InspectStep key={i} step={s} graph={s.flow_id === run.flow_id ? data.graph : undefined} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function Experiments({ flow }: { flow: Flow }) {
  if (!flow.experiments?.length) return null
  return (
    <details className="ed-vars">
      <summary>A/B assignments</summary>
      <div className="stack">
        <small className="muted">
          Counts include replays across the latest 100 split steps and versions. Use these totals to check
          traffic distribution.
        </small>
        {flow.experiments.map((x) => {
          const total = Number(x.a) + Number(x.b)
          const percent = total ? Math.round((Number(x.a) / total) * 1000) / 10 : 0
          return (
            <div key={x.version + '-' + x.node_id}>
              <strong>
                Version {x.version} · {x.node_id}
              </strong>
              <div className="ed-branches">
                <span style={{ width: percent + '%' }} />
              </div>
              <div className="row ed-between">
                <span>
                  A · {x.a} ({percent}%)
                </span>
                <span>
                  B · {x.b} ({Math.round((100 - percent) * 10) / 10}%)
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </details>
  )
}

function RunList({ flow, open }: { flow: Flow; open: (id: string) => void }) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 250)
    return () => clearTimeout(timer)
  }, [input])
  const { data, error } = useData<Run[]>('flows/runs', { id: flow.id, search, status })
  const { data: current } = useData<Flow>('flows/get', { id: flow.id })
  return (
    <div className="stack">
      <Experiments flow={current || flow} />
      <div className="ed-filters">
        <label className="ed-search">
          <Search size={16} />
          <input
            aria-label="Find a run"
            type="search"
            maxLength={160}
            placeholder="Search contact or run ID"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <select aria-label="Execution status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {['running', 'waiting', 'sleeping', 'paused', 'completed', 'cancelled', 'failed'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorBox error={error} />}
      {!data && !error && <Loading />}
      {data && !data.length && (
        <Empty title="No matching runs" description="Executions appear here after a live trigger." />
      )}
      {data?.map((r) => (
        <button className="ed-item" key={r.id} onClick={() => open(r.id)}>
          <span>
            <strong>
              {r.contact_name || 'Contact'} · v{r.version}
            </strong>
            <small>
              {dateTime(r.created_at)} · {r.id.slice(0, 8)}
            </small>
          </span>
          {r.pause_reason === 'approval' ? (
            <Badge tone="amber">Approval needed</Badge>
          ) : (
            <Status status={r.status} />
          )}
        </button>
      ))}
    </div>
  )
}
export function Runs({ flow, close }: { flow: Flow; close: () => void }) {
  const [id, setId] = useState('')
  return (
    <Modal
      open
      title="Execution history"
      description={flow.name + ' · Latest 100 matching runs'}
      onClose={close}
    >
      {id ? (
        <RunView key={id} id={id} back={() => setId('')} change={setId} />
      ) : (
        <RunList flow={flow} open={setId} />
      )}
    </Modal>
  )
}

// Fetch only published dependencies referenced by this draft. Runtime pins
// versions on publish. A preview intentionally resolves current dependencies.
async function dependencies(g: Graph, found: Record<string, Graph> = {}, depth = 0) {
  if (depth > 8) throw new Error('Nested workflow depth exceeded')
  for (const node of g.nodes) {
    const id = node.data.flowId
    if (node.type !== 'subflow' || found[id]) continue
    if (Object.keys(found).length >= 40) throw new Error('Preview supports up to 40 nested automations')
    const versions = await api<Version[]>('flows/versions', { id })
    const graph = versions.sort((a, b) => b.version - a.version)[0]?.graph
    if (!graph) throw new Error('Publish each nested automation first.')
    found[id] = graph
    await dependencies(graph, found, depth + 1)
  }
  return found
}

type Scenario = {
  text: string
  contact: Data
  replies: string[]
  seed: string
  subflows: Record<string, Graph>
}
type PreviewStep = { nodeId: string; detail: string; port: string; flowId?: string }
function previewNode(g: Graph, input: Scenario, step: PreviewStep): Block | undefined {
  return (step.flowId ? input.subflows[step.flowId] : g)?.nodes.find((n) => n.id === step.nodeId)
}

export function Simulator({ graph, focus }: { graph: Graph; focus: (id: string) => void }) {
  const trigger = entry(graph)?.data || {}
  const [text, setText] = useState(trigger.keyword?.split(',')[0]?.trim() || 'Hello')
  const [name, setName] = useState('Sam')
  const [tags, setTags] = useState('')
  const [extra, setExtra] = useState('{}')
  const [input, setInput] = useState<Scenario>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reply, setReply] = useState('')
  const [view, setView] = useState<'chat' | 'trace'>('chat')
  const end = useRef<HTMLDivElement>(null)
  const result = useMemo(() => {
    if (!input) return
    try {
      return simulate(graph, input)
    } catch (e) {
      return errorMessage(e)
    }
  }, [graph, input])
  const sim = typeof result === 'object' ? result : undefined
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' })
  }, [input, view])
  async function start() {
    setError('')
    setBusy(true)
    try {
      const issues = validateGraph(graph)
      if (issues.length) throw new Error(issues[0].message)
      if (
        !matches(trigger, {
          type: trigger.event === 'keyword' ? 'message' : trigger.event,
          channel: trigger.channel,
          text,
          meta: { source: trigger.source },
        })
      )
        throw new Error('The test message does not match your trigger. Try another message.')
      const contact = JSON.parse(extra)
      if (typeof contact !== 'object' || !contact || Array.isArray(contact))
        throw new Error('Enter a JSON object for contact data.')
      const seed = blockId()
      const subflows = await dependencies(graph)
      setInput({
        text,
        contact: {
          id: seed,
          ...contact,
          name,
          tags: tags
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        },
        seed,
        replies: [],
        subflows,
      })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  function send(s: string) {
    if (input && sim?.waiting) {
      setInput({ ...input, replies: [...input.replies, s] })
      setReply('')
    }
  }
  return (
    <div className="stack">
      <small className="muted">
        Local preview. Delays advance immediately. No messages are sent, records updated or AI and HTTP
        requests made. Delivery rules still apply in live runs.
      </small>
      {error && <ErrorBox error={error} />}
      {typeof result === 'string' && (
        <>
          <ErrorBox error={result} />
          <Button onClick={() => setInput(undefined)}>Reset preview</Button>
        </>
      )}
      {!input ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <label className="field">
            Test contact
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            Trigger text
            <textarea value={text} rows={3} onChange={(e) => setText(e.target.value)} />
          </label>
          <details className="ed-vars">
            <summary>More contact data</summary>
            <div className="stack">
              <label className="field">
                Tags
                <input placeholder="VIP, New" value={tags} onChange={(e) => setTags(e.target.value)} />
              </label>
              <label className="field">
                Contact properties (JSON)
                <textarea value={extra} rows={4} onChange={(e) => setExtra(e.target.value)} />
              </label>
            </div>
          </details>
          <Button type="submit" disabled={busy}>
            <Play size={15} />
            {busy ? 'Loading…' : 'Start preview'}
          </Button>
        </form>
      ) : (
        sim && (
          <>
            <div className="ed-between row">
              <div className="ed-tabs">
                {(['chat', 'trace'] as const).map((t) => (
                  <button key={t} aria-pressed={view === t} onClick={() => setView(t)}>
                    {t === 'chat' ? 'Chat' : 'Trace'}
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setInput(undefined)
                  setReply('')
                  setView('chat')
                }}
              >
                <RotateCcw size={14} />
                Reset
              </Button>
            </div>
            {view === 'chat' ? (
              <div className="ed-preview-chat" aria-live="polite">
                {input.text && <div className="ed-bubble ed-inbound">{input.text}</div>}
                {sim.steps.map((s: PreviewStep, i) => {
                  const node = previewNode(graph, input, s)
                  if (s.port === 'error') return <ErrorBox key={i} error={s.detail} />
                  if (node?.type === 'message') {
                    const choices: string[] = node.data.buttons || node.data.quickReplies || []
                    return (
                      <div className="ed-bubble" key={i}>
                        {s.detail}
                        {node.data.media && <small>{node.data.media.type} attachment</small>}
                        {node.data.carousel?.map((c: Data, j: number) => (
                          <small key={j}>{c.subtitle || c.url || c.image}</small>
                        ))}
                        {choices.map((c, j) => {
                          const label = interpolate(c, sim.vars)
                          return (
                            <button
                              key={j}
                              disabled={
                                !sim.waiting ||
                                sim.steps
                                  .slice(i + 1)
                                  .some((next) => next.port === 'reply' || next.port === 'timeout')
                              }
                              onClick={() => send(label)}
                            >
                              {label}
                            </button>
                          )
                        })}
                      </div>
                    )
                  }
                  if (node?.type === 'wait' && s.port === 'reply')
                    return (
                      <div className="ed-bubble ed-inbound" key={i}>
                        {s.detail}
                      </div>
                    )
                  if (['delay', 'wait', 'assign', 'ai', 'http'].includes(node?.type || ''))
                    return <small key={i}>{s.detail}</small>
                  return null
                })}
                {!sim.waiting && <small>Preview ended · {sim.steps.length} steps</small>}
                <div ref={end} />
              </div>
            ) : (
              <div className="ed-steps">
                {sim.steps.map((s: PreviewStep, i) => {
                  const n = previewNode(graph, input, s)
                  return (
                    <button
                      className="ed-step"
                      key={i}
                      disabled={!n || !!s.flowId}
                      onClick={() => focus(s.nodeId)}
                    >
                      {n && <BlockIcon kind={n.type} />}
                      <span>
                        <strong>
                          {i + 1}. {n ? title(n) : s.nodeId}
                        </strong>
                        <small>
                          {s.detail} · {s.port}
                        </small>
                      </span>
                      <CornerDownRight size={14} />
                    </button>
                  )
                })}
              </div>
            )}
            {sim.waiting && (
              <>
                <form
                  className="ed-control-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (reply.trim()) send(reply)
                  }}
                >
                  <input
                    aria-label="Test reply"
                    value={reply}
                    placeholder="Type a reply"
                    onChange={(e) => setReply(e.target.value)}
                  />
                  <Button type="submit" size="icon" disabled={!reply.trim()} aria-label="Send test reply">
                    <Send size={15} />
                  </Button>
                </form>
                <Button variant="outline" size="sm" onClick={() => send('')}>
                  <Clock size={14} />
                  Simulate timeout
                  <StepForward size={14} />
                </Button>
              </>
            )}
            <Variables data={sim.vars} />
          </>
        )
      )}
    </div>
  )
}
