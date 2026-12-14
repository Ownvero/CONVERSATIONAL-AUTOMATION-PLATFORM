'use client'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Users,
  Activity,
  Check,
  CircleAlert,
  Camera,
  Inbox,
  MessageCircle,
  Workflow,
  ChevronRight,
  LoaderCircle,
} from 'lucide-react'
import { Button, Badge, useApp, ChannelIcon } from './kit'
import type { instagramOverview } from '../server/overview'
import { blockedReply, matches, composeReply } from '../shared/instagram'
import './launch.css'

type Summary = NonNullable<Awaited<ReturnType<typeof instagramOverview>>>
function useHeartbeat() {
  const [health, setHealth] = useState<'checking' | 'ready' | 'late' | 'unknown'>('checking')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let busy = false
    async function check() {
      if (document.hidden || busy) return
      busy = true
      try {
        const res = await fetch('/api/v1/health', {
          cache: 'no-store',
          signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
        })
        if (!res.ok) throw Error()
        const data = await res.json()
        if (!signal.aborted)
          setHealth(data.worker === true ? 'ready' : data.worker === false ? 'late' : 'unknown')
      } catch {
        if (!signal.aborted) setHealth('unknown')
      } finally {
        busy = false
      }
    }
    void check()
    const timer = setInterval(check, 30000)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return health
}

