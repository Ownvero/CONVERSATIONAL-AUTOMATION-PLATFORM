'use client'
import { useState } from 'react'
import {
  matchRuleText,
  replyBytes,
  validRuleText,
  type InstagramTriggerType,
  type InstagramMatchMode,
} from '../shared/instagram'
import { ArrowUpRight, RefreshCw, Send, Pause, MessageCircle, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, ErrorBox, Loading, useApp, useData } from './kit'

const triggers: Record<InstagramTriggerType, string> = {
  comment: 'Comment to DM',
  dm_keyword: 'Direct message',
  story_reply: 'Story reply',
  story_mention: 'Story mention',
  ad_referral: 'Ad or referral link',
  live_comment: 'Live comment',
}
const modes: Record<InstagramMatchMode, string> = {
  word: 'Whole word or hashtag',
  contains: 'Contains a phrase',
  exact: 'Exact message',
  intent: 'Intent · all words in any order',
  any: 'Any message or comment',
}
type Rule = {
  id: string
  name: string
  is_primary: boolean
  trigger_type: InstagramTriggerType
  match_mode: InstagramMatchMode
  media_id: string
  priority: number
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
  source?: string
  media_id?: string
  rule_name?: string
  delivery_status?: string
  read_at?: string
}
type Summary = {
  rule: Rule | null
  rules: Rule[]
  studioCommentsAt?: string
  username: string
  liveEntitled: boolean
  grantedScopes: string[] | null
  subscribedFields: string[]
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
export function KeywordPreview({
  keyword,
  mode = 'word',
  commentTrigger = true,
}: {
  keyword?: string
  mode?: InstagramMatchMode
  commentTrigger?: boolean
}) {
  const [sample, setSample] = useState('GUIDE')
  const word = keyword ?? sample
  const [comment, setComment] = useState('Please send #' + word.trim() + '!')
  const valid = validRuleText(word, mode)
  const matched = valid && matchRuleText(comment, word, mode)
  return (
    <section
      className="ig-try"
      aria-label="Instagram keyword preview"
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault()
      }}
    >
      <div className="ch-bottom">
        <strong>{commentTrigger ? 'Try a comment' : 'Try a message'}</strong>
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
        {commentTrigger ? 'Example comment' : 'Example message'}
        <input value={comment} maxLength={2200} onChange={(e) => setComment(e.target.value)} />
      </label>
      <small>
        {valid
          ? modes[mode] + '. Case is ignored.'
          : 'Separate alternatives with commas. Use letters, numbers or underscores for whole words.'}{' '}
        This preview never sends a message.
      </small>
    </section>
  )
}
function MediaPicker({
  connectionId,
  value,
  onSelect,
  trigger,
  live,
}: {
  connectionId: string
  value: string
  onSelect: (id: string) => void
  trigger: InstagramTriggerType
  live: boolean
}) {
  const [picking, setPicking] = useState(false)
  const media = useData<
    { id: string; caption?: string; media_type?: string; media_product_type?: string; timestamp?: string }[]
  >(picking ? 'instagram/media' : '', { connectionId }, false)
  return (
    <>
      <label className="field">
        {trigger === 'comment' ? 'Post or reel' : trigger === 'story_reply' ? 'Story' : 'Live broadcast'} ID ·
        optional
        <input
          name="mediaId"
          value={value}
          readOnly={live}
          inputMode="numeric"
          pattern="[0-9]{1,40}"
          placeholder={trigger === 'comment' ? 'All posts and reels' : 'Any ID'}
          onChange={(e) => onSelect(e.target.value)}
        />
      </label>
      {trigger === 'comment' && !live && (
        <div className="stack">
          {!picking && (
            <Button size="sm" variant="outline" onClick={() => setPicking(true)}>
              Choose from recent posts and reels
            </Button>
          )}
          {media.loading && <Loading />}
          {media.error && (
            <>
              <ErrorBox error={media.error} />
              <Button variant="ghost" onClick={media.reload}>
                Retry loading posts
              </Button>
            </>
          )}
          {media.data && !media.data.length && (
            <p>No recent posts or reels. You can still enter an ID above.</p>
          )}
          {media.data && media.data.length > 0 && (
            <label className="field">
              Recent posts and reels
              <select
                name="recent"
                value={media.data.some((p) => p.id === value) ? value : ''}
                onChange={(e) => onSelect(e.target.value)}
              >
                <option value="">All posts and reels</option>
                {media.data.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.media_product_type || p.media_type} ·{' '}
                    {p.timestamp ? new Date(p.timestamp).toLocaleDateString() : p.id} ·{' '}
                    {p.caption?.slice(0, 56) || p.id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </>
  )
}
function Form({
  rule,
  summary,
  onEdit,
  stale,
  discard,
  connectionId,
  ready,
  done,
}: {
  rule: Rule | null
  summary: Summary
  onEdit: () => void
  stale: boolean
  discard: () => void
  connectionId: string
  ready: boolean
  done: (id?: string) => void
}) {
  const [keyword, setKeyword] = useState(rule?.keyword ?? 'GUIDE')
  const [mode, setMode] = useState<InstagramMatchMode>(rule?.match_mode || 'word')
  const [trigger, setTrigger] = useState<InstagramTriggerType>(rule?.trigger_type || 'comment')
  const [mediaId, setMediaId] = useState(rule?.media_id || '')
  const [deleting, setDeleting] = useState(false)
  const commentTrigger = ['comment', 'live_comment'].includes(trigger)
  const restricted = !!summary.testUsername && !commentTrigger
  const canActivate =
    ready &&
    !restricted &&
    (trigger !== 'live_comment' ||
      (summary.liveEntitled && summary.subscribedFields.includes('live_comments')))
  const [message, setMessage] = useState(rule?.message || 'Thanks for asking! Here’s your guide.')
  const [link, setLink] = useState(rule?.link || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = !!rule?.enabled_at
  const bytes = replyBytes(message, link)
  const disabled = busy || stale || !validRuleText(keyword, mode) || bytes > 1000 || !message.trim()
  async function change(path: string, values: object, label: string) {
    setBusy(true)
    setError('')
    try {
      const result = await api('instagram/' + path, {
        connectionId,
        ruleId: rule?.id,
        revision: rule?.revision ?? null,
        ...values,
      })
      toast.success(label)
      done(path === 'delete' ? undefined : result.id || rule?.id)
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
        if (enable && !canActivate) return
        const data = new FormData(e.currentTarget)
        void change(
          'save',
          {
            name: data.get('name') || triggers[trigger] + ' · ' + (keyword.slice(0, 40) || 'All'),
            keyword: mode === 'any' ? '' : keyword,
            triggerType: trigger,
            matchMode: mode,
            mediaId,
            priority: Number(data.get('priority')),
            message,
            link,
            publicReply: data.get('publicReply') || '',
            enabled: enable,
            createNew: !rule && summary.rules.length > 0,
          },
          enable ? 'Automation is on for new events.' : 'Draft saved.'
        )
      }}
    >
      <div className="ch-bottom">
        <h3>{triggers[trigger]}</h3>
        <Badge tone={live && ready ? 'green' : 'gray'}>{live && ready ? 'On' : 'Off'}</Badge>
      </div>
      {live && ready && rule?.enabled_at && (
        <small className="muted">Active since {time(rule.enabled_at)}</small>
      )}
      <label className="field">
        Start when
        <select
          name="trigger"
          value={trigger}
          disabled={live}
          onChange={(e) => {
            const value = e.target.value as InstagramTriggerType
            setTrigger(value)
            setMediaId('')
            if (value === 'story_mention') setMode('any')
            else if (mode === 'any') setMode('word')
          }}
        >
          {(Object.keys(triggers) as InstagramTriggerType[])
            .filter((t) => t !== 'live_comment' || summary.liveEntitled || trigger === t)
            .map((t) => (
              <option key={t} value={t}>
                {triggers[t]}
              </option>
            ))}
        </select>
      </label>
      {(commentTrigger || trigger === 'story_reply') && (
        <MediaPicker
          trigger={trigger}
          connectionId={connectionId}
          live={live}
          value={mediaId}
          onSelect={setMediaId}
        />
      )}
      <label className="field">
        Match
        <select
          name="mode"
          disabled={live}
          value={mode}
          onChange={(e) => setMode(e.target.value as InstagramMatchMode)}
        >
          {(Object.keys(modes) as InstagramMatchMode[]).map((m) => (
            <option key={m} value={m}>
              {modes[m]}
            </option>
          ))}
        </select>
      </label>
      {mode !== 'any' ? (
        <>
          <label className="field">
            {trigger === 'ad_referral' ? 'Message, referral code or ad ID' : 'Keyword or phrase'} · separate
            alternatives with commas
            <input
              name="keyword"
              required
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              maxLength={500}
              readOnly={live}
            />
          </label>
          <KeywordPreview keyword={keyword} mode={mode} commentTrigger={commentTrigger} />
        </>
      ) : (
        <p className="ch-callout">Every eligible event will match, including a mention without text.</p>
      )}
      {trigger === 'ad_referral' && (
        <>
          {mode !== 'any' && /^[a-zA-Z0-9_=-]+$/.test(keyword) && /^@[\w.]+$/.test(summary.username) && (
            <label className="field">
              Mobile referral link
              <input
                readOnly
                value={'https://ig.me/' + summary.username.slice(1) + '?ref=' + keyword}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          )}
          {!summary.subscribedFields.includes('messaging_referral') && (
            <p className="ch-callout">
              Register extended fields below to receive existing-thread link events.
            </p>
          )}
        </>
      )}
      {trigger === 'live_comment' && (
        <p className="ch-callout">
          Only a confirmed active broadcast can receive replies. Enable live_comments in Meta and register the
          account again.
        </p>
      )}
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
        Link to include · optional
        <input
          name="link"
          type="url"
          placeholder="https://your-site.com/guide"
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
        {link.trim() && <span>{link.trim()}</span>}
      </div>
      {bytes > 1000 && <ErrorBox error="Shorten the message or link to fit 1,000 bytes." />}
      {trigger === 'comment' && (
        <>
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
            Leave blank to keep replies private. With a public reply enabled, a blocked DM prompts a public
            invitation to message you instead.
          </p>
        </>
      )}
      <details className="ig-settings">
        <summary>Rule name and priority</summary>
        <div className="stack">
          <label className="field">
            Rule name
            <input
              name="name"
              maxLength={120}
              defaultValue={rule?.name}
              placeholder={triggers[trigger]}
              readOnly={live}
            />
          </label>
          <label className="field">
            Priority
            <input
              name="priority"
              type="number"
              min={1}
              max={1000}
              required
              defaultValue={rule?.priority || 100}
              readOnly={live}
            />
          </label>
          <small>
            Specific content wins, then the lowest priority number, then the oldest rule. Only the first match
            replies.
          </small>
        </div>
      </details>
      <small className="muted">
        {commentTrigger ? 'One private reply per comment. ' : ''}Follow-up DMs require a response within the
        last 24 hours.
      </small>
      {restricted && (
        <p className="ch-callout">
          Test mode allows only comments from the approved username. Save this rule as a draft.
        </p>
      )}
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
        <Button
          variant="outline"
          disabled={busy || stale}
          onClick={() => change('pause', {}, 'Automation paused.')}
        >
          <Pause size={15} />
          Pause to edit
        </Button>
      ) : (
        <div className="ch-controls">
          <Button type="submit" value="off" variant="outline" disabled={disabled}>
            Save draft
          </Button>
          <Button type="submit" value="on" disabled={disabled || !canActivate}>
            Turn on automation
          </Button>
          {rule && !deleting && (
            <Button variant="ghost" size="sm" disabled={busy || stale} onClick={() => setDeleting(true)}>
              <Trash2 size={14} /> Delete rule
            </Button>
          )}
          {deleting && (
            <div className="ch-callout stack">
              Delete this rule permanently? Activity history will remain.
              <div className="ch-controls">
                <Button size="sm" disabled={busy} variant="outline" onClick={() => setDeleting(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={busy || stale}
                  variant="destructive"
                  onClick={() => change('delete', {}, 'Rule deleted.')}
                >
                  Confirm delete
                </Button>
              </div>
            </div>
          )}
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
  const [selected, select] = useState<string>()
  const [draftVersion, resetDraft] = useState(0)
  const [changing, setChanging] = useState(false)
  const { data, error, loading, reload } = useData<Summary>('instagram/summary', { connectionId })
  if (!data)
    return loading ? (
      <Loading />
    ) : (
      <>
        <ErrorBox error={error} />
        <Button variant="outline" onClick={reload}>
          Try again
        </Button>
      </>
    )
  const current = selected === 'new' ? null : (data.rules.find((r) => r.id === selected) ?? data.rule)
  const rule = draft === undefined ? current : draft
  const dirty = draft !== undefined
  const active = data.rules.filter((r) => r.enabled_at).length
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
      <div className="ch-bottom">
        <strong>
          Rules · {active} active of {data.rules.length}
        </strong>
        {current && (
          <Button
            variant="outline"
            size="sm"
            disabled={dirty || data.rules.length >= 50}
            onClick={() => select('new')}
          >
            <Plus size={15} /> New rule
          </Button>
        )}
      </div>
      {data.rules.length > 0 && (
        <label className="field">
          Manage rule
          <select value={rule?.id || 'new'} disabled={dirty} onChange={(e) => select(e.target.value)}>
            {!rule && <option value="new">New rule</option>}
            {data.rules.map((r) => (
              <option key={r.id} value={r.id}>
                {r.enabled_at ? 'On' : 'Draft'} · {r.name} {r.media_id ? ' · ' + r.media_id : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {dirty && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setDraft(undefined)
            resetDraft((v) => v + 1)
            if (!rule) select(undefined)
          }}
        >
          Discard unsaved edits
        </Button>
      )}
      <Form
        key={(rule?.revision || 'new') + '-' + draftVersion}
        summary={data}
        connectionId={connectionId}
        rule={rule}
        onEdit={() => setDraft(rule)}
        stale={
          rule
            ? rule.revision !== data.rules.find((r) => r.id === rule.id)?.revision
            : selected !== 'new' && !!data.rule
        }
        discard={() => {
          setDraft(undefined)
          resetDraft((v) => v + 1)
        }}
        ready={ready}
        done={(id) => {
          select(id)
          setDraft(undefined)
          reload()
        }}
      />
      <details className="ig-settings">
        <summary>Studio routing and Meta permissions</summary>
        <div className="stack">
          <p>
            When enabled, new post and reel comments that match no account rule can start published Studio
            workflows. Review their triggers first.
          </p>
          <Button
            variant="outline"
            disabled={changing || (!data.studioCommentsAt && (!ready || !!data.testUsername))}
            onClick={async () => {
              setChanging(true)
              try {
                await api('instagram/studio-comments', { connectionId, enabled: !data.studioCommentsAt })
                reload()
              } catch (e: any) {
                toast.error(e.message)
              } finally {
                setChanging(false)
              }
            }}
          >
            {data.studioCommentsAt ? 'Stop routing comments to Studio' : 'Route unmatched comments to Studio'}
          </Button>
          <small>Account subscriptions · {data.subscribedFields.join(', ')}</small>
          <small style={{ overflowWrap: 'anywhere' }}>Installation check reference · {connectionId}</small>
          <small>
            Last reported grants ·{' '}
            {data.grantedScopes?.join(', ') ||
              (data.grantedScopes ? 'None' : 'Unavailable. Confirm in Meta.')}
          </small>
        </div>
      </details>
      <Activity connectionId={connectionId} firstPage={data} refresh={reload} />
    </div>
  )
}

function VerifyAttempt({
  connectionId,
  activityId,
  done,
}: {
  connectionId: string
  activityId: string
  done: () => void
}) {
  const [providerId, setProviderId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <details className="ig-settings">
      <summary>Verify an uncertain text message</summary>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            await api('instagram/reconcile', { connectionId, activityId, providerId })
            toast.success('Meta confirmed this message.')
            done()
          } catch (err: any) {
            setError(err.message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <small>
          We check the sender, recipient, text and time with Meta. This sends no message and triggers no
          public reply.
        </small>
        <label className="field">
          Instagram message ID
          <input
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            required
            maxLength={1002}
          />
        </label>
        <Button type="submit" size="sm" disabled={busy} variant="outline">
          Verify with Meta
        </Button>
        <ErrorBox error={error} />
      </form>
    </details>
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
          {(a.rule_name || a.source || a.media_id) && (
            <small>
              {[a.rule_name, a.media_id ? 'Media ' + a.media_id : a.source].filter(Boolean).join(' · ')}
            </small>
          )}
          {a.status === 'sent' &&
            ['message', 'private'].includes(a.kind) &&
            a.delivery_status === 'delivered' && (
              <small>
                {a.read_at ? 'Seen receipt received ' + time(a.read_at) : 'Delivery receipt received'}
              </small>
            )}
          {a.detail && <div>{a.detail}</div>}
          {a.status === 'uncertain' &&
            a.delivery_status === 'uncertain' &&
            ['private', 'message'].includes(a.kind) && (
              <VerifyAttempt
                connectionId={connectionId}
                activityId={a.id}
                done={offset ? page.reload : refresh}
              />
            )}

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
