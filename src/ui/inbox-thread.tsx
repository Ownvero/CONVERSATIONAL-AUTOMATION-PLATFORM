'use client'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  CheckCheck,
  CircleCheck,
  Download,
  Hand,
  Info,
  LockKeyhole,
  Mail,
  MailOpen,
  MessageSquare,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  StickyNote,
  X,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  api,
  Avatar,
  Badge,
  Button,
  ChannelIcon,
  Empty,
  ErrorBox,
  Loading,
  Modal,
  useApp,
  useData,
} from './kit'
import { AssistDialog, channelTitle, errorText, type Preferences, SavedDialog } from './inbox-dialogs'
import { checkAttachment, priorities, textLimits } from '../shared/inbox'

type Conversation = {
  id: string
  contact_id: string
  channel: string
  name: string
  address?: string
  email: string
  phone: string
  connection?: string
  tags: string[]
  score: number
  stage: string
  fields: Record<string, unknown>
  source: string
  suppressed: boolean
  consent: string
  priority: string
  human: boolean
  team: string
  assignee_id: string | null
  labels: string[]
  status: string
  unread: number
}
type Message = {
  id: string
  direction: 'in' | 'out' | 'note'
  body: string
  created_at: string
  status: string
  sender?: string
  run_id?: string
  campaign_id?: string
  error?: string
  read_at?: string
  event_type?: string
  comment_at?: string
  private_eligible: boolean
  media?: { url?: string; name?: string; type?: string; providerId?: string }
  buttons?: string[]
  quick_replies?: string[]
  carousel?: { title: string; subtitle?: string; url?: string }[]
}
type Template = { id: string; name: string; language: string; body: string }
type Thread = {
  detail: Conversation
  templates: Template[]
  messages: Message[]
  more: boolean
  blocked: string | null
}
type Update = {
  assigneeId?: string | null
  team?: string
  status?: string
  labels?: string[]
  human?: boolean
  priority?: string
  read?: boolean
  seen?: string
}
type ContextProps = { v: Conversation; prefs: Preferences; write: boolean; change: (update: Update) => void }
function Assignment({ v, prefs, write, change }: ContextProps) {
  const { go, user } = useApp()
  const [team, setTeam] = useState(v.team)
  const [label, setLabel] = useState('')
  const agent = prefs.agents.find((a) => a.id === v.assignee_id)
  useEffect(() => setTeam(v.team), [v.team])
  return (
    <div className="ib-profile">
      <div className="ib-person">
        <Avatar name={v.name} size={54} />
        <strong>{v.name}</strong>
        <div className="row">
          <Badge tone="purple">{v.stage}</Badge>
          <small className="muted">Score {v.score}</small>
        </div>
        <Button size="sm" variant="ghost" onClick={() => go('contacts', v.contact_id)}>
          View profile
          <ArrowUpRight size={14} />
        </Button>
      </div>
      <div className="ib-block">
        <div className="row ib-between">
          <strong>Assignment</strong>
          {write && agent?.id !== user.id && (
            <Button size="sm" variant="ghost" onClick={() => change({ assigneeId: user.id })}>
              Assign to me
            </Button>
          )}
        </div>
        <label className="field">
          Agent
          <select
            disabled={!write}
            value={v.assignee_id || ''}
            onChange={(e) => change({ assigneeId: e.target.value || null })}
          >
            <option value="">Unassigned</option>
            {prefs.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.available ? '' : ' · Away'}
              </option>
            ))}
          </select>
        </label>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            change({ team: team.trim() })
          }}
        >
          <label className="field">
            Team
            <span className="row">
              <input
                list="ib-teams"
                placeholder="No team"
                disabled={!write}
                maxLength={64}
                value={team}
                onChange={(e) => setTeam(e.target.value)}
              />
              {write && team !== v.team && (
                <Button type="submit" size="icon" aria-label="Save team">
                  <Check size={15} />
                </Button>
              )}
            </span>
          </label>
          <datalist id="ib-teams">
            {prefs.teams.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </datalist>
        </form>
        <label className="field">
          Priority
          <select disabled={!write} value={v.priority} onChange={(e) => change({ priority: e.target.value })}>
            {priorities.map((p) => (
              <option key={p} value={p}>
                {p[0].toUpperCase() + p.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="ib-block">
        <strong>Conversation labels</strong>
        <div className="row ib-wrap">
          {v.labels.map((l) => (
            <span key={l} className="ib-chip">
              {l}
              {write && (
                <button
                  type="button"
                  aria-label={'Remove ' + l}
                  onClick={() => change({ labels: v.labels.filter((item) => item !== l) })}
                >
                  <X size={12} />
                </button>
              )}
            </span>
          ))}
          {!write && !v.labels.length && <span className="muted">None</span>}
        </div>
        {write && (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              if (label.trim()) {
                change({ labels: [...v.labels, label.trim()] })
                setLabel('')
              }
            }}
          >
            <input
              aria-label="Add label"
              placeholder="Add label"
              maxLength={48}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Button
              type="submit"
              size="icon"
              variant="outline"
              aria-label="Save label"
              disabled={!label.trim() || v.labels.length >= 30}
            >
              <Plus size={15} />
            </Button>
          </form>
        )}
      </div>
      <div className="ib-block">
        <strong>Contact details</strong>
        <dl>
          {v.email && (
            <>
              <dt>Email</dt>
              <dd>{v.email}</dd>
            </>
          )}
          {v.phone && (
            <>
              <dt>Phone</dt>
              <dd>{v.phone}</dd>
            </>
          )}
          {v.address && v.address !== v.email && v.address !== v.phone && (
            <>
              <dt>{channelTitle(v.channel)}</dt>
              <dd>{v.address}</dd>
            </>
          )}
          <dt>Consent</dt>
          <dd>{v.suppressed ? 'Suppressed' : v.consent}</dd>
          {v.source && (
            <>
              <dt>Source</dt>
              <dd>{v.source}</dd>
            </>
          )}
          {Object.entries(v.fields).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
            </div>
          ))}
        </dl>
        {!!v.tags.length && (
          <div className="row ib-wrap">
            {v.tags.map((t) => (
              <Badge key={t}>{t}</Badge>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

type Upload = { name: string; base64: string }
function asUpload(file: File): Promise<Upload> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Unable to read attachment'))
    reader.onload = () => resolve({ name: file.name, base64: String(reader.result).split(',')[1] })
    reader.readAsDataURL(file)
  })
}
type ComposeProps = {
  thread: Thread
  prefs: Preferences
  reloadPrefs: () => void
  reload: () => void
  comment?: Message
  clearComment: () => void
}
function Composer({ thread, prefs, reloadPrefs, reload, comment, clearComment }: ComposeProps) {
  const { detail: v, templates } = thread
  const [note, setNote] = useState(false)
  const [replyText, setReply] = useState('')
  const [noteText, setInternal] = useState('')
  const text = note ? noteText : replyText
  const set = note ? setInternal : setReply
  const [busy, waiting] = useState(false)
  const [replyFile, pickReply] = useState<Upload>()
  const [internalFile, pickInternal] = useState<Upload>()
  const file = note ? internalFile : replyFile
  const pick = note ? pickInternal : pickReply
  const [dialog, open] = useState('')
  const [templateId, choose] = useState('')
  const [error, showError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const previous = useRef<{ body: string; key: string } | undefined>(undefined)
  const template = templates.find((t) => t.id === templateId)
  const max = note ? 10000 : textLimits[v.channel] || 10000
  const restricted = note
    ? ''
    : v.status === 'resolved'
      ? 'Reopen this conversation to reply.'
      : comment || template
        ? ''
        : thread.blocked
  useEffect(() => {
    if (comment) {
      setNote(false)
      choose('')
      pickReply(undefined)
      field.current?.focus()
    }
  }, [comment?.id])
  const add = (value: string) => {
    set((old) => (old ? old + '\n' + value : value))
    setTimeout(() => field.current?.focus())
  }
  async function attach(next: File) {
    showError('')
    try {
      if (next.size > 2097152 || next.size < 1) throw new Error('Choose a file up to 2 MB.')
      if (!/\.(png|jpe?g|webp|mp3|mp4|pdf|txt)$/i.test(next.name))
        throw new Error('Use a JPG, PNG, WebP, MP3, MP4, PDF or TXT file.')
      if (!note) {
        const type = next.type.split('/')[0]
        const reason = checkAttachment(
          v.channel,
          ['image', 'video', 'audio'].includes(type) ? type : 'file',
          text.trim()
        )
        if (reason) throw new Error(reason)
      }
      pick(await asUpload(next))
    } catch (e) {
      showError(errorText(e))
    }
  }
  async function send() {
    if (busy || restricted || (!template && !file && !text.trim())) return
    waiting(true)
    showError('')
    const payload = {
      id: v.id,
      body: template?.body || text.trim(),
      file,
      note,
      templateId: template?.id,
      comment: comment?.id,
    }
    const body = JSON.stringify(payload)
    if (previous.current?.body !== body) previous.current = { body, key: crypto.randomUUID() }
    try {
      await api('inbox/send', { ...payload, key: previous.current.key })
      previous.current = undefined
      pick(undefined)
      choose('')
      set('')
      setNote(false)
      clearComment()
      reload()
    } catch (e) {
      showError(errorText(e))
    } finally {
      waiting(false)
    }
  }
  return (
    <div className={'ib-compose' + (note ? ' is-note' : '')}>
      <div className="ib-modes">
        <button
          type="button"
          aria-pressed={!note}
          disabled={busy}
          onClick={() => {
            setNote(false)
            showError('')
          }}
        >
          <MessageSquare size={14} />
          Reply
        </button>
        <button
          type="button"
          aria-pressed={note}
          disabled={busy}
          onClick={() => {
            clearComment()
            choose('')
            setNote(true)
            showError('')
          }}
        >
          <StickyNote size={14} />
          Note
        </button>
        {!!templates.length && !note && (
          <select
            className="ib-template"
            aria-label="Approved template"
            value={templateId}
            onChange={(e) => {
              choose(e.target.value)
              pick(undefined)
            }}
          >
            <option value="">WhatsApp templates</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.language}
              </option>
            ))}
          </select>
        )}
      </div>
      {comment && (
        <div className="ib-banner">
          <span>Private reply to “{comment.body.slice(0, 64)}”</span>
          <Button variant="ghost" size="icon" aria-label="Cancel private reply" onClick={clearComment}>
            <X size={14} />
          </Button>
        </div>
      )}
      {note && (
        <small className="row ib-note-label">
          <LockKeyhole size={12} />
          Only teammates can see this note.
        </small>
      )}
      {restricted ? (
        <p className="ib-warning">{restricted}</p>
      ) : (
        <>
          <textarea
            ref={field}
            rows={2}
            aria-label={note ? 'Internal note' : 'Message'}
            readOnly={!!template}
            disabled={busy}
            maxLength={max}
            placeholder={note ? 'Add an internal note…' : 'Write a reply…'}
            value={template?.body || text}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
          />
          {file && (
            <div className="ib-banner">
              <Paperclip size={14} />
              <span>{file.name}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove attachment"
                onClick={() => pick(undefined)}
              >
                <X size={14} />
              </Button>
            </div>
          )}
        </>
      )}
      {error && <ErrorBox error={error} />}
      <div className="ib-tools">
        <input
          type="file"
          hidden
          aria-label="Attachment up to 2 MB"
          ref={fileRef}
          accept=".jpg,.jpeg,.png,.webp,.pdf,.mp3,.mp4,.txt"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void attach(file)
            e.target.value = ''
          }}
        />
        <Button
          size="icon"
          variant="ghost"
          aria-label="Attach file"
          title={
            !note && ['line', 'viber'].includes(v.channel)
              ? 'Use a text link for this channel'
              : 'Attach file up to 2 MB'
          }
          disabled={
            !!restricted ||
            busy ||
            !!template ||
            !!comment ||
            (!note && ['line', 'viber'].includes(v.channel))
          }
          onClick={() => fileRef.current?.click()}
        >
          <Paperclip size={17} />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Saved replies"
          title="Saved replies"
          disabled={!!restricted || busy || !!template}
          onClick={() => open('saved')}
        >
          <Bookmark size={17} />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="ib-assist"
          aria-label="Assist"
          title="Conversation assistant"
          disabled={busy}
          onClick={() => open('assist')}
        >
          <Sparkles size={16} />
          <span>Assist</span>
        </Button>
        <Button
          size="sm"
          className="ib-send"
          disabled={
            busy || !!restricted || (!template && !text.trim() && !file) || (text.length > max && !template)
          }
          onClick={() => void send()}
        >
          {busy ? 'Saving…' : note ? 'Add note' : 'Send'}
          <Send size={14} />
        </Button>
      </div>
      {dialog === 'saved' && (
        <SavedDialog prefs={prefs} reload={reloadPrefs} close={() => open('')} insert={add} />
      )}
      {dialog === 'assist' && (
        <AssistDialog
          id={v.id}
          close={() => open('')}
          insert={(s) => {
            choose('')
            setNote(false)
            setReply((old) => (old ? old + '\n' + s : s))
          }}
        />
      )}
    </div>
  )
}

