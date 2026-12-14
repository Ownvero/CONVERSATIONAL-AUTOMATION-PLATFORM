'use client'
import { useState, type ReactNode } from 'react'
import {
  ArrowDown,
  BookOpen,
  FileText,
  Globe2,
  KeyRound,
  MessagesSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  providers,
  channelIds,
  agentChannels,
  specialists,
  type SourceVersion,
  providerLabels,
  taskLabels,
  tasks,
  type Agent,
  type Overview,
  type ProviderConfig,
  type Source,
} from '../shared/ai'
import { api, Button, ErrorBox, Loading, Modal, useApp, useData } from './kit'

export const kinds = {
  faq: { icon: MessagesSquare, name: 'FAQ' },
  document: { icon: FileText, name: 'Document' },
  website: { icon: Globe2, name: 'Web page' },
}
type Dismiss = { close: () => void; saved: (id?: string) => void }
type Library = Dismiss & { data: Overview }
export function failure(e: unknown) {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.'
}
function useMutation({ close, saved }: Dismiss) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(path: string, input: unknown, message: string) {
    setBusy(true)
    setError('')
    try {
      const row = await api(path, input)
      toast.success(message)
      saved(row.id)
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    error,
    submit,
    dismiss: () => {
      if (!busy) close()
    },
  }
}

function Controls({
  remove,
  busy,
  cancel,
  warning,
  save,
}: {
  remove?: () => void
  busy: boolean
  cancel: () => void
  warning?: ReactNode
  save: string
}) {
  const [confirm, open] = useState(false)
  return confirm ? (
    <div className="ai-confirm stack">
      <p role="alert">{warning}</p>
      <div className="row ai-right">
        <Button variant="ghost" disabled={busy} onClick={() => open(false)}>
          Keep
        </Button>
        <Button variant="destructive" disabled={busy} onClick={remove}>
          <Trash2 size={15} />
          Delete permanently
        </Button>
      </div>
    </div>
  ) : (
    <div className="row ai-right ai-wrap">
      {remove && (
        <Button variant="ghost" className="ai-delete" disabled={busy} onClick={() => open(true)}>
          <Trash2 size={15} />
          Delete
        </Button>
      )}
      <Button variant="ghost" disabled={busy} onClick={cancel}>
        Cancel
      </Button>
      <Button type="submit" disabled={busy}>
        {busy ? 'Saving…' : save}
      </Button>
    </div>
  )
}

