'use client'
import { useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  CalendarDays,
  ChevronDown,
  Plus,
  Send,
  Users,
  Workflow,
  Goal,
  Globe,
  ChevronRight,
  Inbox,
  ChartLine,
} from 'lucide-react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts'
import {
  Button,
  Page,
  Avatar,
  ChannelIcon,
  channelNames,
  useData,
  useApp,
  Badge,
  Empty,
  Loading,
  ErrorBox,
} from './kit'
import { Funnel } from './funnel'
import { Launch, Pulse, Walkthrough } from './launch'
import './overview.css'

const metrics = [
  ['outgoing', 'Messages sent', Send, '#6b55ec'],
  ['contacts', 'New contacts', Users, '#17ad85'],
  ['runs', 'Automation runs', Workflow, '#4284fa'],
  ['conversions', 'Recorded outcomes', Goal, '#f09036'],
] as const
const colors: Record<string, string> = {
  instagram: '#7053eb',
  whatsapp: '#16bc97',
  messenger: '#468df7',
  webchat: '#ee77aa',
  email: '#ffa950',
  telegram: '#46c2da',
  sms: '#d7a157',
}
const format = (n: number) => n.toLocaleString('en-US')
function short(s: string) {
  return new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  })
}
function ago(s: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 60000))
  return minutes < 1
    ? 'Now'
    : minutes < 60
      ? minutes + 'm'
      : minutes < 1440
        ? Math.floor(minutes / 60) + 'h'
        : Math.floor(minutes / 1440) + 'd'
}
function Kpi({ item, data, past }: { item: (typeof metrics)[number]; data: any[]; past: any[] }) {
  const [key, name, Icon, color] = item
  const sum = (rows: any[]) => rows.reduce((n, x) => n + x[key], 0)
  const total = sum(data),
    prev = sum(past),
    pct = prev ? (total / prev - 1) * 100 : 0
  const Direction = pct < 0 ? ArrowDownRight : ArrowUpRight
  return (
    <article className="kpi" style={{ '--k': color } as any}>
      <div className="kpi-label">
        <span>
          <Icon size={17} strokeWidth={2.05} />
        </span>
        {name}
      </div>
      <div className="kpi-number">{format(total)}</div>
      <div className="kpi-foot">
        {prev ? (
          <span
            className={pct < 0 ? 'negative' : ''}
            title={format(prev) + ' in the previous ' + data.length + ' days'}
          >
            <Direction size={14} strokeWidth={2.3} />
            {Math.abs(pct).toFixed(1)}%
          </span>
        ) : (
          <span>{total ? 'New' : '—'}</span>
        )}
        <small>vs prior period</small>
      </div>
      <div className="kpi-chart" aria-hidden>
        <ResponsiveContainer width="100%" height="100%" minWidth={1}>
          <AreaChart accessibilityLayer={false} data={data} margin={{ left: 1, right: 1, top: 3, bottom: 1 }}>
            <defs>
              <linearGradient id={'mini' + key} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={color} stopOpacity={0.24} />
                <stop offset="1" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>
            <YAxis hide domain={['dataMin * 0.7', 'dataMax']} />
            <Area
              type="monotone"
              dataKey={key}
              strokeWidth={1.9}
              stroke={color}
              fill={'url(#mini' + key + ')'}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </article>
  )
}
function Activity({ data }: { data: any[] }) {
  const [mode, setMode] = useState('traffic')
  const pairs =
    mode === 'traffic'
      ? [
          ['outgoing', 'Messages sent', '#6b51eb'],
          ['runs', 'Automation runs', '#15b699'],
        ]
      : [
          ['incoming', 'Messages received', '#6b51eb'],
          ['contacts', 'New contacts', '#15b699'],
        ]
  return (
    <article className="card overview-plot">
      <div className="ov-card-head">
        <h2>Activity overview</h2>
        <label className="mini-select">
          <select aria-label="Activity metrics" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="traffic">Messaging</option>
            <option value="audience">Audience</option>
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      <div className="ov-legend">
        {pairs.map(([key, name, color]) => (
          <span key={key}>
            <i style={{ background: color }} />
            {name}
          </span>
        ))}
      </div>
      <div
        className="ov-plot"
        role="group"
        aria-label={pairs.map(([k, name]) => name + ' by day ' + data.map((v) => v[k]).join(', ')).join('. ')}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={1}>
          <AreaChart data={data} margin={{ top: 7, left: 0, right: 15, bottom: 0 }}>
            <defs>
              {pairs.map(([key, , color]) => (
                <linearGradient key={key} id={'plot' + key} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={color} stopOpacity={0.19} />
                  <stop offset=".95" stopColor={color} stopOpacity={0.012} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid stroke="var(--line)" strokeDasharray="4 4" vertical={false} />
            <XAxis
              dataKey="day"
              axisLine={false}
              tickLine={false}
              tickMargin={12}
              tick={{ fontSize: 11, fill: 'var(--muted)' }}
              tickFormatter={short}
              minTickGap={21}
              interval="preserveStartEnd"
              height={34}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tickMargin={9}
              tickCount={5}
              width={35}
              allowDecimals={false}
              tick={{ fontSize: 11, fill: 'var(--muted)' }}
            />
            <Tooltip
              labelFormatter={(l) => short(String(l))}
              cursor={{ stroke: 'var(--line)', strokeWidth: 1.5 }}
              contentStyle={{
                background: 'var(--panel)',
                border: '1px solid var(--line)',
                borderRadius: 10,
                fontSize: 12,
                boxShadow: 'var(--shadow)',
              }}
            />
            {pairs.map(([key, name, color]) => (
              <Area
                key={key}
                name={name}
                dataKey={key}
                type="monotone"
                stroke={color}
                strokeWidth={2.5}
                fill={'url(#plot' + key + ')'}
                isAnimationActive={false}
                activeDot={{ r: 4, stroke: 'var(--panel)', strokeWidth: 2 }}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </article>
  )
}
function Breakdown({ channels }: { channels: any[] }) {
  const [active, select] = useState('')
  const total = channels.reduce((n, r) => n + r.count, 0)
  const focus = channels.find((x) => x.channel === active)
  return (
    <article className="card ov-breakdown">
      <div className="ov-card-head">
        <h2>Messages by channel</h2>
      </div>
      {total ? (
        <div className="ov-wheel-wrap">
          <div className="ov-wheel">
            <svg viewBox="0 0 120 120" aria-label="Share of messages by channel" role="img">
              {channels.map((x, i) => {
                const start = (channels.slice(0, i).reduce((n, r) => n + r.count, 0) / total) * 100,
                  part = (x.count / total) * 100
                return (
                  <circle
                    key={x.channel}
                    cx={60}
                    cy={60}
                    r={51}
                    pathLength="100"
                    stroke={colors[x.channel] || '#999'}
                    strokeWidth={active === x.channel ? 15 : 13}
                    strokeDasharray={(channels.length === 1 ? 100 : Math.max(part - 0.62, 0.1)) + ' 100'}
                    strokeDashoffset={-start}
                    fill="none"
                    transform="rotate(-90 60 60)"
                    opacity={!active || x.channel === active ? 1 : 0.35}
                    onMouseEnter={() => select(x.channel)}
                    onMouseLeave={() => select('')}
                  />
                )
              })}
            </svg>
            <div>
              <b>{format(focus?.count || total)}</b>
              <span>{focus ? channelNames[focus.channel] : 'Messages'}</span>
            </div>
          </div>
          <div className="ov-wheel-list">
            {channels.map((x) => (
              <div
                key={x.channel}
                onMouseEnter={() => select(x.channel)}
                onMouseLeave={() => select('')}
                title={format(x.count) + ' messages'}
              >
                <i style={{ background: colors[x.channel] || '#999' }} />
                <span>{channelNames[x.channel]}</span>
                <strong>{((x.count / total) * 100).toFixed(1)}%</strong>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <Empty title="No messages yet" description="Incoming and outgoing messages will appear here." />
      )}
    </article>
  )
}
function Recent({ d }: { d: any }) {
  const { go } = useApp()
  return (
    <>
      <article className="card ov-best">
        <div className="ov-card-head">
          <h2>Top automations</h2>
          <button onClick={() => go('automations')}>
            View all <ArrowRight size={14} />
          </button>
        </div>
        {d.flows.length ? (
          <div className="ov-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Automation</th>
                  <th>Status</th>
                  <th>Runs</th>
                  <th>Completion</th>
                </tr>
              </thead>
              <tbody>
                {d.flows.map((x: any) => (
                  <tr key={x.id}>
                    <td>
                      <button onClick={() => go('automations', x.id)}>
                        {x.channel ? <ChannelIcon channel={x.channel} size={22} /> : <Globe size={18} />}
                        <span>{x.name}</span>
                      </button>
                    </td>
                    <td>
                      <Badge tone={x.status === 'live' ? 'green' : 'gray'}>
                        <i />
                        {x.status === 'live' ? 'Live' : x.status === 'draft' ? 'Draft' : 'Paused'}
                      </Badge>
                    </td>
                    <td>{format(x.runs)}</td>
                    <td>{x.runs ? ((x.completed / x.runs) * 100).toFixed(1) + '%' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="Create your first automation"
            action={
              <Button onClick={() => go('templates')} variant="outline">
                Browse templates
              </Button>
            }
          />
        )}
      </article>
      <article className="card ov-recent">
        <div className="ov-card-head">
          <h2>Recent conversations</h2>
          <button onClick={() => go('inbox')}>
            View all <ArrowRight size={14} />
          </button>
        </div>
        {d.recent.length ? (
          d.recent.map((x: any) => (
            <button key={x.id} className="ov-preview" onClick={() => go('inbox', x.id)}>
              <span className="ov-pic">
                <Avatar name={x.name} size={35} />
                <ChannelIcon channel={x.channel} size={16} />
              </span>
              <span>
                <strong>{x.name}</strong>
                <span>{x.body || 'Attachment'}</span>
              </span>
              <span>
                {ago(x.created_at)}
                {!!x.unread && <i />}
              </span>
            </button>
          ))
        ) : (
          <Empty title="Inbox is empty" description="Connect a channel to receive messages." />
        )}
      </article>
    </>
  )
}
export function Overview({ analytics = false }: { analytics?: boolean }) {
  const [days, setDays] = useState(14)
  const { user, go } = useApp()
  const { data: d, loading, error } = useData('dashboard/overview', { days })
  const fresh = !analytics && !!d?.instagram && !d.totals.total && !d.flows.length && !d.channels.length
  const edit = ['owner', 'admin', 'editor'].includes(user.role)
  const now = d?.series.slice(-days),
    past = d?.series.slice(0, days)
  function download() {
    const text =
      'Day,Messages received,Messages sent,New contacts,Automation runs,Completed,Conversions\n' +
      now
        .map((r: any) =>
          [r.day, r.incoming, r.outgoing, r.contacts, r.runs, r.completed, r.conversions].join(',')
        )
        .join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
    a.download = 'ownvero-activity.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return (
    <Page
      title={analytics ? 'Analytics' : 'Overview'}
      description={
        analytics
          ? 'Track engagement, conversions and response times across your channels.'
          : fresh
            ? 'Start with Instagram, then invite your team to the workspace.'
            : 'Conversation activity and delivery across your connected channels.'
      }
      actions={
        <>
          {!fresh && (
            <label className="ov-date">
              <CalendarDays size={16} />
              <select
                aria-label="Report period"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                {[7, 14, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    Last {n} days
                  </option>
                ))}
              </select>
              <ChevronDown size={15} />
            </label>
          )}
          {analytics ? (
            <Button disabled={!d} onClick={download}>
              Export CSV
            </Button>
          ) : (
            edit &&
            !fresh && (
              <>
                {['admin', 'owner'].includes(user.role) && (
                  <Button variant="outline" onClick={() => go('channels', 'instagram')}>
                    <ChannelIcon channel="instagram" size={17} />
                    Instagram rules
                  </Button>
                )}
                <Button onClick={() => go('automations', 'new')}>
                  <Plus size={17} />
                  New automation
                </Button>
              </>
            )
          )}
        </>
      }
    >
      <ErrorBox error={error} />
      {loading ? (
        <Loading />
      ) : (
        d && (
          <>
            {d.instagram && !analytics && <Launch summary={d.instagram} days={days} />}
            {fresh && !d.instagram.enabled && <Walkthrough />}
            {!d.instagram && !d.totals.connected && !analytics && (
              <div className="card ov-start">
                <div>
                  <h2>Bring your first conversation into Ownvero Chat</h2>
                  <p className="muted">Connect a messaging account or set up chat on your website.</p>
                </div>
                <Button variant="outline" onClick={() => go('channels')}>
                  Connect a channel <ArrowRight size={15} />
                </Button>
              </div>
            )}
            {!fresh && (
              <>
                {!analytics && !d.instagram && <Pulse totals={d.totals} />}
                {analytics && <Funnel days={days} />}
                <div className="ov-kpis card">
                  {metrics.map((m) => (
                    <Kpi key={m[0]} item={m} data={now} past={past} />
                  ))}
                </div>
                <div className="ov-grid">
                  <Activity data={now} />
                  <Breakdown channels={d.channels} />
                </div>
                {analytics && (
                  <div className="ov-grid">
                    <div className="card ov-analytics">
                      <h2>Conversion sources</h2>
                      {d.conversions.length ? (
                        <div className="ov-table-scroll">
                          <table className="table">
                            <thead>
                              <tr>
                                <th>Source</th>
                                <th>Event</th>
                                <th>Count</th>
                                <th>Value</th>
                              </tr>
                            </thead>
                            <tbody>
                              {d.conversions.map((x: any, i: number) => (
                                <tr key={i}>
                                  <td>{channelNames[x.source] || x.source || 'Direct'}</td>
                                  <td>{x.name}</td>
                                  <td>{x.count}</td>
                                  <td>
                                    {x.currency} {x.value}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <Empty title="No conversions recorded" />
                      )}
                    </div>
                    <div className="card ov-analytics">
                      <h2>Inbox performance</h2>
                      {[
                        [
                          'Average first response',
                          d.totals.response === null ? '—' : d.totals.response + 's',
                        ],
                        ['Open conversations', d.totals.open],
                        ['Unread conversations', d.totals.unread],
                        ['Delivery issues', d.totals.issues],
                      ].map(([a, b]) => (
                        <div key={a} className="ov-stat">
                          {a}
                          <b>{b}</b>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="ov-grid">
                  <Recent d={d} />
                </div>
              </>
            )}
            {analytics && (
              <p className="muted">
                Daily figures use UTC. Message totals include inbound and accepted outbound messages.
                Completion counts runs started in the selected period. Open and unread counts reflect the
                current queue.
              </p>
            )}
          </>
        )
      )}
    </Page>
  )
}