function dateLabel(value: string) {
  const d = new Date(value)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return 'Today'
  today.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
function safeLink(value?: string) {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.origin === window.location.origin) return value
  } catch {}
}
function Bubble({ m, reply, write }: { m: Message; reply?: (m: Message) => void; write: boolean }) {
  const link = m.media?.providerId
    ? write
      ? '/api/v1/channels/media/' + m.id
      : undefined
    : safeLink(m.media?.url)
  const failed = ['failed', 'blocked', 'uncertain'].includes(m.status)
  const incoming = m.direction === 'in'
  const choices = m.buttons || m.quick_replies || []
  return (
    <article className={'ib-item ib-' + m.direction}>
      <div className="ib-bubble">
        {!incoming && m.direction === 'note' && (
          <strong>
            <LockKeyhole size={12} /> Internal note
          </strong>
        )}
        {incoming && m.event_type && m.event_type !== 'message' && <strong>{m.event_type}</strong>}
        {m.body && <div className="ib-pre">{m.body}</div>}
        {link ? (
          <a className="row ib-download" href={link} target="_blank" rel="noopener noreferrer">
            <Download size={14} />
            {m.media?.name || 'Open attachment'}
          </a>
        ) : (
          m.media?.type && (
            <span className="row">
              <Paperclip size={14} />
              {m.media.name || m.media.type}
            </span>
          )
        )}
        {choices.length > 0 && (
          <div className="row ib-wrap">
            {choices.map((choice, i) => (
              <span className="ib-choice" key={i}>
                {choice}
              </span>
            ))}
          </div>
        )}
        {m.carousel?.map((card, i) => (
          <div key={i}>
            <strong>{card.title}</strong>
            {card.subtitle}
            {safeLink(card.url) && (
              <a href={card.url} target="_blank" rel="noreferrer">
                {' '}
                View
              </a>
            )}
          </div>
        ))}
        {reply &&
          m.private_eligible &&
          m.comment_at &&
          Date.now() - Date.parse(m.comment_at) < 7 * 86400000 && (
            <button className="ib-private" type="button" onClick={() => reply(m)}>
              Reply privately
            </button>
          )}
      </div>
      <small className={'ib-time' + (failed ? ' ib-failed' : '')}>
        {!incoming && <>{m.sender || (m.run_id ? 'Automation' : m.campaign_id ? 'Campaign' : 'Team')} · </>}
        <time title={new Date(m.created_at).toLocaleString()}>
          {new Date(m.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
        </time>
        {m.direction === 'out' && (
          <>
            {' '}
            · {m.read_at ? 'read' : m.status}
            {m.status === 'delivered' ? (
              <CheckCheck size={13} />
            ) : m.status === 'sent' ? (
              <Check size={13} />
            ) : null}
          </>
        )}
      </small>
      {failed && m.error && <small className="ib-failed">{m.error}</small>}
    </article>
  )
}

type ThreadProps = { id: string; prefs: Preferences; reloadPrefs: () => void; refreshList: () => void }
export function InboxThread({ id, prefs, reloadPrefs, refreshList }: ThreadProps) {
  const { data, error, reload } = useData<Thread>('inbox/thread', { id })
  const { user, go } = useApp()
  const [older, prepend] = useState<Message[]>([])
  const tail = useRef<Message[]>([])
  useEffect(() => {
    if (!data) return
    const ids = new Set(data.messages.map((m) => m.id))
    const dropped = tail.current.filter((m) => !ids.has(m.id))
    // Preserve the edge between the live 60-message window and paged history.
    if (older.length && dropped.length) prepend((records) => records.concat(dropped))
    tail.current = data.messages
  }, [data?.messages])
  const [hasMore, more] = useState(true)
  const [loadingOlder, setLoading] = useState(false)
  const [details, show] = useState(false)
  const [comment, reply] = useState<Message>()
  const box = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const seen = useRef('')
  const write = user.role !== 'viewer'
  const last = data?.messages.at(-1)?.id
  const unread = data?.detail.unread || 0
  const refresh = () => {
    reload()
    refreshList()
  }
  async function change(p: Update) {
    try {
      const result = await api('inbox/update', { id, ...p })
      if (result.stale) seen.current = ''
      refresh()
      if (p.human === false)
        toast.success('New messages can trigger automations. Resume paused runs separately.')
      if (p.human === true) toast.success('Automations paused for this conversation')
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  useEffect(() => {
    if (box.current && follow.current) box.current.scrollTop = box.current.scrollHeight
    const read = () => {
      if (document.hidden || !last || !write || !unread || seen.current === last) return
      seen.current = last
      void change({ read: true, seen: last })
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [last, unread, write])
  if (!data)
    return (
      <section className="ib-conversation">
        {error ? (
          <div className="stack ib-block">
            <ErrorBox error={error} />
            <Button variant="outline" onClick={() => go('inbox')}>
              Back to conversations
            </Button>
          </div>
        ) : (
          <Loading />
        )}
      </section>
    )
  const v = data.detail
  const history = Array.from(new Map([...older, ...data.messages].map((m) => [m.id, m])).values())
  const resolved = v.status === 'resolved'
  async function earlier() {
    setLoading(true)
    try {
      const result = await api<Thread>('inbox/thread', { id, before: history[0].id })
      const before = box.current?.scrollHeight || 0
      prepend((old) => [...result.messages, ...old])
      more(result.more)
      requestAnimationFrame(() => {
        if (box.current) box.current.scrollTop += box.current.scrollHeight - before
      })
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setLoading(false)
    }
  }
  const profile = <Assignment v={v} prefs={prefs} write={write} change={change} />
  return (
    <>
      <section className="ib-conversation" aria-label={'Conversation with ' + v.name}>
        <div className="ib-thread-title">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Back to conversations"
            className="ib-back"
            onClick={() => go('inbox')}
          >
            <ArrowLeft size={18} />
          </Button>
          <div className="ib-title">
            <strong>{v.name}</strong>
            <span>
              <ChannelIcon channel={v.channel} size={14} />
              {channelTitle(v.channel)}
              {v.connection && v.connection !== channelTitle(v.channel) ? ' · ' + v.connection : ''}
            </span>
          </div>
          {write && (
            <>
              <Button
                size="icon"
                variant="ghost"
                title={unread ? 'Mark read' : 'Mark unread'}
                aria-label={unread ? 'Mark read' : 'Mark unread'}
                onClick={() => {
                  seen.current = last || ''
                  void change({ read: !unread })
                }}
              >
                {unread ? <MailOpen size={16} /> : <Mail size={16} />}
              </Button>
              <Button
                size="sm"
                variant={v.human ? 'secondary' : 'outline'}
                aria-label={v.human ? 'Allow automation' : 'Take over'}
                title={v.human ? 'Allow automation on new messages' : 'Pause automation and take over'}
                onClick={() => void change({ human: !v.human, ...(!v.human ? { assigneeId: user.id } : {}) })}
              >
                {v.human ? <Zap size={15} /> : <Hand size={15} />}
                <span>{v.human ? 'Allow automation' : 'Take over'}</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={resolved ? 'Reopen' : 'Resolve'}
                title={resolved ? 'Reopen' : 'Resolve'}
                onClick={() => void change({ status: resolved ? 'open' : 'resolved' })}
              >
                {resolved ? <RotateCcw size={15} /> : <CircleCheck size={15} />}
                <span>{resolved ? 'Reopen' : 'Resolve'}</span>
              </Button>
            </>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label="Conversation details"
            className="ib-details"
            onClick={() => show(true)}
          >
            <Info size={18} />
          </Button>
        </div>
        {error && <ErrorBox error={error} />}
        {v.human && (
          <div className="ib-paused">
            <Hand size={13} />
            Human takeover · Automations paused
          </div>
        )}
        <div
          className="ib-history"
          role="log"
          ref={box}
          onScroll={(e) => {
            const el = e.currentTarget
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90
          }}
        >
          {data.more && hasMore && (
            <Button
              variant="outline"
              size="sm"
              className="ib-earlier"
              disabled={loadingOlder}
              onClick={() => void earlier()}
            >
              {loadingOlder ? 'Loading…' : 'Load earlier messages'}
            </Button>
          )}
          {!history.length && <Empty title="No messages yet" />}
          {history.map((m, i) => (
            <div key={m.id}>
              {(!i || dateLabel(history[i - 1].created_at) !== dateLabel(m.created_at)) && (
                <div className="ib-day">{dateLabel(m.created_at)}</div>
              )}
              <Bubble
                m={m}
                reply={
                  write && !resolved && !v.suppressed && v.consent !== 'revoked' && v.channel === 'instagram'
                    ? reply
                    : undefined
                }
                write={write}
              />
            </div>
          ))}
        </div>
        {write ? (
          <Composer
            thread={data}
            prefs={prefs}
            reloadPrefs={reloadPrefs}
            reload={() => {
              follow.current = true
              refresh()
            }}
            comment={comment}
            clearComment={() => reply(undefined)}
          />
        ) : (
          <p className="ib-warning">Your role has read-only access.</p>
        )}
      </section>
      <aside className="ib-sidebar" aria-label="Contact and assignment">
        {profile}
      </aside>
      {details && (
        <Modal open title="Conversation details" onClose={() => show(false)}>
          {profile}
        </Modal>
      )}
    </>
  )
}
