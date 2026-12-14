'use client'
import { useState } from 'react'
import { ArrowLeft, CalendarClock, FlaskConical, Plus, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  api,
  Badge,
  Button,
  ChannelIcon,
  channelNames,
  Empty,
  ErrorBox,
  Loading,
  Modal,
  Page,
  useApp,
  useData,
} from './kit'
import { Narrow, Pager, Tabs, useAccess, useDebounce, useTask, when } from './crm-common'
import { Forms } from './crm-forms'
import { campaign, type Campaign } from '../shared/crm'
import './crm.css'

const eligibleChannels = ['sms', 'email', 'whatsapp', 'telegram']
function tone(status: string) {
  if (['delivered', 'read', 'completed', 'sent'].includes(status)) return 'green'
  if (['failed', 'blocked', 'uncertain'].includes(status)) return 'red'
  if (status === 'pending_approval') return 'amber'
  if (['queued', 'scheduled', 'running', 'waiting'].includes(status)) return 'blue'
  if (status === 'demo') return 'purple'
  return 'gray'
}
function localDate(value: string) {
  const d = new Date(value)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function Preview({
  draft,
  save,
  busy,
  back,
}: {
  draft: Campaign
  save: (mode: string, identityId?: string, expectedEligible?: number) => void
  busy: boolean
  back: () => void
}) {
  const { workspace } = useApp()
  const [search, setSearch] = useState('')
  const q = useDebounce(search)
  const [choice, choose] = useState('')
  const [confirmation, setConfirm] = useState('')
  const { data, error } = useData('campaigns/preview', { ...draft, search: q })
  const person = data?.sample.find((x: any) => x.id === choice) || data?.sample[0]
  const future = draft.scheduledAt && new Date(draft.scheduledAt) > new Date()
  const disabled = busy || q !== search || !data
  const action = draft.requireApproval ? 'Request approval' : future ? 'Schedule campaign' : 'Launch campaign'
  return (
    <div className="stack">
      <div>
        <Button variant="ghost" size="sm" disabled={busy} onClick={back}>
          <ArrowLeft size={14} />
          Edit campaign
        </Button>
      </div>
      {error ? (
        <ErrorBox error={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <div className="crm-data crm-box crm-numbers">
            <div>
              <span>Matched contacts</span>
              <strong>{data.matched.toLocaleString()}</strong>
            </div>
            <div>
              <span>Eligible</span>
              <strong>{data.eligible.toLocaleString()}</strong>
            </div>
            <div>
              <span>Excluded</span>
              <strong>{(data.matched - data.eligible).toLocaleString()}</strong>
            </div>
            <div>
              <span>Steps</span>
              <strong>{draft.steps.length}</strong>
            </div>
          </div>
          <p className="crm-note">
            Each person needs a connected identity with recorded permission and no suppression or human
            takeover. Recipients are fixed at launch. Each send checks permission again.
          </p>
          {!!data.eligible && (
            <>
              <div className="crm-grid">
                <label className="field">
                  Find a test recipient
                  <input
                    placeholder="Name or address"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      choose('')
                      setConfirm('')
                    }}
                  />
                </label>
                <label className="field">
                  Preview as
                  <select
                    value={person?.id || ''}
                    disabled={!person}
                    onChange={(e) => {
                      choose(e.target.value)
                      setConfirm('')
                    }}
                  >
                    {data.sample.map((x: any) => (
                      <option key={x.id} value={x.id}>
                        {x.name} · {x.address}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {!person && <p>No eligible contact matches that search.</p>}
              {person?.steps.map((step: any, i: number) => (
                <div className="stack" key={i}>
                  <strong>
                    Step {i + 1}
                    {i ? ' · Wait ' + draft.steps[i].delay + ' min' : ''}
                  </strong>
                  {[step.a, step.b].map(
                    (x, j) =>
                      x && (
                        <div key={j} className="crm-preview">
                          {step.b && (
                            <strong>
                              Variant {j ? 'B' : 'A'}
                              <br />
                            </strong>
                          )}
                          {x.subject && (
                            <strong>
                              {x.subject}
                              <br />
                            </strong>
                          )}
                          {x.body}
                          {x.error && <ErrorBox error={x.error} />}
                        </div>
                      )
                  )}
                </div>
              ))}
              <div className="crm-note">
                {workspace.demo
                  ? 'Demo mode keeps all messages in this workspace.'
                  : 'This is a live account. Test sends reach a real recipient.'}{' '}
                {draft.requireApproval && 'Admin approval required for this campaign. '}
                {future
                  ? 'Requested start ' + when(draft.scheduledAt!)
                  : draft.requireApproval
                    ? 'Starts after approval'
                    : 'Starts immediately'}{' '}
                · Up to {draft.rate} per minute.
              </div>
              {confirmation === 'test' ? (
                <div className="crm-box stack">
                  <strong>Start the complete sequence now for {person?.address}?</strong>
                  <span className="crm-muted">
                    Only this recipient will be included. Their assigned variant is selected automatically.
                    {draft.requireApproval && ' A test send does not wait for campaign approval.'}
                  </span>
                  <div className="crm-actions">
                    <Button variant="ghost" onClick={() => setConfirm('')}>
                      Cancel
                    </Button>
                    <Button disabled={disabled || !person} onClick={() => save('test', person.id)}>
                      Confirm test send
                    </Button>
                  </div>
                </div>
              ) : confirmation === 'launch' ? (
                <div className="crm-box stack">
                  <strong>
                    {draft.requireApproval ? 'Request approval for' : future ? 'Schedule' : 'Launch'} “
                    {draft.name}” for {data.eligible} contacts?
                  </strong>
                  <div className="crm-actions">
                    <Button variant="ghost" onClick={() => setConfirm('')}>
                      Cancel
                    </Button>
                    <Button disabled={disabled} onClick={() => save('launch', undefined, data.eligible)}>
                      Confirm {draft.requireApproval ? 'approval request' : future ? 'schedule' : 'launch'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="crm-footer">
                  <Button disabled={disabled || !person} variant="outline" onClick={() => setConfirm('test')}>
                    <FlaskConical size={15} />
                    Test with one contact
                  </Button>
                  <Button disabled={disabled} onClick={() => setConfirm('launch')}>
                    {future ? <CalendarClock size={15} /> : <Send size={15} />}
                    {action}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
function Composer({
  source,
  options,
  close,
  saved,
}: {
  source?: any
  options: any
  close: () => void
  saved: () => void
}) {
  const accounts = options.accounts.filter((x: any) => eligibleChannels.includes(x.channel))
  const [v, set] = useState<Campaign>({
    name: source?.name || '',
    connectionId: source?.connection_id || accounts[0]?.id || '',
    steps: source?.steps || [{ body: '', subject: '', delay: 0 }],
    filters: source?.filters || {},
    excludeFilters:
      source?.exclude_filters && Object.keys(source.exclude_filters).length
        ? source.exclude_filters
        : undefined,
    quietHours: source?.quiet_hours?.enabled
      ? source.quiet_hours
      : { enabled: false, timezone: 'UTC', start: '22:00', end: '08:00' },
    recurrence: source?.recurrence?.frequency ? source.recurrence : { frequency: 'none', timezone: 'UTC' },
    requireApproval: false,
    rate: source?.rate || 30,
  })
  const [excludeSeg, setExcludeSeg] = useState(
    source?.exclude_filters && Object.keys(source.exclude_filters).length ? 'snapshot' : ''
  )
  const [time, setTime] = useState(
    source?.scheduled_at && new Date(source.scheduled_at) > new Date() ? localDate(source.scheduled_at) : ''
  )
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Campaign>()
  const [segment, select] = useState(Object.keys(v.filters).length ? 'snapshot' : '')
  const { busy, run } = useTask()
  const { go } = useApp()
  const [requestId, renew] = useState(() => crypto.randomUUID())
  const channel = accounts.find((x: any) => x.id === v.connectionId)?.channel
  const wa = channel === 'whatsapp'
  const templates = useData(wa ? 'channels/templates' : '', { connectionId: v.connectionId })
  const approved = templates.data?.filter((x: any) => x.usable && x.status === 'APPROVED') || []
  function change(i: number, d: Partial<Campaign['steps'][number]>) {
    set({ ...v, steps: v.steps.map((s, j) => (i === j ? { ...s, ...d } : s)) })
  }
  function validated() {
    const parsed = campaign.safeParse({ ...v, scheduledAt: time ? new Date(time).toISOString() : undefined })
    if (!parsed.success) {
      const first = parsed.error.issues[0]
      setError(first.path.join(' · ') + ' · ' + first.message)
      return
    }
    if (time && new Date(time) <= new Date()) {
      setError('Select a future start time or clear the schedule.')
      return
    }
    setError('')
    return parsed.data
  }
  function save(mode: string, identityId?: string, expectedEligible?: number) {
    const d = preview || validated()
    if (!d) return
    run(async () => {
      const savedCampaign = await api('campaigns/create', {
        ...d,
        mode,
        requestId,
        identityId,
        expectedEligible,
        draftId: source?.status === 'draft' ? source.id : undefined,
      })
      toast.success(
        mode === 'draft'
          ? 'Draft saved'
          : mode === 'test'
            ? 'Test scheduled for one recipient'
            : savedCampaign.status === 'pending_approval'
              ? 'Campaign awaiting admin approval'
              : 'Campaign scheduled'
      )
      if (mode === 'test') {
        renew(crypto.randomUUID())
        return
      }
      saved()
      close()
    })
  }
  return (
    <Modal
      open
      wide
      title={
        preview
          ? 'Review audience and messages'
          : source?.status === 'draft'
            ? 'Edit campaign'
            : 'New campaign'
      }
      onClose={close}
    >
      {!accounts.length ? (
        <Empty
          title="Connect a supported account"
          description="Broadcasts are available through email, SMS, WhatsApp and Telegram."
          action={<Button onClick={() => go('channels')}>View channels</Button>}
        />
      ) : preview ? (
        <Preview key={requestId} draft={preview} save={save} back={() => setPreview(undefined)} busy={busy} />
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            setPreview(validated())
          }}
        >
          <div className="crm-grid">
            <label className="field">
              Campaign name
              <input
                value={v.name}
                required
                maxLength={120}
                onChange={(e) => set({ ...v, name: e.target.value })}
                placeholder="Workshop invitation"
              />
            </label>
            <label className="field">
              Send from
              <select
                required
                value={v.connectionId}
                onChange={(e) =>
                  set({
                    ...v,
                    connectionId: e.target.value,
                    steps: v.steps.map((s) => ({ ...s, template: undefined })),
                  })
                }
              >
                {!channel && <option value="">Choose an account</option>}
                {accounts.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {channelNames[a.channel]} · {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Audience
              <select
                value={segment}
                onChange={(e) => {
                  const id = e.target.value
                  select(id)
                  set({
                    ...v,
                    filters:
                      id === 'snapshot'
                        ? source.filters
                        : options.segments.find((s: any) => s.id === id)?.filters || {},
                  })
                }}
              >
                <option value="">All eligible contacts</option>
                {source && Object.keys(source.filters).length > 0 && (
                  <option value="snapshot">Saved campaign audience</option>
                )}
                {options.segments.map((s: any) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Messages per minute
              <input
                required
                min={1}
                max={600}
                type="number"
                value={v.rate}
                onChange={(e) => set({ ...v, rate: Number(e.target.value) })}
              />
            </label>
          </div>
          {wa ? (
            <div className="crm-note">
              {templates.error ||
                (!templates.loading && !approved.length
                  ? 'Sync approved static text templates in Channels.'
                  : 'Only approved, static WhatsApp templates can be broadcast.')}
            </div>
          ) : (
            <div className="crm-note">
              Personalize with <code>{'{{first_name}}'}</code>, <code>{'{{name}}'}</code> or a custom key such
              as <code>{'{{city}}'}</code>. Missing fields render blank. Add alternative copy to split
              recipients evenly by chance across A and B.
            </div>
          )}
          {v.steps.map((s, i) => (
            <div className="crm-step stack" key={i}>
              <div className="crm-heading">
                <h3>Message {i + 1}</h3>
                {i !== 0 && (
                  <Button
                    size="icon"
                    aria-label={'Remove message ' + (i + 1)}
                    variant="ghost"
                    onClick={() => set({ ...v, steps: v.steps.filter((_, j) => i !== j) })}
                  >
                    <Trash2 size={15} />
                  </Button>
                )}
              </div>
              {i !== 0 && (
                <label className="field">
                  Wait after previous send, in minutes
                  <input
                    type="number"
                    required
                    min={1}
                    max={525600}
                    value={s.delay}
                    onChange={(e) => change(i, { delay: Number(e.target.value) })}
                  />
                </label>
              )}
              {channel === 'email' && (
                <label className="field">
                  Subject
                  <input
                    required
                    value={s.subject || ''}
                    maxLength={120}
                    onChange={(e) => change(i, { subject: e.target.value })}
                  />
                </label>
              )}
              {wa ? (
                <>
                  <label className="field">
                    Approved template
                    <select
                      required
                      value={
                        approved.find(
                          (t: any) => t.name === s.template?.name && t.language === s.template?.language
                        )?.id || ''
                      }
                      onChange={(e) => {
                        const t = approved.find((a: any) => a.id === e.target.value)
                        change(i, {
                          template: t ? { name: t.name, language: t.language } : undefined,
                          body: t?.body || '',
                          b: undefined,
                        })
                      }}
                    >
                      <option value="">Choose a template</option>
                      {approved.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.name} · {t.language}
                        </option>
                      ))}
                    </select>
                  </label>
                  {s.template && <div className="crm-preview">{s.body}</div>}
                </>
              ) : (
                <>
                  <label className="field">
                    {s.b != null ? 'Variant A' : 'Message'}
                    <textarea
                      rows={4}
                      required
                      value={s.body}
                      onChange={(e) => change(i, { body: e.target.value })}
                    />
                  </label>
                  {s.b != null && (
                    <label className="field">
                      Variant B
                      <textarea
                        required
                        rows={3}
                        value={s.b}
                        onChange={(e) => change(i, { b: e.target.value })}
                      />
                    </label>
                  )}
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => change(i, { b: s.b != null ? undefined : '' })}
                    >
                      <FlaskConical size={15} />
                      {s.b != null ? 'Remove variant B' : 'Add variant B'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          ))}
          {v.steps.length < 12 && (
            <div>
              <Button
                variant="outline"
                onClick={() => set({ ...v, steps: [...v.steps, { delay: 1440, body: '' }] })}
              >
                <Plus size={16} />
                Add follow-up
              </Button>
            </div>
          )}
          <div className="crm-grid">
            <label className="field">
              Exclude segment (optional)
              <select
                value={excludeSeg}
                onChange={(e) => {
                  const sid = e.target.value
                  setExcludeSeg(sid)
                  set({
                    ...v,
                    excludeFilters:
                      sid === 'snapshot'
                        ? source?.exclude_filters
                        : options.segments.find((s: any) => s.id === sid)?.filters || undefined,
                  })
                }}
              >
                <option value="">No exclusion</option>
                {source?.exclude_filters && Object.keys(source.exclude_filters).length > 0 && (
                  <option value="snapshot">Saved exclusion</option>
                )}
                {options.segments.map((s: any) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Recurring schedule
              <select
                value={v.recurrence?.frequency || 'none'}
                onChange={(e) =>
                  set({
                    ...v,
                    recurrence: {
                      frequency: e.target.value as 'none' | 'daily' | 'weekly' | 'monthly',
                      timezone: v.recurrence?.timezone || 'UTC',
                    },
                  })
                }
              >
                <option value="none">One-time</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={!!v.quietHours?.enabled}
              onChange={(e) =>
                set({
                  ...v,
                  quietHours: {
                    enabled: e.target.checked,
                    timezone: v.quietHours?.timezone || 'UTC',
                    start: v.quietHours?.start || '22:00',
                    end: v.quietHours?.end || '08:00',
                  },
                })
              }
            />
            Enforce quiet hours (defer sends outside daytime window)
          </label>
          {v.quietHours?.enabled && (
            <div className="crm-grid">
              <label className="field">
                Quiet start
                <input
                  type="time"
                  value={v.quietHours.start}
                  onChange={(e) => set({ ...v, quietHours: { ...v.quietHours!, start: e.target.value } })}
                />
              </label>
              <label className="field">
                Quiet end
                <input
                  type="time"
                  value={v.quietHours.end}
                  onChange={(e) => set({ ...v, quietHours: { ...v.quietHours!, end: e.target.value } })}
                />
              </label>
              <label className="field">
                Timezone
                <input
                  value={v.quietHours.timezone}
                  onChange={(e) => set({ ...v, quietHours: { ...v.quietHours!, timezone: e.target.value } })}
                />
              </label>
            </div>
          )}
          <label className="row">
            <input
              type="checkbox"
              checked={!!v.requireApproval}
              onChange={(e) => set({ ...v, requireApproval: e.target.checked })}
            />
            Require admin approval before sending
          </label>
          <label className="field">
            Schedule start in local time, or leave blank to send immediately
            <input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          {error && <ErrorBox error={error} />}
          <div className="crm-footer">
            <Button disabled={busy} variant="outline" onClick={() => save('draft')}>
              Save draft
            </Button>
            <Button type="submit" disabled={busy}>
              Preview campaign
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}

function Report({
  item,
  close,
  reload,
  copy,
}: {
  item: any
  close: () => void
  reload: () => void
  copy: () => void
}) {
  const { edit, admin } = useAccess()
  const [offset, page] = useState(0)
  const [confirm, stop] = useState(false)
  const { busy, run } = useTask()
  const { data, error } = useData('campaigns/report', { id: item.id, offset })
  const active = ['pending_approval', 'running', 'scheduled'].includes(item.status)
  return (
    <Modal
      title={item.name}
      open
      wide
      onClose={close}
      description={item.account + ' · ' + item.rate + ' per minute · ' + when(item.scheduled_at)}
    >
      <div className="stack">
        <div className="crm-heading">
          <div className="crm-inline">
            <Badge tone={tone(item.status)}>{item.status}</Badge>
            {item.test && <Badge tone="purple">Test</Badge>}
            {item.recurrence?.frequency && item.recurrence.frequency !== 'none' && (
              <Badge tone="blue">{item.recurrence.frequency}</Badge>
            )}
          </div>
          {edit && (
            <div className="crm-actions">
              {item.status === 'pending_approval' && admin && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api('campaigns/approve', { id: item.id })
                      reload()
                      close()
                      toast.success('Campaign approved and scheduled')
                    })
                  }
                >
                  Approve & schedule
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={copy}>
                {item.status === 'draft' ? 'Edit draft' : 'Duplicate'}
              </Button>
              {active && (
                <Button variant="outline" size="sm" onClick={() => stop(true)}>
                  Cancel campaign
                </Button>
              )}
            </div>
          )}
        </div>
        {confirm && (
          <div className="crm-box stack">
            <p>Stop future sends? Messages already in flight may still arrive.</p>
            <div className="crm-actions">
              <Button variant="ghost" onClick={() => stop(false)}>
                Keep running
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api('campaigns/cancel', { id: item.id })
                    reload()
                    close()
                    toast.success('Campaign cancelled')
                  })
                }
              >
                Confirm cancellation
              </Button>
            </div>
          </div>
        )}
        {error ? (
          <ErrorBox error={error} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            {!!data.groups.length && (
              <>
                <div className="crm-heading">
                  <h3>Delivery by step and variant</h3>
                </div>
                <Narrow>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Step</th>
                        <th>Variant</th>
                        <th>Status</th>
                        <th>Recipients</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.groups.map((g: any, i: number) => (
                        <tr key={i}>
                          <td>{g.step + 1}</td>
                          <td>{g.variant}</td>
                          <td>
                            <Badge tone={tone(g.status)}>{g.status}</Badge>
                          </td>
                          <td>{g.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Narrow>
                <div className="crm-heading">
                  <h3>Attributed conversions</h3>
                </div>
                <p className="crm-note">
                  Attribution can include manually recorded outcomes. Amounts here are recorded values. See
                  Analytics for confirmed payments.
                </p>
                {!data.conversions.length && (
                  <span className="crm-muted">No recorded conversions attributed to this campaign.</span>
                )}
                {data.conversions.map((x: any, i: number) => (
                  <div className="crm-heading" key={i}>
                    <span>
                      {x.variant} · {x.name} · {x.total} events from {x.people} contacts
                    </span>
                    <strong>
                      {x.currency} {x.amount}
                    </strong>
                  </div>
                ))}
              </>
            )}
            <details>
              <summary>Messages and timing</summary>
              <div className="stack">
                {item.steps.map((s: any, i: number) => (
                  <div key={i} className="crm-preview">
                    <strong>
                      {i + 1} · {s.delay ? 'Wait ' + s.delay + ' min' : 'Start'} {s.subject}
                    </strong>
                    <p>{s.body}</p>
                    {s.b && <p>B · {s.b}</p>}
                  </div>
                ))}
              </div>
            </details>
            {!!data.groups.length && (
              <div className="crm-box">
                <h3>Recipients</h3>
                <Narrow>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Recipient</th>
                        <th>Step</th>
                        <th>Variant</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recipients.map((r: any) => (
                        <tr key={r.id}>
                          <td>
                            {r.name}
                            <small className="crm-sub">{r.address}</small>
                          </td>
                          <td>{r.step + 1}</td>
                          <td>{r.variant}</td>
                          <td>
                            <Badge tone={tone(r.status)}>{r.status}</Badge>
                            <div className="crm-muted">{r.reason}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Narrow>
                <Pager offset={offset} setOffset={page} more={data.more} />
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

export function Campaigns() {
  const [tab, setTab] = useState('Campaigns')
  const { selectedId: id, go, workspace } = useApp()
  const inspect = (next: string) => go('campaigns', next)
  const [source, compose] = useState<any>()
  const { edit } = useAccess()
  const options = useData('contacts/options')
  const { data, error, reload, loading } = useData('campaigns/list')
  const opened = data?.find((x: any) => x.id === id)
  const add =
    edit && tab === 'Campaigns' ? (
      <Button disabled={!options.data} onClick={() => compose({})}>
        <Plus size={16} />
        New campaign
      </Button>
    ) : undefined
  return (
    <Page
      title="Campaigns"
      description="Plan broadcasts, follow up with leads and track conversions."
      actions={add}
    >
      <Tabs items={['Campaigns', 'Signup forms']} active={tab} onChange={setTab} />
      {tab === 'Signup forms' ? (
        <Forms />
      ) : error || options.error ? (
        <ErrorBox error={error || options.error} />
      ) : loading ? (
        <Loading />
      ) : !data?.length ? (
        <Empty
          title="No campaigns yet"
          description="Choose an audience and preview your first broadcast before you send."
        />
      ) : (
        <div className="card crm-card">
          <Narrow>
            <table className="table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Status</th>
                  <th>Audience</th>
                  <th>{workspace.demo ? 'Simulated messages' : 'Sent'}</th>
                  <th>Conversions</th>
                  <th>Start</th>
                </tr>
              </thead>
              <tbody>
                {data.map((a: any) => (
                  <tr key={a.id}>
                    <td>
                      <button
                        className="crm-link"
                        type="button"
                        onClick={() => (a.status === 'draft' && edit ? compose(a) : inspect(a.id))}
                      >
                        <ChannelIcon channel={a.channel} size={32} />
                        <span>
                          <strong>{a.name}</strong>
                          <small>
                            {a.test ? 'Test · ' : ''}
                            {a.steps.length === 1 ? 'Broadcast' : a.steps.length + ' steps'}
                            {a.steps.some((s: any) => !!s.b) ? ' · A/B' : ''}
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <Badge tone={tone(a.status)}>{a.status}</Badge>
                    </td>
                    <td>{a.audience}</td>
                    <td>{a.sent}</td>
                    <td>{a.conversions}</td>
                    <td className="crm-muted">{a.status === 'draft' ? '—' : when(a.scheduled_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Narrow>
        </div>
      )}
      {source && options.data && (
        <Composer
          source={source.id ? source : undefined}
          options={options.data}
          saved={reload}
          close={() => compose(undefined)}
        />
      )}
      {opened && (
        <Report
          item={opened}
          reload={reload}
          close={() => inspect('')}
          copy={() => {
            inspect('')
            compose(opened)
          }}
        />
      )}
    </Page>
  )
}
