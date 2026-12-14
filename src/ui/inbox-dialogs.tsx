'use client'
import { useState, useEffect, useRef } from 'react'
import { ConversationInsights } from './ai-insights'
import type { Overview } from '../shared/ai'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  MessageSquareText,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, useApp, useData } from './kit'
import { channels, channelNames, priorities, weekdays, type Branding, type TeamHours } from '../shared/inbox'

export type SavedView = {
  id: string
  name: string
  folder: string
  filters: Filters & { queue?: string }
  shared: boolean
  user_id?: string | null
}
export type Preferences = {
  teams: string[]
  agents: { id: string; name: string; team: string; available: boolean }[]
  open: boolean
  config: TeamHours
  replies: { id: string; title: string; body: string }[]
  views?: SavedView[]
  folders?: string[]
}
export type Filters = { channel?: string; team?: string; priority?: string; label?: string; folder?: string }
export function channelTitle(name: string) {
  return channelNames[channels.indexOf(name)] || name
}
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Unable to complete this action.'
}
type Dialog = { close: () => void }

function ChannelOptions() {
  return (
    <>
      {channels.map((channel, i) => (
        <option key={channel} value={channel}>
          {channelNames[i]}
        </option>
      ))}
    </>
  )
}
function PriorityOptions() {
  return (
    <>
      {priorities.map((p) => (
        <option key={p} value={p}>
          {p[0].toUpperCase() + p.slice(1)}
        </option>
      ))}
    </>
  )
}
export function FilterDialog({
  close,
  teams,
  folders = [],
  filters,
  apply,
}: Dialog & { teams: string[]; folders?: string[]; filters: Filters; apply: (f: Filters) => void }) {
  const [draft, set] = useState(filters)
  return (
    <Modal open title="Filter conversations" onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          apply({ ...draft, label: draft.label?.trim(), folder: draft.folder?.trim() })
          close()
        }}
      >
        <label className="field">
          Channel
          <select value={draft.channel || ''} onChange={(e) => set({ ...draft, channel: e.target.value })}>
            <option value="">All channels</option>
            <ChannelOptions />
          </select>
        </label>
        <label className="field">
          Team
          <select value={draft.team || ''} onChange={(e) => set({ ...draft, team: e.target.value })}>
            <option value="">All teams</option>
            {teams.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Priority
          <select value={draft.priority || ''} onChange={(e) => set({ ...draft, priority: e.target.value })}>
            <option value="">Any priority</option>
            <PriorityOptions />
          </select>
        </label>
        <label className="field">
          Folder
          <input
            list="ib-filter-folders"
            maxLength={64}
            placeholder="All folders"
            value={draft.folder || ''}
            onChange={(e) => set({ ...draft, folder: e.target.value })}
          />
          <datalist id="ib-filter-folders">
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </datalist>
        </label>
        <label className="field">
          Label
          <input
            maxLength={48}
            value={draft.label || ''}
            onChange={(e) => set({ ...draft, label: e.target.value })}
          />
        </label>
        <div className="row ib-end">
          <Button
            variant="ghost"
            onClick={() => {
              apply({})
              close()
            }}
          >
            Reset filters
          </Button>
          <Button type="submit">Apply filters</Button>
        </div>
      </form>
    </Modal>
  )
}

function duration(s: number | null) {
  if (s === null) return '–'
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's'
  return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'
}
export function ReportDialog({ close }: Dialog) {
  const { data, error } = useData<{
    rows: {
      channel: string | null
      started: number
      answered: number
      median: number | null
      average: number | null
    }[]
  }>('inbox/report')
  return (
    <Modal
      open
      wide
      title="First response time"
      description="Conversations that received their first inbound message in the past 30 days."
      onClose={close}
    >
      {error ? (
        <ErrorBox error={error} />
      ) : !data ? (
        <Loading />
      ) : !data.rows[0]?.started ? (
        <Empty
          title="No new conversations"
          description="Response data will appear here once a new conversation starts."
        />
      ) : (
        <div className="stack">
          <div className="ib-table">
            <table className="table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Started</th>
                  <th>Answered</th>
                  <th>Median</th>
                  <th>Average</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.channel || 'all'}>
                    <td>
                      <strong>{r.channel ? channelTitle(r.channel) : 'All channels'}</strong>
                    </td>
                    <td>{r.started}</td>
                    <td>{r.answered}</td>
                    <td>{duration(r.median)}</td>
                    <td>{duration(r.average)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            Time runs from the first inbound message to the first human reply that reached sent status. It
            includes hours outside the support schedule. Unanswered conversations and automated replies are
            excluded from the timing calculations.
          </p>
        </div>
      )}
    </Modal>
  )
}

