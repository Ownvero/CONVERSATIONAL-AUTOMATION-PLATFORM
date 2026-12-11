'use client'
import { useState } from 'react'
import { ArrowUpRight, RefreshCw, Send, Pause, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, ErrorBox, Loading, useApp, useData } from './kit'

type Rule = {
  keyword: string
  link: string
  message: string
  public_reply: string
  revision: string
  enabled_at: string | null
}
type Attempt = {
  id: string
  conversation_id: string | null
  created_at: string
  detail: string
  status: string
  kind: string
  comment_id: string
  provider_id: string
  retry_at: string
}
type Summary = {
  rule: Rule | null
  activity: Attempt[]
  more: boolean
  approved: boolean
  testUsername: string
  reconnect: boolean
}
const verbs: Record<string, string> = {
  private: 'Private reply',
  public: 'Public reply',
  fallback: 'DM unavailable · public reply',
  message: 'Direct message',
  lookup: 'Comment lookup',
  comment: 'Comment',
}
function time(value: string) {
  return new Date(value).toLocaleString()
}
function Form({
  rule,
  connectionId,
  ready,
  done,
}: {
  rule: Rule | null
  connectionId: string
  ready: boolean
  done: () => void
}) {
  const [message, setMessage] = useState(rule?.message || 'Thanks for asking! Here’s your guide.')
  const [link, setLink] = useState(rule?.link || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = !!rule?.enabled_at
  async function change(path: string, values: object, label: string) {
    setBusy(true)
    setError('')
    try {
      await api('instagram/' + path, { connectionId, ...values })
      toast.success(label)
      done()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="stack ig-rule"
      onSubmit={(e) => {
        e.preventDefault()
        const enable = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'on'
        const data = Object.fromEntries(new FormData(e.currentTarget))
        void change(
          'save',
          { ...data, enabled: enable },
          enable ? 'Automation is on for new comments.' : 'Draft saved.'
        )
      }}
    >
      <div className="ch-bottom">
        <h3>Comment to DM</h3>
        <Badge tone={live && ready ? 'green' : 'gray'}>{live && ready ? 'On' : 'Off'}</Badge>
      </div>
      {live && rule?.enabled_at && <small className="muted">Active since {time(rule.enabled_at)}</small>}
      <p>
        On any new post or reel comment containing this word, send one private reply. Capitalisation doesn’t
        matter.
      </p>
      <label className="field">
        Keyword
        <input
          name="keyword"
          required
          defaultValue={rule?.keyword || 'GUIDE'}
          maxLength={60}
          readOnly={live}
        />
      </label>
      <label className="field">
        Private reply
        <textarea
          name="message"
          required
          maxLength={800}
          rows={2}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          readOnly={live}
        />
      </label>
      <label className="field">
        Link to include
        <input
          name="link"
          type="url"
          placeholder="https://your-site.com/guide"
          required
          maxLength={800}
          value={link}
          onChange={(e) => setLink(e.target.value)}
          readOnly={live}
        />
      </label>
      <div className="ig-preview">
        <small>
          <Send size={13} /> First DM
        </small>
        <div>{message}</div>
        <span>{link || 'Your link appears here'}</span>
      </div>
      <label className="field">
        Public reply after DM · optional
        <input
          name="publicReply"
          placeholder="Check your message requests!"
          defaultValue={rule?.public_reply}
          maxLength={450}
          readOnly={live}
        />
      </label>
      <p>
        If Instagram blocks a DM, we’ll publicly ask the commenter to message you. Further DMs require a reply
        within the last 24 hours.
      </p>
      <ErrorBox error={error} />
      {live ? (
        <Button variant="outline" disabled={busy} onClick={() => change('pause', {}, 'Automation paused.')}>
          <Pause size={15} />
          Pause to edit
        </Button>
      ) : (
        <div className="ch-controls">
          <Button type="submit" value="off" variant="outline" disabled={busy}>
            Save draft
          </Button>
          <Button type="submit" value="on" disabled={busy || !ready}>
            Turn on automation
          </Button>
        </div>
      )}
    </form>
  )
}
export function InstagramRule({ connectionId, reconnect }: { connectionId: string; reconnect: () => void }) {
  const [offset, setOffset] = useState(0)
  const { go } = useApp()
  const { data, error, loading, reload } = useData<Summary>('instagram/summary', { connectionId, offset })
  if (!data) return loading ? <Loading /> : <ErrorBox error={error} />
  return (
    <div className="stack ig-detail">
      <ErrorBox error={error} />
      {data.reconnect && (
        <div className="ch-callout stack">
          <strong>Reconnect Instagram</strong>Access has expired, changed or been revoked. Connect the same
          account and turn the automation on again.<Button onClick={reconnect}>Reconnect with Meta</Button>
        </div>
      )}
      {data.testUsername && (
        <div className="ch-callout">
          Test audience · Only new matching comments from @{data.testUsername} can receive an automated reply.
          Manual sending is paused.
        </div>
      )}
      {!data.approved && (
        <div className="ch-callout">
          Sending is disabled by the installation owner. You can save a draft. No DMs or public replies will
          be sent.
        </div>
      )}
      <Form
        key={data.rule?.revision || 'new'}
        connectionId={connectionId}
        rule={data.rule}
        ready={data.approved && !data.reconnect}
        done={reload}
      />
      <div className="ch-bottom">
        <h3>Activity</h3>
        <Button size="sm" variant="ghost" onClick={reload}>
          <RefreshCw size={14} />
          Refresh
        </Button>
      </div>
      <p>Sent means Meta accepted the request. Delivery and reading are separate.</p>
      {!data.activity.length && (
        <div className="ch-sheet">
          <MessageCircle size={18} /> No attempts yet
        </div>
      )}
      {data.activity.map((a) => (
        <div className="ig-event" key={a.id}>
          <div className="ch-bottom">
            <strong>{verbs[a.kind] || a.kind}</strong>
            <Badge
              tone={
                a.status === 'sent'
                  ? 'green'
                  : ['failed', 'blocked', 'reconnect', 'uncertain'].includes(a.status)
                    ? 'red'
                    : 'amber'
              }
            >
              {a.status.replaceAll('_', ' ')}
            </Badge>
          </div>
          <small className="muted">
            {time(a.created_at)} {a.comment_id && ' · Comment ' + a.comment_id}
          </small>
          {a.detail && <div>{a.detail}</div>}
          {a.provider_id && <small className="muted">Meta ID {a.provider_id}</small>}
          {a.retry_at && <small>Retry scheduled for {time(a.retry_at)}</small>}
          {a.conversation_id && (
            <Button size="sm" variant="ghost" onClick={() => go('inbox', a.conversation_id!)}>
              Open chat <ArrowUpRight size={14} />
            </Button>
          )}
        </div>
      ))}
      {(offset > 0 || data.more) && (
        <div className="ch-bottom">
          <Button size="sm" variant="outline" disabled={!offset} onClick={() => setOffset(offset - 25)}>
            Newer
          </Button>
          <Button size="sm" variant="outline" disabled={!data.more} onClick={() => setOffset(offset + 25)}>
            Older
          </Button>
        </div>
      )}
    </div>
  )
}