type Route = ProviderConfig & { key?: string }
export function ProvidersDialog({ data, ...dialog }: Library) {
  const [enabled, setEnabled] = useState(data.enabled)
  const [budget, setBudget] = useState(String(data.monthlyLimit))
  const [routes, setRoutes] = useState<Route[]>(data.providers)
  const { busy, error, submit, dismiss } = useMutation(dialog)
  function change(index: number, update: Partial<Route>) {
    setRoutes(routes.map((r, i) => (i === index ? { ...r, ...update } : r)))
  }
  function add() {
    const provider = providers.find((p) => !routes.some((r) => r.provider === p))!
    setRoutes([...routes, { provider, model: '', compact: '', hasKey: false }])
  }
  function save() {
    void submit(
      'ai/configure',
      {
        enabled,
        monthlyLimit: Number(budget),
        providers: routes.map(({ provider, model, compact, embedding, key }) => ({
          provider,
          model,
          compact,
          embedding,
          key: key || undefined,
        })),
      },
      'Model settings saved'
    )
  }
  return (
    <Modal
      open
      title="Model providers"
      description="Your workspace can use one primary provider and one fallback. Both share the same token budget."
      onClose={dismiss}
      wide
    >
      <form
        className="stack ai-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="row ai-between ai-wrap">
          <label className="row ai-check">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enable model calls
          </label>
          <label className="field">
            Monthly token limit
            <input
              type="number"
              required
              min={1}
              max={1000000000}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
          </label>
        </div>
        <small className="muted">
          Allow enough tokens for the full input and maximum reply. The limit resets on the first day of each
          month in UTC.
        </small>
        {routes.map((r, i) => {
          const saved = data.providers.find((p) => r.provider === p.provider)?.hasKey
          return (
            <fieldset className="stack ai-group" key={i}>
              <div className="row ai-between">
                <strong className="row">
                  {i === 0 ? <KeyRound size={15} /> : <ArrowDown size={15} />}
                  {i === 0 ? 'Primary provider' : 'Fallback provider'}
                </strong>
                <Button variant="ghost" size="sm" onClick={() => setRoutes(routes.filter((_, j) => j !== i))}>
                  <X size={14} />
                  Remove
                </Button>
              </div>
              <div className="ai-two">
                <label className="field">
                  Provider
                  <select
                    value={r.provider}
                    onChange={(e) =>
                      change(i, {
                        provider: e.target.value as Route['provider'],
                        model: '',
                        compact: '',
                        embedding: '',
                        key: '',
                      })
                    }
                  >
                    {providers.map((p) => (
                      <option
                        key={p}
                        value={p}
                        disabled={
                          routes.some((v, j) => j !== i && v.provider === p) || (p === 'local' && !data.local)
                        }
                      >
                        {providerLabels[p]}
                        {p === 'local' && !data.local ? ' · Unavailable' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  API key {r.provider === 'local' ? '(optional)' : ''}
                  <input
                    autoComplete="new-password"
                    required={!saved && r.provider !== 'local'}
                    type="password"
                    maxLength={2000}
                    value={r.key || ''}
                    placeholder={saved ? 'Leave blank to keep saved key' : 'Paste key'}
                    onChange={(e) => change(i, { key: e.target.value })}
                  />
                </label>
                <label className="field">
                  Model ID
                  <input
                    required
                    maxLength={150}
                    autoComplete="off"
                    placeholder="From your provider"
                    value={r.model}
                    onChange={(e) => change(i, { model: e.target.value })}
                  />
                </label>
                <label className="field">
                  Compact model ID
                  <input
                    maxLength={150}
                    autoComplete="off"
                    placeholder="Optional for classification"
                    value={r.compact}
                    onChange={(e) => change(i, { compact: e.target.value })}
                  />
                </label>
              </div>
              {r.provider === 'local' && (
                <label className="field">
                  Embedding model ID
                  <input
                    maxLength={150}
                    value={r.embedding || ''}
                    onChange={(e) => change(i, { embedding: e.target.value })}
                    placeholder="Leave blank to disable semantic search"
                  />
                  <small className="muted">
                    Enables manual indexing and searches from Knowledge. Uses the same local provider and
                    workspace budget. Supports 8 to 1,024 dimensions.
                  </small>
                </label>
              )}
              <small className="muted">
                {r.provider === 'local' ? 'Uses the server’s configured chat endpoint. ' : ''}A compact model
                handles classification, extraction, sentiment, intent and lead qualification.
              </small>
            </fieldset>
          )
        })}
        {routes.length < 2 && (
          <Button variant="outline" onClick={add}>
            <Plus size={15} />
            {routes.length ? 'Add fallback' : 'Add provider'}
          </Button>
        )}
        <div className="row ai-notice">
          <ShieldCheck size={18} />
          <span>
            Saved keys are encrypted. Enabling models can send customer messages and knowledge excerpts to
            either provider. Removing a provider and saving clears its key.
          </span>
        </div>
        {enabled && !routes.length && (
          <small className="muted">Add a provider before enabling model calls.</small>
        )}
        <ErrorBox error={error} />
        <Controls save="Save settings" busy={busy} cancel={dismiss} />
      </form>
    </Modal>
  )
}

export function UsageDialog({ data, close }: { data: Overview; close: () => void }) {
  return (
    <Modal
      open
      title="Model usage"
      onClose={close}
      wide
      description="Current month in UTC. Local rules and direct knowledge lookups use no model tokens."
    >
      <div className="stack ai-form">
        <p>
          <strong>{data.used.toLocaleString()}</strong> of {data.monthlyLimit.toLocaleString()} tokens used or
          reserved
        </p>
        {!data.usage.length ? (
          <p className="muted">No model requests this month.</p>
        ) : (
          <div className="ai-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Task</th>
                  <th>Attempts</th>
                  <th>Incomplete</th>
                  <th>Tokens</th>
                </tr>
              </thead>
              <tbody>
                {data.usage.map((r) => (
                  <tr key={JSON.stringify([r.provider, r.model, r.task])}>
                    <td>
                      {providerLabels[r.provider]}
                      <small className="muted ai-block">{r.model}</small>
                    </td>
                    <td>
                      {r.task === 'generate'
                        ? 'Generate draft'
                        : r.task === 'embed'
                          ? 'Semantic search'
                          : taskLabels[r.task as keyof typeof taskLabels]}
                    </td>
                    <td>{r.requests.toLocaleString()}</td>
                    <td>{r.failures.toLocaleString()}</td>
                    <td>{r.tokens.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">
          Incomplete attempts include requests in progress, blocked by the limit, rejected by a provider or
          interrupted. Missing usage reports and timeouts retain the estimated reservation.
        </p>
      </div>
    </Modal>
  )
}

export function AgentDialog({ data, agent, ...dialog }: Library & { agent?: Agent }) {
  const [draft, set] = useState<Agent>(
    agent || {
      id: '',
      name: '',
      purpose: '',
      channels: null,
      monthly_limit: null,
      revision: 1,
      instructions: '',
      tasks: ['reply', 'knowledge'],
      keywords: [],
      grounded: true,
      source_ids: null,
    }
  )
  const [keywords, setKeywords] = useState(agent?.keywords.join(', ') || '')
  const { busy, error, submit, dismiss } = useMutation(dialog)
  const patch = (update: Partial<Agent>) => set({ ...draft, ...update })
  function save() {
    void submit(
      'ai/agent',
      {
        ...draft,
        id: draft.id || undefined,
        keywords: keywords
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      },
      agent ? 'Agent updated' : 'Agent created'
    )
  }
  return (
    <Modal open title={agent ? 'Edit agent' : 'New agent'} wide onClose={dismiss}>
      <form
        className="stack ai-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {!agent && (
          <label className="field">
            Specialist starting point
            <select
              defaultValue=""
              onChange={(e) => {
                const preset = specialists.find((s) => s.name === e.target.value)
                if (!preset) return
                patch(preset)
                setKeywords(preset.keywords.join(', '))
              }}
            >
              <option value="" disabled>
                Start from scratch or choose a specialist
              </option>
              {specialists.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
            <small className="muted">
              Choosing a specialist replaces the name, purpose, instructions, tasks and escalation phrases.
            </small>
          </label>
        )}
        <label className="field">
          Agent name
          <input
            required
            value={draft.name}
            maxLength={80}
            placeholder="Customer support"
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label className="field">
          Purpose
          <input
            maxLength={240}
            value={draft.purpose}
            placeholder="Help new customers find a service"
            onChange={(e) => patch({ purpose: e.target.value })}
          />
        </label>
        <label className="field">
          Model instructions
          <textarea
            rows={3}
            maxLength={3000}
            value={draft.instructions}
            placeholder="Keep replies brief. Match the customer’s language."
            onChange={(e) => patch({ instructions: e.target.value })}
          />
        </label>
        <fieldset className="ai-task-grid">
          <legend>Permitted tasks</legend>
          {tasks.map((task) => (
            <label className="row ai-check" key={task}>
              <input
                type="checkbox"
                checked={draft.tasks.includes(task)}
                onChange={(e) =>
                  patch({
                    tasks: e.target.checked ? [...draft.tasks, task] : draft.tasks.filter((t) => t !== task),
                  })
                }
              />
              {taskLabels[task]}
            </label>
          ))}
        </fieldset>
        <div className="ai-group stack">
          <label className="field">
            Monthly token limit for this agent
            <input
              type="number"
              min={0}
              max={1000000000}
              placeholder="Use workspace limit"
              value={draft.monthly_limit ?? ''}
              onChange={(e) =>
                patch({ monthly_limit: e.target.value === '' ? null : Number(e.target.value) })
              }
            />
            <small className="muted">
              Set zero for rules and knowledge only. The workspace limit always applies.
            </small>
          </label>
          <label className="field">
            Channel access
            <select
              value={draft.channels === null ? 'all' : 'selected'}
              onChange={(e) => patch({ channels: e.target.value === 'all' ? null : [] })}
            >
              <option value="all">All channels</option>
              <option value="selected">Selected channels only</option>
            </select>
          </label>
          {draft.channels && (
            <fieldset className="ai-task-grid">
              <legend>Permitted channels</legend>
              {channelIds.map((channel) => (
                <label key={channel} className="row ai-check">
                  <input
                    type="checkbox"
                    checked={draft.channels!.includes(channel)}
                    onChange={(e) =>
                      patch({
                        channels: e.target.checked
                          ? [...draft.channels!, channel]
                          : draft.channels!.filter((v) => v !== channel),
                      })
                    }
                  />
                  {agentChannels[channel]}
                </label>
              ))}
            </fieldset>
          )}
          {draft.channels && !draft.channels.length && (
            <small className="muted">
              No selected channels. All requests for this agent will go to a teammate.
            </small>
          )}
        </div>
        <div className="ai-group stack">
          <label className="row ai-check">
            <input
              type="checkbox"
              checked={draft.grounded}
              onChange={(e) => patch({ grounded: e.target.checked })}
            />
            Only quote matching knowledge in replies
          </label>
          <small className="muted">
            {draft.grounded
              ? 'Replies use the exact saved text. A missing match sends the request to a teammate. Model instructions apply only to other model tasks.'
              : 'When models are enabled, replies can include generated text. Review outputs carefully before using this agent in a live automation.'}
          </small>
          <label className="field">
            Knowledge access
            <select
              value={draft.source_ids === null ? 'all' : 'selected'}
              onChange={(e) => patch({ source_ids: e.target.value === 'all' ? null : [] })}
            >
              <option value="all">All current and future sources</option>
              <option value="selected">Selected sources only</option>
            </select>
          </label>
          {draft.source_ids !== null && (
            <div className="ai-source-checks stack">
              {data.sources.map((s) => (
                <label className="row ai-check" key={s.id}>
                  <input
                    type="checkbox"
                    checked={draft.source_ids!.includes(s.id)}
                    onChange={(e) =>
                      patch({
                        source_ids: e.target.checked
                          ? [...draft.source_ids!, s.id]
                          : draft.source_ids!.filter((id) => id !== s.id),
                      })
                    }
                  />
                  {s.title}
                </label>
              ))}
              {!draft.source_ids.length && (
                <small className="muted">This agent cannot access any sources until you select one.</small>
              )}
            </div>
          )}
        </div>
        <label className="field">
          Escalate when a message contains
          <input
            maxLength={4000}
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder="complaint, urgent, damaged"
          />
          <small className="muted">
            Separate phrases with commas. Sensitive requests and requests for a person always go to a
            teammate.
          </small>
        </label>
        <ErrorBox error={error} />
        <Controls
          busy={busy}
          save={agent ? 'Save changes' : 'Create agent'}
          cancel={dismiss}
          remove={
            agent
              ? () =>
                  void submit('ai/delete-agent', { id: agent.id, revision: agent.revision }, 'Agent deleted')
              : undefined
          }
          warning="Delete this agent? Automations that reference it will stop for human review."
        />
      </form>
    </Modal>
  )
}

type Draft = Pick<Source, 'kind' | 'title' | 'url' | 'id' | 'revision'> & { body: string }
export function SourceDialog({
  id,
  canEdit,
  question,
  ...dialog
}: Dismiss & { id?: string; canEdit: boolean; question?: string }) {
  const { data, error } = useData<Draft>(id ? 'ai/get-source' : '', { id }, false)
  if (id && !data)
    return (
      <Modal open title="Knowledge source" onClose={dialog.close}>
        {error ? <ErrorBox error={error} /> : <Loading />}
      </Modal>
    )
  return <SourceEditor {...dialog} initial={data} canEdit={canEdit} question={question} />
}
function SourceEditor({
  initial,
  canEdit,
  question,
  ...dialog
}: Dismiss & { initial?: Draft; canEdit: boolean; question?: string }) {
  const { workspace } = useApp()
  const [draft, set] = useState<Draft>(
    initial || { kind: 'faq', revision: 1, id: '', title: '', url: '', body: '' }
  )
  const { data: catalog, error: catalogError } = useData<
    { id: string; name: string; kind: string; minutes: number | null; description: string }[]
  >(draft.kind === 'document' && canEdit ? 'ai/catalog' : '', {}, false)
  const [reading, setReading] = useState(false)
  const { data: versions, error: versionError } = useData<SourceVersion[]>(
    initial && canEdit ? 'ai/source-history' : '',
    { id: initial?.id },
    false
  )
  async function previewRevision(revision: number) {
    if (!initial) return
    setReading(true)
    setIssue('')
    try {
      const older = await api<Draft>('ai/get-source', { id: initial.id, revision })
      set({ ...older, revision: initial.revision })
      setInspected(true)
    } catch (e) {
      setIssue(failure(e))
    } finally {
      setReading(false)
    }
  }
  const [issue, setIssue] = useState('')
  const [inspected, setInspected] = useState(Boolean(initial))
  const { busy, error, submit, dismiss } = useMutation(dialog)
  const isFaq = draft.kind === 'faq'
  const patch = (change: Partial<Draft>) => set({ ...draft, ...change })
  const close = () => {
    if (!reading) dismiss()
  }
  async function inspect(file?: File) {
    setReading(true)
    setIssue('')
    try {
      let payload
      if (file) {
        if (file.size > 2 * 1024 * 1024) throw new Error('Choose a file up to 2 MiB.')
        const content = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
          reader.onerror = () => reject(new Error('This file could not be read.'))
          reader.readAsDataURL(file)
        })
        payload = { kind: 'document', name: file.name, content }
      } else payload = { kind: 'website', url: draft.url }
      const result = await api<Pick<Draft, 'title' | 'body' | 'url'>>('ai/inspect', payload)
      patch(result)
      setInspected(true)
    } catch (e) {
      setIssue(failure(e))
    } finally {
      setReading(false)
    }
  }
  function save() {
    if (!canEdit || reading || busy) return
    if (draft.kind === 'website' && !inspected) {
      void inspect()
      return
    }
    void submit(
      'ai/source',
      { ...draft, id: draft.id || undefined },
      initial ? 'Source updated' : 'Source added'
    )
  }
  return (
    <Modal
      open
      title={initial ? (canEdit ? 'Edit source' : 'Knowledge source') : 'Add source'}
      onClose={close}
      wide
    >
      <form
        className="stack ai-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {question && (
          <div className="stack ai-notice">
            <strong>Customer question for review</strong>
            <span>{question}</span>
            <span>Write a general question and a public answer below. Leave out personal details.</span>
          </div>
        )}
        {versionError && <ErrorBox error={versionError} />}
        {initial && versions && versions.length > 1 && (
          <label className="field">
            Version history
            <select
              disabled={reading || busy}
              defaultValue=""
              onChange={(e) => void previewRevision(Number(e.target.value))}
            >
              <option value="" disabled>
                Load a revision to review
              </option>
              {versions.map((v) => (
                <option key={v.revision} value={v.revision}>
                  v{v.revision} · {new Date(v.saved_at).toLocaleString()} · {v.title}
                </option>
              ))}
            </select>
            <small className="muted">
              Loading a revision replaces unsaved text. Save changes to publish it as a new revision.
            </small>
          </label>
        )}
        {!initial && (
          <div className="ai-type-grid">
            {(Object.keys(kinds) as Source['kind'][]).map((kind) => {
              const { icon: Icon, name } = kinds[kind]
              return (
                <button
                  type="button"
                  key={kind}
                  aria-pressed={draft.kind === kind}
                  disabled={reading || busy || (kind === 'website' && workspace.demo)}
                  onClick={() => {
                    if (kind !== draft.kind) {
                      patch({ kind, title: '', url: '', body: '' })
                      setInspected(false)
                      setIssue('')
                    }
                  }}
                >
                  <Icon size={17} />
                  {name}
                </button>
              )
            })}
          </div>
        )}
        {workspace.demo && !initial && (
          <small className="muted">Public website imports are unavailable in the demo workspace.</small>
        )}
        {draft.kind === 'document' && canEdit && (
          <div className="ai-upload stack">
            {catalogError && <ErrorBox error={catalogError} />}
            {catalog && catalog.length > 0 && (
              <label className="field">
                Start from the sales catalog
                <select
                  value=""
                  disabled={busy || reading}
                  onChange={(e) => {
                    const item = catalog.find((s) => s.id === e.target.value)
                    if (!item) return
                    const body = [
                      item.name + (item.minutes ? ' · ' + item.minutes + ' minutes' : ''),
                      item.description,
                    ]
                      .filter(Boolean)
                      .join('\n')
                    patch({ title: item.name, body })
                  }}
                >
                  <option value="" disabled>
                    Select a product or service
                  </option>
                  {catalog.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <small className="muted">
                  Selecting an item replaces the draft. Review this snapshot before saving. Check current
                  prices and stock in Sales.
                </small>
              </label>
            )}
            <label className="field">
              <span className="row">
                <Upload size={16} />
                Import a file or paste the text below
              </span>
              <input
                type="file"
                accept=".txt,.md,.markdown,.pdf"
                disabled={reading || busy}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void inspect(file)
                  e.target.value = ''
                }}
              />
            </label>
            <small className="muted">
              PDF, Markdown or UTF-8 text, up to 2 MiB and 100 pages. Imported text replaces this draft.
            </small>
          </div>
        )}
        {draft.kind === 'website' && (
          <div className="stack">
            <label className="field">
              Public website URL
              <input
                type="url"
                required
                disabled={!canEdit || reading || busy}
                value={draft.url}
                placeholder="https://example.com/help"
                onChange={(e) => {
                  patch({ url: e.target.value })
                  setInspected(false)
                }}
              />
            </label>
            {canEdit && (
              <div className="row ai-between ai-wrap">
                <small className="muted">Fetch one public page. Reimport to replace this draft.</small>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!draft.url || reading || busy}
                  onClick={() => void inspect()}
                >
                  <RefreshCw size={14} />
                  {inspected ? 'Reimport' : 'Import page'}
                </Button>
              </div>
            )}
          </div>
        )}
        {reading ? (
          <Loading />
        ) : (
          (draft.kind !== 'website' || inspected) && (
            <>
              <label className="field">
                {isFaq ? 'Question' : 'Title'}
                <input
                  required
                  readOnly={!canEdit}
                  maxLength={160}
                  value={draft.title}
                  onChange={(e) => patch({ title: e.target.value })}
                  placeholder={isFaq ? 'How long does delivery take?' : 'Delivery policy'}
                />
              </label>
              <label className="field">
                {isFaq ? 'Answer' : 'Source text'}
                <textarea
                  rows={isFaq ? 5 : 10}
                  required
                  readOnly={!canEdit}
                  maxLength={isFaq ? 1000 : 250000}
                  placeholder={isFaq ? 'Enter a complete answer' : 'Paste your document text'}
                  value={draft.body}
                  onChange={(e) => patch({ body: e.target.value })}
                />
                <small className="muted">
                  {draft.body.length.toLocaleString()} / {(isFaq ? 1000 : 250000).toLocaleString()} characters
                </small>
              </label>
              {canEdit && (
                <div className="row ai-notice">
                  <BookOpen size={18} />
                  Agents can quote saved text directly. Remove private details and embedded instructions
                  before saving.
                </div>
              )}
            </>
          )
        )}
        <ErrorBox error={issue || error} />
        {canEdit && (draft.kind !== 'website' || inspected) && (
          <Controls
            busy={busy || reading}
            save={initial ? 'Save changes' : 'Save source'}
            cancel={close}
            remove={
              initial
                ? () =>
                    void submit(
                      'ai/delete-source',
                      { id: initial.id, revision: draft.revision },
                      'Source deleted'
                    )
                : undefined
            }
            warning="Delete this source, its entire revision history and all indexed passages? This removes access for every agent."
          />
        )}
      </form>
    </Modal>
  )
}