export function RoutingDialog({ close, prefs, reload }: Dialog & { prefs: Preferences; reload: () => void }) {
  const [draft, set] = useState(prefs.config)
  const [busy, busySet] = useState(false)
  const [error, showError] = useState('')
  const patch = (i: number, p: any) =>
    set({ ...draft, rules: draft.rules.map((r, index) => (index === i ? { ...r, ...p } : r)) })
  function move(i: number, delta: number) {
    const rules = [...draft.rules]
    rules.splice(i + delta, 0, ...rules.splice(i, 1))
    set({ ...draft, rules })
  }
  async function save() {
    busySet(true)
    showError('')
    try {
      await api('inbox/settings', draft)
      toast.success('Inbox schedule saved')
      reload()
      close()
    } catch (e) {
      showError(errorText(e))
    } finally {
      busySet(false)
    }
  }
  return (
    <Modal open wide title="Hours and routing" onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="ib-hours">
          <label className="field">
            Time zone
            <input
              list="ib-zones"
              value={draft.timezone}
              required
              maxLength={64}
              onChange={(e) => set({ ...draft, timezone: e.target.value })}
            />
          </label>
          <datalist id="ib-zones">
            <option>UTC</option>
            {Intl.supportedValuesOf?.('timeZone').map((z) => (
              <option key={z}>{z}</option>
            ))}
          </datalist>
          <label className="field">
            Open
            <input
              type="time"
              required
              value={draft.start}
              onChange={(e) => set({ ...draft, start: e.target.value })}
            />
          </label>
          <label className="field">
            Close
            <input
              type="time"
              required
              value={draft.end}
              onChange={(e) => set({ ...draft, end: e.target.value })}
            />
          </label>
        </div>
        <div className="ib-days">
          {weekdays.map((day, i) => (
            <Button
              key={day}
              aria-pressed={draft.days.includes(i)}
              variant={draft.days.includes(i) ? 'default' : 'outline'}
              onClick={() =>
                set({
                  ...draft,
                  days: draft.days.includes(i) ? draft.days.filter((d) => d !== i) : draft.days.concat(i),
                })
              }
            >
              {day}
            </Button>
          ))}
        </div>
        <p className="muted">
          Use the same opening and closing time for a full day. Overnight shifts start on the selected days.
        </p>
        <strong>Response targets (minutes)</strong>
        <div className="ib-hours">
          {(['urgent', 'high', 'normal', 'low'] as const).map((tier) => (
            <label key={tier} className="field">
              {tier[0].toUpperCase() + tier.slice(1)}
              <input
                type="number"
                min={1}
                max={10080}
                value={draft.slaMinutes?.[tier] ?? (tier === 'urgent' ? 15 : tier === 'high' ? 60 : tier === 'normal' ? 240 : 1440)}
                onChange={(e) =>
                  set({
                    ...draft,
                    slaMinutes: {
                      urgent: draft.slaMinutes?.urgent ?? 15,
                      high: draft.slaMinutes?.high ?? 60,
                      normal: draft.slaMinutes?.normal ?? 240,
                      low: draft.slaMinutes?.low ?? 1440,
                      [tier]: Math.max(1, Number(e.target.value) || 1),
                    },
                  })
                }
              />
            </label>
          ))}
        </div>
        <div className="row ib-between">
          <strong>Assignment rules</strong>
          <Button
            size="sm"
            variant="outline"
            disabled={draft.rules.length >= 20}
            onClick={() =>
              set({
                ...draft,
                rules: [...draft.rules, { team: '', priority: 'normal', channel: '*', assign: true }],
              })
            }
          >
            <Plus size={15} />
            Add rule
          </Button>
        </div>
        <p className="muted">
          The first matching rule sets the team and priority on new conversations. During support hours,
          automatic assignment chooses an available teammate with the fewest open conversations.
        </p>
        <datalist id="ib-routing-teams">
          {prefs.teams.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </datalist>
        {draft.rules.map((rule, i) => (
          <div key={i} className="ib-rule">
            <div className="ib-hours">
              <label className="field">
                Channel
                <select value={rule.channel} onChange={(e) => patch(i, { channel: e.target.value })}>
                  <option value="*">All channels</option>
                  <ChannelOptions />
                </select>
              </label>
              <label className="field">
                Team
                <input
                  maxLength={64}
                  list="ib-routing-teams"
                  placeholder="Any team"
                  value={rule.team}
                  onChange={(e) => patch(i, { team: e.target.value })}
                />
              </label>
              <label className="field">
                Priority
                <select value={rule.priority} onChange={(e) => patch(i, { priority: e.target.value })}>
                  <PriorityOptions />
                </select>
              </label>
            </div>
            <div className="row ib-between">
              <label className="row">
                <input
                  type="checkbox"
                  checked={rule.assign}
                  onChange={(e) => patch(i, { assign: e.target.checked })}
                />
                Assign automatically
              </label>
              <div className="row">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Move rule up"
                  disabled={!i}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={15} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Move rule down"
                  disabled={i === draft.rules.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={15} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Remove rule"
                  onClick={() => set({ ...draft, rules: draft.rules.filter((_, n) => i !== n) })}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            </div>
          </div>
        ))}
        {!!error && <ErrorBox error={error} />}
        <div className="row ib-end">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save changes
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function SavedDialog({
  close,
  prefs,
  insert,
  reload,
}: Dialog & { prefs: Preferences; insert: (s: string) => void; reload: () => void }) {
  const [draft, set] = useState<{ id?: string; title: string; body: string } | null>(null)
  const [search, query] = useState('')
  const [error, showError] = useState('')
  const [busy, setBusy] = useState(false)
  const replies = prefs.replies.filter((r) =>
    (r.title + ' ' + r.body).toLowerCase().includes(search.toLowerCase())
  )
  async function write(remove = false) {
    if (!draft || (remove && !confirm('Delete this reply for everyone in this workspace?'))) return
    setBusy(true)
    showError('')
    try {
      await api(remove ? 'inbox/delete-reply' : 'inbox/reply', draft)
      reload()
      set(null)
      query('')
      toast.success(remove ? 'Reply deleted' : 'Reply saved')
    } catch (e) {
      showError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      title={!draft ? 'Saved replies' : draft.id ? 'Edit saved reply' : 'New saved reply'}
      onClose={close}
    >
      {draft ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void write()
          }}
        >
          <label className="field">
            Title
            <input
              autoFocus
              maxLength={100}
              required
              value={draft.title}
              onChange={(e) => set({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="field">
            Reply
            <textarea
              rows={6}
              maxLength={10000}
              required
              value={draft.body}
              onChange={(e) => set({ ...draft, body: e.target.value })}
            />
          </label>
          <p className="muted">Everyone in this workspace can use and edit saved replies.</p>
          {error && <ErrorBox error={error} />}
          <div className="row ib-end">
            {draft.id && (
              <Button variant="ghost" disabled={busy} onClick={() => void write(true)}>
                <Trash2 size={14} />
                Delete
              </Button>
            )}
            <Button variant="outline" onClick={() => set(null)}>
              Back
            </Button>
            <Button type="submit" disabled={busy}>
              Save reply
            </Button>
          </div>
        </form>
      ) : (
        <div className="stack">
          <div className="row">
            <input
              aria-label="Find a saved reply"
              placeholder="Search replies"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
            <Button
              onClick={() => {
                set({ title: '', body: '' })
                showError('')
              }}
            >
              <Plus size={16} />
              New
            </Button>
          </div>
          {!replies.length ? (
            <Empty
              title={search ? 'No matches' : 'Your reply library is empty'}
              description={search ? 'Try another search.' : 'Save a common answer to reuse it here.'}
            />
          ) : (
            replies.map((reply) => (
              <div key={reply.id} className="row ib-saved">
                <button
                  type="button"
                  onClick={() => {
                    insert(reply.body)
                    close()
                  }}
                >
                  <strong>{reply.title}</strong>
                  <span className="muted">{reply.body}</span>
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={'Edit ' + reply.title}
                  onClick={() => {
                    set(reply)
                    showError('')
                  }}
                >
                  <Pencil size={16} />
                </Button>
              </div>
            ))
          )}
        </div>
      )}
    </Modal>
  )
}

const tasks = {
  reply: 'Draft a reply',
  summary: 'Summarize',
  sentiment: 'Sentiment',
  intent: 'Intent',
  translate: 'Translate',
}
type AssistResult = {
  provider: string
  text: string
  handoff?: boolean
  sources: { title: string; url: string; id: string }[]
}
export function AssistDialog({ close, id, insert }: Dialog & { id: string; insert: (s: string) => void }) {
  const [task, choose] = useState<keyof typeof tasks>('reply')
  const [instructions, set] = useState('')
  const { data: ai } = useData<Overview>('ai/list')
  const [agentId, selectAgent] = useState('')
  const [result, show] = useState<AssistResult>()
  const [busy, waiting] = useState(false)
  const [error, showError] = useState('')
  async function generate() {
    show(undefined)
    waiting(true)
    showError('')
    try {
      show(await api('ai/assist', { conversationId: id, task, instructions, agentId }))
    } catch (e) {
      showError(errorText(e))
    } finally {
      waiting(false)
    }
  }
  return (
    <Modal
      open
      title="Conversation assistant"
      description="Uses recent messages and your workspace AI settings. Review suggestions before sending."
      onClose={close}
    >
      <ConversationInsights id={id} />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void generate()
        }}
      >
        <label className="field">
          Task
          <select
            value={task}
            disabled={busy}
            onChange={(e) => {
              choose(e.target.value as keyof typeof tasks)
              selectAgent('')
              show(undefined)
              showError('')
            }}
          >
            {Object.entries(tasks).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Assistant
          <select
            value={agentId}
            disabled={busy}
            onChange={(e) => {
              selectAgent(e.target.value)
              show(undefined)
            }}
          >
            <option value="">Workspace default</option>
            {ai?.agents
              ?.filter((a) => a.tasks.includes(task))
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          {task === 'translate' ? 'Target language' : 'Instructions (optional)'}
          <input
            maxLength={500}
            disabled={busy}
            required={task === 'translate'}
            placeholder={task === 'translate' ? 'French' : 'Keep it concise'}
            value={instructions}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {result && (
          <div className="stack ib-rule">
            <div className="row">
              <Badge tone="purple">{result.provider}</Badge>
              {result.handoff && <Badge tone="amber">Human review required</Badge>}
            </div>
            <div className="ib-pre">{result.text}</div>
            {!!result.sources?.length && (
              <div className="stack">
                <strong>Sources</strong>
                {result.sources.map((s, i) =>
                  /^https:\/\//.test(s.url) ? (
                    <a className="row" key={i} href={s.url} target="_blank" rel="noreferrer">
                      {s.title}
                      <ExternalLink size={14} />
                    </a>
                  ) : (
                    <span key={i}>{s.title}</span>
                  )
                )}
              </div>
            )}
          </div>
        )}
        {error && <ErrorBox error={error} />}
        <div className="row ib-end">
          <Button type="submit" variant={result ? 'outline' : 'default'} disabled={busy}>
            <Sparkles size={15} />
            {busy ? 'Working…' : result ? 'Try again' : 'Generate'}
          </Button>
          {result && !result.handoff && task === 'reply' && (
            <Button
              onClick={() => {
                insert(result.text)
                close()
              }}
            >
              <MessageSquareText size={15} />
              Use draft
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}

type Widget = { url: string; enabled: boolean; config: Branding }
function WidgetForm({ initial, reload }: { initial: Widget; reload: () => void }) {
  const [config, set] = useState(initial.config)
  const [sites, setSites] = useState(config.sites.join('\n'))
  const [enabled, toggle] = useState(initial.enabled)
  const [busy, waiting] = useState(false)
  const [error, showError] = useState('')
  const [preview, open] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const dismiss = (event: MessageEvent) => {
      if (
        event.origin === new URL(initial.url).origin &&
        event.source === frame.current?.contentWindow &&
        event.data === 'widget:close'
      )
        open(false)
    }
    window.addEventListener('message', dismiss)
    return () => window.removeEventListener('message', dismiss)
  }, [initial.url])
  const snippet = '<script async src="' + initial.url + '/loader.js"></script>'
  async function save() {
    waiting(true)
    showError('')
    try {
      await api('inbox/widget-save', {
        config: { ...config, sites: sites.split(/\s+/).filter(Boolean) },
        enabled,
      })
      reload()
      toast.success('Website chat updated')
    } catch (e) {
      showError(errorText(e))
    } finally {
      waiting(false)
    }
  }
  return (
    <div className="card stack ib-widget">
      <div className="row ib-between">
        <h2>Website chat</h2>
        <Badge tone={initial.enabled ? 'green' : 'gray'}>{initial.enabled ? 'Connected' : 'Off'}</Badge>
      </div>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label className="row">
          <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
          Enable website chat
        </label>
        <div className="ib-hours">
          <label className="field">
            Title
            <input
              required
              maxLength={60}
              value={config.title}
              onChange={(e) => set({ ...config, title: e.target.value })}
            />
          </label>
          <label className="field">
            Accent
            <input
              type="color"
              value={config.color}
              onChange={(e) => set({ ...config, color: e.target.value })}
            />
          </label>
          <label className="field">
            Position
            <select
              value={config.side}
              onChange={(e) => set({ ...config, side: e.target.value as Branding['side'] })}
            >
              <option value="left">Left</option>
              <option value="right">Right</option>
            </select>
          </label>
        </div>
        <label className="field">
          Greeting
          <textarea
            rows={2}
            required
            value={config.welcome}
            maxLength={320}
            onChange={(e) => set({ ...config, welcome: e.target.value })}
          />
        </label>
        <label className="field">
          Allowed website origins
          <textarea
            rows={2}
            required
            value={sites}
            onChange={(e) => setSites(e.target.value)}
            placeholder="https://shop.example.com"
          />
        </label>
        <small className="muted">
          Enter one exact HTTPS origin per line, with no paths or wildcards. Localhost works for testing.
        </small>
        {error && <ErrorBox error={error} />}
        <div className="row ib-between ib-wrap">
          <Button type="submit" disabled={busy}>
            <Check size={15} />
            Save chat settings
          </Button>
          {initial.enabled && (
            <Button variant="outline" onClick={() => open(true)}>
              Open saved chat
            </Button>
          )}
        </div>
      </form>
      {initial.enabled && (
        <>
          <label className="field">
            Add this script to your website
            <textarea aria-label="Chat embed code" rows={3} readOnly value={snippet} />
          </label>
          <div>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(snippet)
                  toast.success('Embed code copied')
                } catch {
                  toast.error('Select and copy the embed code manually.')
                }
              }}
            >
              <Copy size={14} />
              Copy code
            </Button>
          </div>
        </>
      )}
      {preview && (
        <Modal
          open
          title="Website chat"
          description="Messages here create conversations in your inbox and can start live automations."
          onClose={() => open(false)}
        >
          <iframe
            ref={frame}
            title="Chat with your team"
            referrerPolicy="origin"
            src={initial.url + '/frame'}
            className="ib-frame"
          />
        </Modal>
      )}
    </div>
  )
}
function WidgetLoad() {
  const { data, error, reload } = useData<Widget>('inbox/widget')
  if (error) return <ErrorBox error={error} />
  if (!data) return <Loading />
  return <WidgetForm initial={data} reload={reload} />
}
export function WidgetSettings() {
  const { user } = useApp()
  if (!['admin', 'owner'].includes(user.role)) return null
  return <WidgetLoad />
}
