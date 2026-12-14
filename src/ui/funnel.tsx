'use client'
import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button, ChannelIcon, channelNames, useApp, ErrorBox, Loading, useData } from './kit'
import { channels } from '../shared/inbox'
import './funnel.css'

type Source = {
  account: string
  channel: string
  content: string
  people: number
  answered: number
  qualified: number
  converted: number
}
type Report = {
  entered: number
  answered: number
  qualified: number
  converted: number
  verified: number
  median_seconds: number | null
  sources: Source[]
  revenue: { currency: string; gross: number; payments: number }[]
  campaigns: { campaign_id: string; name: string; outcomes: number; people: number }[]
  bottlenecks: { id: string; name: string; node_id: string; status: string; reason: string; runs: number }[]
  usage: { provider: string; model: string; status: string; calls: number; tokens: string }[]
}
function duration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return seconds + 's'
  if (seconds < 3600) return Math.round(seconds / 60) + 'm'
  return (seconds / 3600).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + 'h'
}

export function Funnel({ days }: { days: number }) {
  const { go, workspace } = useApp()
  const [channel, setChannel] = useState('')
  const [threshold, setThreshold] = useState(50)
  const [outcome, setOutcome] = useState('either')
  const [rate, setRate] = useState('')
  const {
    data: d,
    loading,
    error,
    reload,
  } = useData<Report>('dashboard/funnel', { days, channel: channel || undefined, threshold, outcome })
  const steps = d
    ? ([
        ['First inbound', d.entered],
        ['Reply sent', d.answered],
        ['Meets score', d.qualified],
        ['Confirmed', d.converted],
      ] as const)
    : []
  return (
    <section aria-label="Conversion funnel" className="ov-funnel card">
      <div className="fn-head">
        <div>
          <h2>Conversation funnel</h2>
          <p className="muted">
            {workspace.demo ? 'Sample contacts · ' : ''}First inbound message in the last {days} days
          </p>
        </div>
        <div className="fn-controls">
          <label>
            Acquisition
            <select value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">All channels</option>
              {channels.map((x) => (
                <option key={x} value={x}>
                  {channelNames[x]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lead score
            <select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>
              {[0, 10, 25, 50, 75, 100].map((n) => (
                <option key={n} value={n}>
                  {n} or higher
                </option>
              ))}
            </select>
          </label>
          <label>
            Outcome
            <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="either">Booking or payment</option>
              <option value="calendar">Booking</option>
              <option value="stripe">Payment</option>
            </select>
          </label>
        </div>
      </div>
      {loading && <Loading />}
      {error && (
        <div className="fn-head">
          <ErrorBox error={error} />
          <Button variant="outline" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      {d && (
        <>
          <div className="fn-body">
            <div className="fn-stages">
              {steps.map(([label, n]) => {
                const percent = d.entered ? (n * 100) / d.entered : 0
                return (
                  <div className="fn-step" key={label}>
                    <span>{label}</span>
                    <div aria-hidden className="fn-track">
                      <i style={{ width: percent + '%' }} />
                    </div>
                    <b>{n.toLocaleString()}</b>
                    <small>{d.entered ? percent.toFixed(1) + '%' : '—'}</small>
                  </div>
                )
              })}
            </div>
            <dl>
              <div>
                <dt>People with a confirmed outcome</dt>
                <dd>{d.verified.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Median time to confirmation</dt>
                <dd>{duration(d.median_seconds)}</dd>
              </div>
              {outcome !== 'calendar' &&
                (d.revenue.length ? (
                  d.revenue.map((r) => (
                    <div key={r.currency}>
                      <dt>Gross from {r.payments} payments</dt>
                      <dd>
                        {new Intl.NumberFormat('en-GB', { style: 'currency', currency: r.currency }).format(
                          r.gross
                        )}
                      </dd>
                    </div>
                  ))
                ) : (
                  <div>
                    <dt>Gross payments</dt>
                    <dd>—</dd>
                  </div>
                ))}
            </dl>
          </div>
          <p className="fn-note">
            {d.entered
              ? 'Each step includes people who reached the previous step. Score uses the current profile. Totals include all verified outcomes within 30 days of entry, even without a reply.'
              : 'No inbound messages for this selection. Choose a different channel or date range.'}
          </p>
          {d.sources.length > 0 && (
            <details open>
              <summary>Attribution by account and content</summary>
              <div
                className="fn-scroll"
                role="region"
                aria-label="Attribution by account and content"
                tabIndex={0}
              >
                <table className="table">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>Entry point</th>
                      <th>People</th>
                      <th>Answered</th>
                      <th>Meets score</th>
                      <th>Confirmed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.sources.map((s, i) => (
                      <tr key={i}>
                        <td>
                          <span className="fn-channel">
                            <ChannelIcon channel={s.channel} size={19} />
                            {s.account}
                          </span>
                        </td>
                        <td>{s.content}</td>
                        <td>{s.people}</td>
                        <td>{s.answered}</td>
                        <td>{s.qualified}</td>
                        <td>{s.converted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="fn-note">
                Top 30 sources by confirmed contacts. Counts are independent. Each person belongs to the first
                channel they used in this period. A booking must still be active. Payments require a settled
                live order. Attribution does not establish causation.
              </p>
              {d.campaigns.map((x) => (
                <div className="fn-row" key={x.campaign_id}>
                  {x.name}
                  <span>
                    {x.outcomes} outcomes · {x.people} people attributed to the last eligible campaign
                  </span>
                </div>
              ))}
            </details>
          )}
          <details>
            <summary>Workspace diagnostics · Automations and AI usage</summary>
            <p className="fn-note">
              Across all channels in the report period. Review paused, waiting or failed runs by step.
            </p>
            {d.bottlenecks.map((x, i) => (
              <button key={i} className="fn-row" onClick={() => go('automations', x.id)}>
                <span>
                  {x.name} · {x.node_id}
                </span>
                <span>
                  {x.runs} {x.status} {x.reason}
                  <ArrowUpRight size={16} />
                </span>
              </button>
            ))}
            {!d.bottlenecks.length && <p className="fn-note">No stalled or failed runs in this period.</p>}
            {d.usage.length ? (
              <>
                <label className="fn-rate">
                  Estimated cost per million tokens (USD)
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    step="any"
                    placeholder="Blended rate"
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                  />
                </label>
                {d.usage.map((x, i) => (
                  <div className="fn-row" key={i}>
                    <span>
                      {x.provider} · {x.model} · {x.status}
                    </span>
                    <span>
                      {x.calls} requests · {Number(x.tokens).toLocaleString()} tokens
                      {rate !== '' && +rate >= 0 && +rate <= 1000000 && ['estimated', 'ok'].includes(x.status)
                        ? ' · est. $' + ((+x.tokens * +rate) / 1e6).toFixed(4)
                        : ''}
                    </span>
                  </div>
                ))}
                <p className="fn-note">
                  Estimates use your blended rate for completed requests. Check provider statements for actual
                  charges.
                </p>
              </>
            ) : (
              <p className="fn-note">No metered model usage recorded.</p>
            )}
          </details>
        </>
      )}
    </section>
  )
}
