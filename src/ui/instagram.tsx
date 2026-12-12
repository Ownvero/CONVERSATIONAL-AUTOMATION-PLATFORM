'use client'
import { useState } from 'react'
import { matches, replyBytes, validKeyword } from '../shared/instagram'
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
  registered: boolean
  retryAt: string | null
  invalidAudience: boolean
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
export function KeywordPreview({ keyword }: { keyword?: string }) {
  const [sample, setSample] = useState('GUIDE')
  const word = keyword ?? sample
  const [comment, setComment] = useState('Please send #' + word.trim() + '!')
  const valid = validKeyword(word)
  const matched = matches(comment, word)
  return (
    <section
      className="ig-try"
      aria-label="Instagram keyword preview"
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault()
      }}
    >
      <div className="ch-bottom">
        <strong>Try a comment</strong>
        <span role="status">
          <Badge tone={matched ? 'green' : 'gray'}>
            {!valid
              ? 'Invalid keyword'
              : !comment.trim()
                ? 'Waiting for text'
                : matched
                  ? 'Matches'
                  : 'No match'}
          </Badge>
        </span>
      </div>
      {keyword === undefined && (
        <label className="field">
          Example keyword
          <input value={sample} maxLength={60} onChange={(e) => setSample(e.target.value)} />
        </label>
      )}
      <label className="field">
        Example comment
        <input value={comment} maxLength={2200} onChange={(e) => setComment(e.target.value)} />
      </label>
      <small>
        {valid
          ? 'Matches a whole word or hashtag, regardless of case.'
          : 'Use one word with letters, numbers or underscores.'}{' '}
        This preview never sends a message.
      </small>
    </section>
  )
}
function Form({
  rule,
  onEdit,
  stale,
  discard,
  connectionId,
  ready,
  done,
}: {
  rule: Rule | null
  onEdit: () => void
  stale: boolean
  discard: () => void
  connectionId: string
  ready: boolean
  done: () => void
}) {
  const [keyword, setKeyword] = useState(rule?.keyword || 'GUIDE')
  const [message, setMessage] = useState(rule?.message || 'Thanks for asking! Here’s your guide.')
  const [link, setLink] = useState(rule?.link || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = !!rule?.enabled_at
  const bytes = replyBytes(message, link)
  const disabled = busy || stale || !validKeyword(keyword) || bytes > 1000 || !message.trim()
  async function change(path: string, values: object, label: string) {
    setBusy(true)
    setError('')
    try {
      await api('instagram/' + path, { connectionId, revision: rule?.revision ?? null, ...values })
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
      onChange={(e) => {
        if (e.target.getAttribute('name')) onEdit()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (disabled || live) return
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
      {live && ready && rule?.enabled_at && (
        <small className="muted">Active since {time(rule.enabled_at)}</small>
      )}
      <p>
        On any new post or reel comment containing this word, send one private reply. Capitalisation doesn’t
        matter.
      </p>
      <label className="field">
        Keyword
        <input
          name="keyword"
          required
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          maxLength={60}
          readOnly={live}
        />
      </label>
      <KeywordPreview keyword={keyword} />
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
          <Send size={13} /> First DM · {bytes.toLocaleString()} / 1,000 bytes
        </small>
        <div>{message.trim()}</div>
        <span>{link.trim() || 'Your link appears here'}</span>
      </div>
      {bytes > 1000 && <ErrorBox error="Shorten the message or link to fit 1,000 bytes." />}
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
      {stale && (
        <div className="ch-callout stack">
          Another administrator changed this automation. Your unsaved edits are shown here. Copy anything you
          want to keep before loading the latest version.
          <Button variant="outline" onClick={discard}>
            Discard edits and load latest
          </Button>
        </div>
      )}
      {live ? (
        <Button variant="outline" disabled={busy} onClick={() => change('pause', {}, 'Automation paused.')}>
          <Pause size={15} />
          Pause to edit
        </Button>
      ) : (
        <div className="ch-controls">
          <Button type="submit" value="off" variant="outline" disabled={disabled}>
            Save draft
          </Button>
          <Button type="submit" value="on" disabled={disabled || !ready}>
            Turn on automation
          </Button>
        </div>
      )}
    </form>
  )
}
export function InstagramRule({
  connectionId,
  reconnect,
  lastHook,
}: {
  connectionId: string
  reconnect: () => void
  lastHook?: string
}) {
  const [draft, setDraft] = useState<Rule | null>()
  const { data, error, loading, reload } = useData<Summary>('instagram/summary', { connectionId })
  if (!data) return loading ? <Loading /> : <ErrorBox error={error} />
  const rule = draft === undefined ? data.rule : draft
  const ready = data.registered && !data.reconnect && data.approved
  return (
    <div className="stack ig-detail">
      <ErrorBox error={error} />
      {data.reconnect || !data.registered ? (
        <div className="ch-callout stack">
          <strong>Reconnect Instagram</strong>
          {data.reconnect
            ? 'Access has expired, changed or been revoked.'
            : 'The subscription for comments and messages is missing.'}{' '}
          Connect the same account and turn the automation on again.
          <Button onClick={reconnect}>Reconnect with Meta</Button>
        </div>
      ) : (
        <div className="ig-connected">
          <strong>Comments and messages registered</strong>
          <small>
            {lastHook
              ? 'Last webhook event received ' + time(lastHook)
              : 'Waiting for the first webhook event. Check the app subscription in Meta if nothing arrives.'}
          </small>
        </div>
      )}
      {data.retryAt && Date.parse(data.retryAt) > Date.now() && (
        <div className="ch-callout">Requests are queued until {time(data.retryAt)}. No need to resend.</div>
      )}
      {data.testUsername && (
        <div className="ch-callout">
          Test audience · Only new matching comments from @{data.testUsername} can receive an automated reply.
          Manual sending is paused.
        </div>
      )}
      {data.invalidAudience ? (
        <div className="ch-callout">
          Sending is blocked. Ask the installation owner to correct INSTAGRAM_TEST_USERNAME.
        </div>
      ) : (
        !data.approved && (
          <div className="ch-callout">
            Sending is disabled by the installation owner. You can save a draft. No DMs or public replies will
            be sent.
          </div>
        )
      )}
      <Form
        key={rule?.revision || 'new'}
        connectionId={connectionId}
        rule={rule}
        onEdit={() => setDraft(rule)}
        stale={rule?.revision !== data.rule?.revision}
        discard={() => setDraft(undefined)}
        ready={ready}
        done={() => {
          setDraft(undefined)
          reload()
        }}
      />
      <Activity connectionId={connectionId} firstPage={data} refresh={reload} />
    </div>
  )
}

// Paging through history must never reset the unsaved automation above it.
function Activity({
  connectionId,
  firstPage,
  refresh,
}: {
  connectionId: string
  firstPage: Summary
  refresh: () => void
}) {
  const [offset, setOffset] = useState(0)
  const { go } = useApp()
  const page = useData<Summary>(offset ? 'instagram/summary' : '', { connectionId, offset }, false)
  const data = offset ? page.data : firstPage
  if (!data)
    return page.loading ? (
      <Loading />
    ) : (
      <>
        <ErrorBox error={page.error} />
        <Button onClick={() => setOffset(0)}>Back to latest</Button>
      </>
    )
  return (
    <>
      <div className="ch-bottom">
        <h3>Activity</h3>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setOffset(0)
            refresh()
          }}
        >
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
          {a.retry_at && (
            <small>
              {Date.parse(a.retry_at) > Date.now() ? 'Retry scheduled for ' : 'Retry was scheduled for '}
              {time(a.retry_at)}
            </small>
          )}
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
    </>
  )
}
