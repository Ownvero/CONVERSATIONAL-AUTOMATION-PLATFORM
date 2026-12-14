'use client'

import { useState } from 'react'
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Copy,
  FilePlus2,
  LayoutTemplate,
  Pause,
  Play,
  Plus,
  Search,
  Sparkles,
  Workflow,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, Page, useApp, useData } from './kit'
import { templates, blankGraph, quickGraph, type AutomationTemplate } from '../shared/templates'
import { validateGraph } from '../shared/graph'
import {
  canEdit,
  Channel,
  channelNames,
  BlockIcon,
  events,
  errorMessage,
  Status,
  summary,
  title,
} from './editor-parts'
import { entry, type Draft, type Flow } from './editor-state'
import { Studio } from './editor-canvas'
import { Runs } from './editor-debug'
import { GuidedAutomationModal } from './guided-automation'
import { DraftSummary, Review } from './editor-review'
import './editor.css'

type Method = 'new' | 'quick' | 'generate' | 'guided'
const options = [
  { id: 'new', icon: FilePlus2, title: 'Start blank' },
  { id: 'quick', icon: Zap, title: 'Quick reply' },
  { id: 'generate', icon: Sparkles, title: 'Describe it' },
] as const

function Creator({ initial, close }: { initial: Method; close: () => void }) {
  const { go } = useApp()
  const [mode, setMode] = useState<Method>(initial)
  const [name, setName] = useState('')
  const [channel, setChannel] = useState('instagram')
  const [keyword, setKeyword] = useState('')
  const [reply, setReply] = useState('')
  const [prompt, setPrompt] = useState('')
  const [proposal, setProposal] = useState<Draft & { provider: string }>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  async function create() {
    setError('')
    setLoading(true)
    try {
      let draft: Draft & { provider?: string } = { name: name.trim(), draft: blankGraph() }
      if (mode === 'quick') {
        draft.draft = quickGraph(channel, keyword.trim(), reply.trim())
        const issues = validateGraph(draft.draft)
        if (issues.length) throw new Error(issues[0].message)
      }
      if (mode === 'generate') {
        if (!proposal) {
          setProposal(await api('ai/generate', { prompt: prompt.trim() }))
          return
        }
        draft = proposal
      }
      const flow = await api<Flow>('flows/save', { name: draft.name, draft: draft.draft })
      toast.success(
        draft.provider
          ? 'Draft created with ' + draft.provider + '. Review before publishing.'
          : 'Draft created'
      )
      go('automations', flow.id)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }
  return (
    <Modal
      title="New automation"
      open
      onClose={() => {
        if (!loading) close()
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <div className="ed-methods">
          {options.map(({ id, icon: Icon, title }) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              disabled={loading}
              onClick={() => {
                setMode(id)
                setProposal(undefined)
                setError('')
              }}
            >
              <Icon size={18} />
              {title}
            </button>
          ))}
        </div>
        {proposal ? (
          <>
            <strong>{proposal.name}</strong>
            <small className="muted">
              Generated with {proposal.provider}. Check the audience and every message before saving. You can
              edit this draft on the canvas.
            </small>
            <DraftSummary graph={proposal.draft} />
            <Review draft={proposal.draft} />
          </>
        ) : mode === 'generate' ? (
          <>
            <label className="field">
              What should happen?
              <textarea
                autoFocus
                required
                minLength={5}
                maxLength={2000}
                rows={5}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="When someone comments GUIDE on Instagram, ask about their goals and tag people who reply."
              />
            </label>
            <small className="muted">
              Uses the workspace AI settings or local rules when AI is off. Review all steps before
              publishing.
            </small>
          </>
        ) : (
          <label className="field">
            Automation name
            <input
              autoFocus
              required
              maxLength={120}
              placeholder="e.g. Send the launch guide"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        {mode === 'quick' && (
          <>
            <label className="field">
              Channel
              <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                {Object.entries(channelNames).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Message contains
              <input
                required
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="hours, opening times"
              />
            </label>
            <label className="field">
              Send this reply
              <textarea
                required
                rows={3}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder="We're open from 9 am to 6 pm on weekdays."
              />
            </label>
          </>
        )}
        {mode === 'new' && (
          <button className="ed-item" type="button" disabled={loading} onClick={() => go('templates')}>
            <LayoutTemplate size={18} />
            Browse templates
            <ArrowUpRight size={16} />
          </button>
        )}
        {error && <ErrorBox error={error} />}
        <div className="ed-end row">
          <Button
            variant="ghost"
            disabled={loading}
            onClick={() => (proposal ? setProposal(undefined) : close())}
          >
            {proposal ? 'Edit instructions' : 'Cancel'}
          </Button>
          <Button type="submit" disabled={loading}>
            {loading
              ? 'Creating…'
              : proposal
                ? 'Save as draft'
                : mode === 'generate'
                  ? 'Generate draft'
                  : 'Create draft'}
            <ArrowRight size={16} />
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function EditorRoute({ id }: { id: string }) {
  const { go } = useApp()
  const { data, error, reload } = useData<Flow>('flows/get', { id })
  if (!data)
    return error ? (
      <div className="stack">
        <ErrorBox error={error} />
        <div className="row">
          <Button onClick={reload}>Retry</Button>
          <Button variant="outline" onClick={() => go('automations')}>
            All automations
          </Button>
        </div>
      </div>
    ) : (
      <Loading />
    )
  return <Studio initial={data} />
}

function Library({ modal }: { modal?: Method }) {
  const { go, user } = useApp()
  const editable = canEdit(user.role)
  const { data, error, reload } = useData<Flow[]>('flows/list')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [channel, setChannel] = useState('')
  const [runs, setRuns] = useState<Flow>()
  const [pending, setPending] = useState(false)
  const rows = (data || []).filter((f) => {
    const trigger = entry(f.draft)
    return (
      (!filter || f.status === filter) &&
      (!channel || trigger?.data.channel === channel) &&
      [f.name, trigger?.data.keyword, events[trigger?.data.event]]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
  })
  async function change(f: Flow, copy: boolean) {
    setPending(true)
    try {
      if (copy) {
        const draft = await api<Flow>('flows/save', {
          name: f.name.slice(0, 110) + ' · Copy',
          draft: f.draft,
        })
        go('automations', draft.id)
      } else {
        const status = f.status === 'live' ? 'paused' : 'live'
        await api('flows/status', { id: f.id, status })
        toast.success(status === 'paused' ? 'Automation paused' : 'Automation resumed')
        reload()
      }
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <Page
      title="Automations"
      description="Build conversations and track their progress."
      actions={
        <>
          <Button variant="outline" onClick={() => go('templates')}>
            <LayoutTemplate size={16} />
            Templates
          </Button>
          {editable && (
            <Button variant="outline" onClick={() => go('automations', 'guided')}>
              <Sparkles size={16} />
              Guided setup
            </Button>
          )}
          {editable && (
            <Button onClick={() => go('automations', 'new')}>
              <Plus size={17} />
              New automation
            </Button>
          )}
        </>
      }
    >
      <div className="stack ed-library">
        <div className="ed-filters">
          <label className="ed-search">
            <Search size={16} />
            <input
              aria-label="Search automations"
              type="search"
              placeholder="Search by name or keyword"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select aria-label="Status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="live">Live</option>
            <option value="draft">Draft</option>
            <option value="paused">Paused</option>
          </select>
          <select aria-label="Channel filter" value={channel} onChange={(e) => setChannel(e.target.value)}>
            {Object.entries(channelNames).map(([v, label]) => (
              <option key={v} value={v}>
                {v ? label : 'All channels'}
              </option>
            ))}
          </select>
        </div>
        {error && <ErrorBox error={error} />}
        {!data && !error && <Loading />}
        {data && !rows.length && (
          <Empty
            title={data.length ? 'No matching automations' : 'Build your first automation'}
            description={
              data.length
                ? 'Try a different name, status or channel.'
                : 'Choose a ready-made workflow or create a quick keyword reply.'
            }
            action={
              data.length ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch('')
                    setFilter('')
                    setChannel('')
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button
                  onClick={() => go(editable ? 'automations' : 'templates', editable ? 'quick' : undefined)}
                >
                  {editable ? 'Create a quick reply' : 'Explore templates'}
                </Button>
              )
            }
          />
        )}
        {!!rows.length && (
          <div className="card ed-list">
            <div className="ed-list-row ed-list-head">
              <span>Automation</span>
              <span>Status</span>
              <span>Runs</span>
              <span>Completed</span>
              <span>Updated</span>
              <span>Actions</span>
            </div>
            {rows.map((f) => {
              const trigger = entry(f.draft)
              const isLive = f.status === 'live'
              const toggle = isLive ? 'Pause' : 'Resume'
              return (
                <div className="ed-list-row" key={f.id}>
                  <button className="ed-flow-name" onClick={() => go('automations', f.id)}>
                    <span className="ed-flow-icon">
                      <Workflow size={21} />
                    </span>
                    <span>
                      <strong>{f.name}</strong>
                      <small>
                        <Channel id={trigger?.data.channel} /> <span>·</span>{' '}
                        {trigger && Object.hasOwn(events, trigger.data.event) && events[trigger.data.event]}
                      </small>
                    </span>
                  </button>
                  <div>
                    <Status status={f.status} />
                  </div>
                  <span className="ed-metric">
                    <small>Runs </small>
                    {Number(f.runs).toLocaleString()}
                  </span>
                  <span className="ed-metric">
                    <small>Completed </small>
                    {Number(f.completed).toLocaleString()}
                  </span>
                  <span className="muted ed-date" title={new Date(f.updated_at).toLocaleString()}>
                    {new Date(f.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </span>
                  <div className="ed-list-actions">
                    {editable && f.status !== 'draft' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={toggle + ' ' + f.name}
                        title={toggle}
                        disabled={pending}
                        onClick={() => change(f, false)}
                      >
                        {isLive ? <Pause size={16} /> : <Play size={16} />}
                      </Button>
                    )}
                    {editable && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={'Duplicate ' + f.name}
                        title="Duplicate as draft"
                        disabled={pending}
                        onClick={() => change(f, true)}
                      >
                        <Copy size={16} />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={'Runs for ' + f.name}
                      title="Execution history"
                      onClick={() => setRuns(f)}
                    >
                      <Activity size={16} />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {modal === 'guided' && editable && <GuidedAutomationModal close={() => go('automations')} />}
      {modal && modal !== 'guided' && editable && <Creator initial={modal} close={() => go('automations')} />}
      {runs && <Runs flow={runs} close={() => setRuns(undefined)} />}
    </Page>
  )
}

export function Automations() {
  const { selectedId, workspace, user } = useApp()
  const modal: Method | undefined =
    selectedId === 'guided' ? 'guided' : options.find((o) => o.id === selectedId)?.id
  if (selectedId && !modal)
    return <EditorRoute key={[workspace.id, user.id, user.role, selectedId].join('/')} id={selectedId} />
  return <Library key={workspace.id} modal={modal} />
}

const sectors = ['All', 'Creators', 'Ecommerce', 'Agencies', 'Services']

export function Templates() {
  const { go, user, selectedId } = useApp()
  const category = sectors.includes(selectedId) ? selectedId : 'All'
  const [search, setSearch] = useState('')
  const [channel, setChannel] = useState('')
  const filtered = templates.filter((t) => {
    const trigger = entry(t.graph)?.data
    return (
      (category === 'All' || t.category === category) &&
      (!channel || channel === trigger?.channel) &&
      [t.name, t.description, trigger?.keyword, trigger?.event]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
  })
  const [selected, setSelected] = useState<AutomationTemplate>()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  async function useTemplate(t: AutomationTemplate) {
    setCreating(true)
    setError('')
    try {
      const f = await api<Flow>('flows/save', { name: t.name, draft: t.graph })
      go('automations', f.id)
      toast.success('Template added as a draft')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setCreating(false)
    }
  }
  return (
    <Page
      title="Templates"
      description="Choose a starting point and tailor each step to your audience."
      actions={
        canEdit(user.role) && (
          <Button variant="outline" onClick={() => go('automations', 'new')}>
            <Plus size={16} />
            Start blank
          </Button>
        )
      }
    >
      <div className="ed-categories">
        {sectors.map((c) => (
          <button
            key={c}
            aria-pressed={category === c}
            onClick={() => go('templates', c === 'All' ? undefined : c)}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="ed-filters">
        <label className="ed-search">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search templates"
            placeholder="Search by name, trigger or keyword"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select aria-label="Template channel" value={channel} onChange={(e) => setChannel(e.target.value)}>
          {Object.entries(channelNames).map(([k, v]) => (
            <option key={k} value={k}>
              {k ? v : 'All channels'}
            </option>
          ))}
        </select>
        <span className="muted" aria-live="polite">
          {filtered.length} of {templates.length} templates
        </span>
      </div>
      {!filtered.length && (
        <Empty
          title="No matching templates"
          description="Try another channel or search term."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch('')
                setChannel('')
                go('templates')
              }}
            >
              Clear filters
            </Button>
          }
        />
      )}
      <div className="ed-templates">
        {filtered.map((t) => (
          <button
            className="card ed-template"
            key={t.id}
            onClick={() => {
              setSelected(t)
              setError('')
            }}
          >
            <span className="ed-illustration" data-sector={t.category}>
              {t.graph.nodes.slice(0, 4).map((n) => (
                <span key={n.id}>
                  <BlockIcon kind={n.type} />
                </span>
              ))}
            </span>
            <span className="ed-template-body">
              <span className="ed-between row">
                <Channel id={entry(t.graph)?.data.channel} />
                <Badge>{t.category}</Badge>
              </span>
              <strong>{t.name}</strong>
              <span className="muted">{t.description}</span>
              <span className="ed-preview">
                {t.graph.nodes.length} steps{' '}
                <span>
                  Preview <ArrowRight size={15} />
                </span>
              </span>
            </span>
          </button>
        ))}
      </div>
      {selected && (
        <Modal
          open
          title={selected.name}
          description={selected.description}
          onClose={() => {
            if (!creating) setSelected(undefined)
          }}
        >
          <div className="stack">
            <div className="ed-steps">
              {selected.graph.nodes.map((n) => (
                <div key={n.id} className="ed-step">
                  <BlockIcon kind={n.type} />
                  <span>
                    <strong>{title(n)}</strong>
                    <small>{summary(n)}</small>
                  </span>
                </div>
              ))}
            </div>
            <small className="muted">
              Review the trigger, messages, channel settings and team names before publishing. Preview uses
              sample content.
            </small>
            {error && <ErrorBox error={error} />}
            <div className="row ed-end">
              <Button variant="ghost" disabled={creating} onClick={() => setSelected(undefined)}>
                Close
              </Button>
              {canEdit(user.role) && (
                <Button disabled={creating} onClick={() => useTemplate(selected)}>
                  {creating ? 'Adding…' : 'Use template'}
                  <ChevronRight size={15} />
                </Button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </Page>
  )
}
