'use client'
import { useEffect, useRef, useState } from 'react'
import {
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flag,
  Hand,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api, Avatar, Button, ChannelIcon, Empty, ErrorBox, Loading, useApp, useData } from './kit'
import {
  channelTitle,
  errorText,
  FilterDialog,
  type Filters,
  type Preferences,
  ReportDialog,
  RoutingDialog,
} from './inbox-dialogs'
import { InboxThread } from './inbox-thread'
import './inbox.css'
export { WidgetSettings } from './inbox-dialogs'

const queues = {
  open: 'Open',
  mine: 'Mine',
  unread: 'Unread',
  unassigned: 'Unassigned',
  human: 'Human takeover',
  resolved: 'Resolved',
  all: 'All conversations',
}
type Queue = keyof typeof queues
type Item = {
  id: string
  name: string
  channel: string
  priority: string
  team: string
  human: boolean
  updated_at: string
  unread: number
  last?: { direction: string; body: string; kind?: string }
}
type QueueResult = { conversations: Item[]; totals: Record<Queue, number> }
function age(raw: string) {
  const time = new Date(raw)
  const minutes = Math.max(0, Math.floor((Date.now() - time.getTime()) / 60000))
  if (!minutes) return 'Now'
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h'
  if (minutes < 10080) return time.toLocaleDateString(undefined, { weekday: 'short' })
  return time.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
function Preview({ item, selected, onClick }: { item: Item; selected: boolean; onClick: () => void }) {
  const message = item.last
  return (
    <button
      className={'ib-preview' + (item.unread ? ' is-unread' : '')}
      aria-current={selected ? 'true' : undefined}
      type="button"
      onClick={onClick}
    >
      <span className="ib-face">
        <Avatar name={item.name} size={40} />
        <ChannelIcon channel={item.channel} size={17} />
      </span>
      <span className="ib-summary">
        <span>
          <strong>{item.name}</strong>
          {item.human && <Hand size={12} aria-label="Human takeover" />}
          {['urgent', 'high'].includes(item.priority) && (
            <Flag size={12} className={'ib-' + item.priority} aria-label={item.priority} />
          )}
          <time title={new Date(item.updated_at).toLocaleString()}>{age(item.updated_at)}</time>
        </span>
        <span>
          <span className="ib-snippet">
            {message?.direction === 'note' ? 'Note · ' : message?.direction === 'out' ? 'Team · ' : ''}
            {message?.body || message?.kind || 'No text'}
          </span>
          {item.unread > 0 && (
            <span className="ib-count" aria-label={item.unread + ' unread'}>
              {item.unread > 99 ? '99+' : item.unread}
            </span>
          )}
        </span>
      </span>
    </button>
  )
}
export function Inbox() {
  const { user, go, selectedId: routeId } = useApp()
  const selectedId = routeId === 'unread' ? '' : routeId
  const [search, setSearch] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [queue, selectQueue] = useState<Queue>(routeId === 'unread' ? 'unread' : 'open')
  const [filters, filter] = useState<Filters>({})
  const [offset, page] = useState(0)
  const [dialog, open] = useState('')
  const [automatic, pick] = useState('')
  const [small, narrow] = useState(true)
  const { data: prefs, error: prefsError, reload: reloadPrefs } = useData<Preferences>('inbox/preferences')
  const { data, error, reload } = useData<QueueResult>('inbox/list', {
    queue,
    search: query,
    offset,
    ...filters,
  })
  const me = prefs?.agents.find((a) => a.id === user.id)
  const admin = ['admin', 'owner'].includes(user.role)
  const defaultView = queue === 'open' && !search && !query && !offset && !Object.keys(filters).length
  const selected = selectedId || (!small && defaultView ? automatic : '')
  const total = data?.totals[queue] || 0
  const first = data?.conversations[0]?.id
  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)')
    const resize = () => narrow(media.matches)
    resize()
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search)
      page(0)
    }, 240)
    return () => clearTimeout(t)
  }, [search])
  useEffect(() => {
    if (defaultView && first && !selectedId && !automatic && !small) pick(first)
  }, [first, small, selectedId, automatic, defaultView])
  useEffect(() => {
    function focusSearch(e: KeyboardEvent) {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.defaultPrevented) return
      if (
        (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')) ||
        document.querySelector('[role="dialog"]') ||
        !field.current?.offsetWidth
      )
        return
      e.preventDefault()
      field.current.select()
    }
    document.addEventListener('keydown', focusSearch)
    return () => document.removeEventListener('keydown', focusSearch)
  }, [])
  useEffect(() => {
    if (routeId === 'unread') {
      selectQueue('unread')
      page(0)
      pick('')
    }
  }, [routeId])
  function resetSelection() {
    if (routeId) go('inbox')
    pick('')
  }
  function choose(next: Queue) {
    if (queue === next && !offset) return
    resetSelection()
    page(0)
    selectQueue(next)
  }
  async function availability() {
    try {
      await api('inbox/availability', { available: !me?.available })
      reloadPrefs()
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  function apply(values: Filters) {
    resetSelection()
    filter(Object.fromEntries(Object.entries(values).filter(([, value]) => !!value)))
    page(0)
  }
  const active = Object.values(filters).filter(Boolean).length
  return (
    <section className={'ib-page' + (selected ? ' is-selected' : '')}>
      <header className="ib-heading">
        <h1>Inbox</h1>
        {me && (
          <Button
            size="sm"
            variant="outline"
            className="ib-availability"
            aria-pressed={me.available}
            onClick={() => void availability()}
            title="Change availability for automatic assignment"
          >
            <span aria-hidden="true" />
            {me.available ? 'Available' : 'Away'}
          </Button>
        )}
        <div className="ib-controls">
          <Button
            size="sm"
            variant="outline"
            aria-label="Response time"
            title="Response time"
            onClick={() => open('report')}
          >
            <ChartNoAxesCombined size={16} />
            <span>Response time</span>
          </Button>
          {admin && (
            <Button
              size="sm"
              variant="outline"
              aria-label="Hours and routing"
              title="Hours and routing"
              disabled={!prefs}
              onClick={() => open('routing')}
            >
              <Clock3 size={16} />
              <span>Hours and routing</span>
            </Button>
          )}
        </div>
      </header>
      {prefsError && (
        <div className="row">
          <ErrorBox error={prefsError} />
          <Button size="sm" variant="outline" onClick={reloadPrefs}>
            Try again
          </Button>
        </div>
      )}
      <div className="card ib-shell">
        <section className="ib-list" aria-label="Conversation queue">
          <div className="ib-find">
            <div className="row">
              <div className="ib-search">
                <Search size={15} />
                <input
                  type="search"
                  maxLength={160}
                  aria-label="Search conversations"
                  ref={field}
                  aria-keyshortcuts="/"
                  title="Press / to search. Use the arrow keys to browse results."
                  placeholder="Search conversations"
                  value={search}
                  onChange={(e) => {
                    resetSelection()
                    setSearch(e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || !first || query !== search || error) return
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      results.current?.querySelector<HTMLButtonElement>('.ib-preview')?.focus()
                    } else if (e.key === 'Enter' && !e.repeat) {
                      e.preventDefault()
                      go('inbox', first)
                    }
                  }}
                />
              </div>
              <Button
                size="icon"
                variant={active ? 'secondary' : 'outline'}
                aria-label="Filter conversations"
                title="Filter conversations"
                onClick={() => open('filters')}
              >
                <SlidersHorizontal size={16} />
              </Button>
            </div>
            <div className="ib-tabs">
              {(['open', 'mine', 'unread'] as Queue[]).map((k) => (
                <button key={k} type="button" aria-pressed={queue === k} onClick={() => choose(k)}>
                  {queues[k]}
                  {data && k === 'open' && <span>{data.totals[k]}</span>}
                </button>
              ))}
              <select
                aria-label="Choose a queue"
                value={queue}
                onChange={(e) => choose(e.target.value as Queue)}
              >
                {Object.entries(queues).map(([q, label]) => (
                  <option key={q} value={q}>
                    {label}
                    {data ? ' (' + data.totals[q as Queue] + ')' : ''}
                  </option>
                ))}
              </select>
            </div>
            {(!!active || !['open', 'mine', 'unread'].includes(queue)) && (
              <div className="row ib-wrap ib-active">
                {!['open', 'mine', 'unread'].includes(queue) && (
                  <button type="button" className="ib-chip" onClick={() => choose('open')}>
                    {queues[queue]}
                    <X size={12} />
                  </button>
                )}
                {Object.entries(filters).map(([key, value]) => (
                  <button
                    type="button"
                    key={key}
                    className="ib-chip"
                    onClick={() => apply({ ...filters, [key]: '' })}
                  >
                    {key === 'channel' ? channelTitle(value) : value}
                    <X size={12} />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div
            className="ib-results"
            ref={results}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('.ib-preview'))
              const i = rows.indexOf(e.target as HTMLButtonElement)
              if (i < 0) return
              e.preventDefault()
              if (i === 0 && e.key === 'ArrowUp') field.current?.focus()
              else rows[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
            }}
          >
            {error ? (
              <div className="stack ib-block">
                <ErrorBox error={error} />
                <Button size="sm" variant="outline" onClick={reload}>
                  Try again
                </Button>
              </div>
            ) : !data || query !== search ? (
              <Loading />
            ) : data.conversations.length ? (
              data.conversations.map((item) => (
                <Preview
                  key={item.id}
                  item={item}
                  selected={item.id === selected}
                  onClick={() => go('inbox', item.id)}
                />
              ))
            ) : (
              <Empty
                title={active || query ? 'No matches' : 'No conversations here'}
                description={
                  active || query
                    ? 'Try another search or clear the filters.'
                    : 'Messages will appear when they enter this queue.'
                }
                action={
                  active || query ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        apply({})
                        setSearch('')
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            )}
          </div>
          {(offset > 0 || total > 40) && (
            <div className="row ib-pager">
              <Button
                aria-label="Previous conversations"
                size="icon"
                variant="ghost"
                disabled={!offset}
                onClick={() => {
                  resetSelection()
                  page(offset - 40)
                }}
              >
                <ChevronLeft size={16} />
              </Button>
              <span>
                {offset + 1}–{Math.min(offset + 40, total)} of {total}
              </span>
              <Button
                aria-label="More conversations"
                size="icon"
                variant="ghost"
                disabled={offset + 40 >= total}
                onClick={() => {
                  resetSelection()
                  page(offset + 40)
                }}
              >
                <ChevronRight size={16} />
              </Button>
            </div>
          )}
        </section>
        {selected && prefs ? (
          <InboxThread
            key={selected}
            id={selected}
            active={!!selectedId}
            prefs={prefs}
            reloadPrefs={reloadPrefs}
            refreshList={reload}
          />
        ) : (
          <div className="ib-empty">
            {(!prefs || !data) && !error && !prefsError ? (
              <Loading />
            ) : (
              <Empty
                title="Select a conversation"
                description="Choose a thread to read the history and reply."
              />
            )}
          </div>
        )}
      </div>
      {dialog === 'filters' && (
        <FilterDialog teams={prefs?.teams || []} filters={filters} close={() => open('')} apply={apply} />
      )}
      {dialog === 'routing' && prefs && (
        <RoutingDialog prefs={prefs} reload={reloadPrefs} close={() => open('')} />
      )}
      {dialog === 'report' && <ReportDialog close={() => open('')} />}
    </section>
  )
}
