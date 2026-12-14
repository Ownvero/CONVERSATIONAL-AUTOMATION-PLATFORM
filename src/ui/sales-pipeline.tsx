'use client'
import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, useApp, useData } from './kit'
import { Pager, useAccess, when } from './crm-common'
import { ContactPicker } from './sales-common'

type Frame = { id: string; name: string; criteria: string[]; stages: string[] }
type Deal = {
  id: string
  name: string
  contact_id: string
  customer: string
  pipeline_id: string
  stage: number
  request: string
  confirmed: number[]
  status: 'open' | 'lost' | 'paid'
  estimate: number
  currency: string
  score: number
  next: string
  revision: number
  suppressed: boolean
  paid: number
  paid_currency: string
  suggestion?: { matched: string[]; item: { name: string; price: number; currency: string } }
}
type Panel = { createFrame: true } | { frame: Frame; deal?: Deal }
type Results = {
  frames: Frame[]
  current?: string
  rows: Deal[]
  more: boolean
  summary: { stage: number; currency: string; minor: string; deals: number }[]
}
const amount = (minor: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100) + ' ' + currency
function Edit({ panel, close, done }: { panel: Panel; close: () => void; done: (id: string) => void }) {
  const frame = 'frame' in panel ? panel.frame : null
  const deal = 'deal' in panel ? panel.deal : null
  const [requestId] = useState(() => crypto.randomUUID())
  const [status, setStatus] = useState<string>(deal?.status || 'open')
  const payments = useData<
    { id: string; name: string; price: number; currency: string; settled_at: string }[]
  >(deal && status === 'paid' ? 'sales/payments' : '', { id: deal?.id }, false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const form = new FormData(e.currentTarget)
    const value = (k: string) => String(form.get(k) || '')
    const lines = (k: string) =>
      value(k)
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
    try {
      if (!frame) {
        const saved = await api('sales/pipeline', {
          name: value('name'),
          stages: lines('stages'),
          criteria: lines('criteria'),
        })
        done(saved.id)
      } else {
        const params = {
          name: value('name'),
          estimate: Math.round(Number(value('estimate')) * 100),
          currency: value('currency'),
          request: value('request'),
          stage: Number(value('stage')),
          confirmed: form.getAll('confirmed').map(Number),
        }
        if (deal)
          await api('sales/progress', {
            ...params,
            id: deal.id,
            revision: deal.revision,
            status,
            orderId: value('orderId') || undefined,
          })
        else
          await api('sales/opportunity', {
            ...params,
            pipelineId: frame.id,
            contactId: value('contactId'),
            requestId,
          })
        done(frame.id)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={frame ? (deal ? 'Review opportunity' : 'New opportunity') : 'New pipeline'}
      open
      onClose={() => {
        if (!busy) close()
      }}
    >
      <form className="stack" onSubmit={save}>
        <label className="field">
          {frame ? 'Opportunity name' : 'Pipeline name'}
          <input name="name" maxLength={100} defaultValue={deal?.name} required />
        </label>
        {!frame ? (
          <>
            <label className="field">
              Stages, one per line
              <textarea
                name="stages"
                rows={3}
                required
                defaultValue={'Discovery\nQualified\nProposal\nDecision'}
              />
            </label>
            <label className="field">
              Qualification criteria, one per line
              <textarea
                name="criteria"
                rows={4}
                required
                defaultValue={'Budget\nDecision maker\nNeed\nTimeline'}
              />
            </label>
            <p className="crm-note">
              Use 2–12 stages and 1–12 criteria. Every confirmed criterion counts equally toward the score.
              Create a new pipeline when you change the framework to preserve existing scores.
            </p>
          </>
        ) : (
          <>
            {deal ? (
              <div className="crm-note">
                {deal.customer} · {frame.name}
              </div>
            ) : (
              <ContactPicker />
            )}
            <div className="crm-grid">
              <label className="field">
                Estimated value
                <input
                  type="number"
                  name="estimate"
                  required
                  min={0}
                  max={999999.99}
                  step="0.01"
                  defaultValue={deal ? deal.estimate / 100 : 0}
                />
              </label>
              <label className="field">
                Currency
                <select name="currency" defaultValue={deal?.currency || 'GBP'}>
                  {['GBP', 'EUR', 'USD', 'CAD', 'AUD', 'NZD'].map((cur) => (
                    <option key={cur}>{cur}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Stage
                <select name="stage" defaultValue={deal?.stage}>
                  {frame.stages.map((s, i) => (
                    <option key={s} value={i}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              {deal && (
                <label className="field">
                  Status
                  <select value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="open">Open</option>
                    <option value="lost">Lost</option>
                    <option value="paid">Paid</option>
                  </select>
                </label>
              )}
            </div>
            {status === 'paid' && (
              <>
                <ErrorBox error={payments.error} />
                <label className="field">
                  Verified payment
                  <select name="orderId" required defaultValue="">
                    <option value="">
                      {payments.loading
                        ? 'Loading…'
                        : payments.data?.length
                          ? 'Choose the Stripe payment'
                          : 'No unlinked live payments for this contact'}
                    </option>
                    {payments.data?.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} · {amount(o.price, o.currency)} · {when(o.settled_at)}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="crm-note">
                  Linking a verified payment closes this opportunity. This does not record revenue a second
                  time.
                </p>
              </>
            )}
            {status === 'open' && !deal?.suppressed && (
              <label className="field">
                Customer request
                <select name="request" defaultValue={deal?.request || ''}>
                  <option value="">None</option>
                  <option value="quote">Quote requested</option>
                  <option value="proposal">Proposal requested</option>
                </select>
              </label>
            )}
            <fieldset className="stack crm-box">
              <legend>Confirmed criteria</legend>
              {frame.criteria.map((q, i) => (
                <label className="crm-check" key={q}>
                  <input
                    type="checkbox"
                    name="confirmed"
                    value={i}
                    defaultChecked={deal?.confirmed.includes(i)}
                  />
                  {q}
                </label>
              ))}
            </fieldset>
          </>
        )}
        <ErrorBox error={error} />
        <div className="crm-footer">
          <Button disabled={busy} variant="outline" onClick={close}>
            Back
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function PipelineView() {
  const { go } = useApp()
  const { agent, edit } = useAccess()
  const [pipelineId, pick] = useState<string>()
  const [panel, show] = useState<Panel>()
  const [offset, setOffset] = useState(0)
  const { data, error, reload, loading } = useData<Results>('sales/opportunities', { pipelineId, offset })
  const frame = data?.frames.find((f) => f.id === data.current)
  const change = (id: string) => {
    pick(id)
    setOffset(0)
  }
  if (loading) return <Loading />
  if (!data)
    return (
      <div className="stack">
        <ErrorBox error={error} />
        <Button variant="outline" onClick={reload}>
          Try again
        </Button>
      </div>
    )
  return (
    <section className="sales-list">
      <ErrorBox error={error} />
      <div className="crm-heading">
        {frame ? (
          <label className="crm-inline">
            Pipeline
            <select className="sales-pipeline-name" value={frame.id} onChange={(e) => change(e.target.value)}>
              {data.frames.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <h2>Opportunities</h2>
        )}
        <div className="crm-actions">
          {edit && (
            <Button variant="outline" onClick={() => show({ createFrame: true })}>
              New pipeline
            </Button>
          )}
          {frame && agent && (
            <Button onClick={() => show({ frame })}>
              <Plus size={16} /> New opportunity
            </Button>
          )}
        </div>
      </div>
      {frame && (
        <>
          <div className="sales-stages">
            {frame.stages.map((s, i) => {
              const amounts = data.summary.filter((t) => t.stage === i)
              return (
                <div key={s}>
                  <strong>{s}</strong>
                  <span>{amounts.reduce((n, t) => n + t.deals, 0)} open</span>
                  {amounts.map((t) => (
                    <small key={t.currency}>{amount(Number(t.minor), t.currency)} estimated</small>
                  ))}
                </div>
              )
            })}
          </div>
          {data.rows.map((d) => (
            <article key={d.id}>
              <div>
                <strong>{d.name}</strong>
                <br />
                <button className="crm-link" onClick={() => go('contacts', d.contact_id)}>
                  {d.customer || 'Contact'}
                </button>
              </div>
              <div>
                <Badge tone={d.status === 'paid' ? 'green' : 'gray'}>
                  {d.status === 'open' ? frame.stages[d.stage] : d.status}
                </Badge>
                <small>
                  {d.status === 'paid'
                    ? amount(d.paid, d.paid_currency) + ' verified'
                    : amount(d.estimate, d.currency) + ' estimated'}
                </small>
              </div>
              <div>
                {d.next}
                <small>
                  {d.score}% qualified · {d.confirmed.length}/{frame.criteria.length} confirmed
                </small>
                {d.suggestion && (
                  <small>
                    Suggested {d.suggestion.item.name} ·{' '}
                    {amount(d.suggestion.item.price, d.suggestion.item.currency)} · matches “
                    {d.suggestion.matched.join(' ')}”
                  </small>
                )}
              </div>
              <div className="crm-actions">
                {d.status !== 'paid' && agent && (
                  <Button size="sm" variant="outline" onClick={() => show({ frame, deal: d })}>
                    Review
                  </Button>
                )}
              </div>
            </article>
          ))}
          {(offset !== 0 || data.more) && <Pager offset={offset} setOffset={setOffset} more={data.more} />}
        </>
      )}
      {!data.rows.length && (
        <Empty
          title={frame ? 'No opportunities yet' : 'Create a sales pipeline'}
          description={
            frame
              ? 'Add a contact and record their qualification criteria.'
              : 'Choose stages and define how you qualify a lead.'
          }
        />
      )}
      {panel && (
        <Edit
          panel={panel}
          close={() => show(undefined)}
          done={(id) => {
            show(undefined)
            change(id)
            reload()
          }}
        />
      )}
    </section>
  )
}