export function Launch({ summary: s, days }: { summary: Summary; days: number }) {
  const { go, user } = useApp()
  const health = useHeartbeat()
  const open = () => go('channels', 'instagram')
  const enabled = !!s.enabled && s.approved && s.configured
  const connected = s.connected > 0
  const steps = [
    ['Configure Meta', s.configured, 'Set the HTTPS address and login credentials.'],
    ['Connect Instagram', connected, 'Choose a professional account on Meta.'],
    ['Turn on a rule', enabled, 'Choose a keyword, reply and link.'],
    ['Confirm a reply', !!s.first_reply, 'Check for a reply accepted by Meta.'],
  ] as const
  const done = steps.filter((x) => x[1]).length
  const cta = !s.configured
    ? 'View setup'
    : s.reconnect
      ? 'Review accounts'
      : !connected
        ? 'Connect Instagram'
        : !s.enabled
          ? 'Review automation'
          : 'View activity'
  const title = !s.configured
    ? 'Set up Instagram replies'
    : !connected
      ? s.reconnect
        ? 'Reconnect Instagram'
        : 'Connect your account'
      : !s.enabled
        ? s.drafts
          ? 'Review your saved rule'
          : 'Create your first reply'
        : 'Instagram replies'
  const hint = !s.configured
    ? 'Check your server settings and try a keyword without sending a message.'
    : !connected
      ? 'Log in securely with Meta to start matching comments.'
      : s.reconnect
        ? 'One or more accounts need to be reconnected.'
        : s.delayed
          ? 'Delivery is paused for at least one account. Queued replies will resume automatically.'
          : !s.enabled
            ? 'Test a keyword and preview the private reply before you switch it on.'
            : !s.approved
              ? 'Sending is disabled on this installation.'
              : s.keyword
                ? s.keyword
                  ? 'New matches for “' + s.keyword + '” trigger a reply.'
                  : 'Your automation is active.'
                : s.enabled + ' rules are enabled across your accounts.'
  return (
    <article className="card launch">
      <div className="launch-top">
        <div className="launch-lead">
          <ChannelIcon channel="instagram" size={40} />
          <div>
            <h2>{title}</h2>
            <p>{hint}</p>
          </div>
        </div>
        <Button onClick={open}>
          {cta} <ArrowRight size={15} />
        </Button>
      </div>
      <div className="launch-status">
        <Badge tone={s.approved ? (s.audience ? 'blue' : 'green') : 'gray'}>
          {!s.approved ? 'Sending off' : s.audience ? 'Test audience only' : 'Sending enabled'}
        </Badge>
        <Badge tone={health === 'ready' ? 'green' : health === 'checking' ? 'gray' : 'amber'}>
          {health === 'checking' ? <LoaderCircle size={12} /> : <i />}
          {
            {
              ready: 'Worker online',
              late: 'Worker overdue',
              unknown: 'Worker unknown',
              checking: 'Checking worker',
            }[health]
          }
        </Badge>
        {connected && <Badge tone="purple">{s.connected} connected</Badge>}
        {s.reconnect > 0 && <Badge tone="amber">{s.reconnect} need attention</Badge>}
      </div>
      {health === 'late' || health === 'unknown' ? (
        <div role="status" className="launch-alert">
          <CircleAlert size={16} />
          {health === 'late'
            ? 'The worker hasn’t checked in for 90 seconds. Check the worker service before testing.'
            : 'Unable to check the worker. Check your connection to the server.'}
        </div>
      ) : null}
      {done < 4 && (
        <ol aria-label={done + ' of 4 Instagram setup steps completed'} className="launch-steps">
          {steps.map(([name, complete, help], i) => (
            <li key={name} className={complete ? 'done' : ''}>
              <span>
                {complete ? (
                  <>
                    <Check size={15} />
                    <span className="sr-only">Completed</span>
                  </>
                ) : (
                  i + 1
                )}
              </span>
              <div>
                <strong>{name}</strong>
                <p>{help}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {connected || s.first_reply || s.pending || s.uncertain ? (
        <div className="launch-metrics">
          <div>
            <b>{s.accepted}</b> Accepted · {days}d
          </div>
          <div>
            <b>{s.blocked}</b> Blocked · {days}d
          </div>
          <div>
            <b>{s.pending}</b> In queue now
          </div>
          <div>
            <b>{s.uncertain}</b> Unconfirmed
          </div>
        </div>
      ) : null}
      <div className="launch-actions">
        {user.role === 'owner' && (
          <Button size="sm" variant="ghost" onClick={() => go('settings', 'team')}>
            <Users size={15} />
            Invite a teammate
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => go('settings', 'ops')}>
          <Activity size={15} />
          Delivery &amp; jobs
        </Button>
        <Button size="sm" variant="ghost" onClick={() => go('inbox')}>
          <Inbox size={15} />
          Open Inbox
        </Button>
      </div>
    </article>
  )
}
export function Pulse({ totals: t }: { totals: any }) {
  const { go, user } = useApp()
  const edit = ['owner', 'admin', 'editor'].includes(user.role)
  const ops = ['owner', 'admin'].includes(user.role)
  const actions = [
    { label: 'Unread', value: t.unread, icon: MessageCircle, page: 'inbox' },
    { label: 'Open chats', value: t.open, icon: Inbox, page: 'inbox' },
    { label: 'Live flows', value: t.live, icon: Workflow, page: 'automations' },
    { label: 'Channels connected', value: t.connected, icon: Camera, page: 'channels' },
  ]
  if (ops && t.issues)
    actions[3] = { label: 'Delivery issues', value: t.issues, icon: CircleAlert, page: 'settings' }
  return (
    <div className="card launch-pulse">
      {actions
        .filter((a) => edit || a.page !== 'automations')
        .map(({ label, value, icon: Icon, page }) => (
          <button
            key={label}
            onClick={() => go(page, page === 'settings' ? 'ops' : label === 'Unread' ? 'unread' : '')}
          >
            <Icon size={16} />
            <span>{label}</span>
            <strong>{value}</strong>
            <ChevronRight size={13} />
          </button>
        ))}
    </div>
  )
}

// This walkthrough is isolated from the API and never creates a contact or rule.
export function Walkthrough() {
  const [comment, setComment] = useState('Can I get the #guide?')
  const [blocked, setBlocked] = useState(false)
  const match = matches(comment, 'GUIDE')
  const response = blocked
    ? blockedReply
    : composeReply('Thanks for asking! Here’s your guide.', 'https://example.com/guide')
  return (
    <section className="card walkthrough" aria-label="Comment simulator">
      <div>
        <div className="row">
          <h2>Try a comment</h2>
          <Badge tone="purple">Preview only</Badge>
        </div>
        <p className="muted">
          See how the keyword <b>GUIDE</b> works. Nothing is saved or sent.
        </p>
        <label className="field">
          Sample Instagram comment
          <input value={comment} maxLength={200} onChange={(e) => setComment(e.target.value)} />
        </label>
        <div className="walk-samples">
          {['GUIDE', 'I’d love a #guide!', 'Guidebook'].map((text) => (
            <Button key={text} size="sm" variant="outline" onClick={() => setComment(text)}>
              {text}
            </Button>
          ))}
        </div>
        <label className="walk-check">
          <input type="checkbox" checked={blocked} onChange={(e) => setBlocked(e.target.checked)} />
          Simulate a blocked DM
        </label>
      </div>
      <div className="walk-example">
        <div className="walk-heading">
          <ChannelIcon channel="instagram" size={22} /> Post comment
        </div>
        <div className="walk-bubble">{comment.trim() || 'Type a comment to start'}</div>
        <div role="status" className="walk-result">
          {match ? (
            <>
              <div className="walk-heading">
                {blocked ? 'Public fallback' : 'Private reply'}
                <Check size={15} />
              </div>
              <div className="walk-bubble">{response}</div>
              {blocked && <small>Only rules with public replies enabled can post this fallback.</small>}
            </>
          ) : (
            <p>
              {comment.trim()
                ? 'No reply. GUIDE needs to be a whole word or hashtag.'
                : 'Waiting for a comment.'}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
