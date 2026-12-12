'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { Search, X, type LucideIcon } from 'lucide-react'
import { Button, ErrorBox, Modal, channelNames, useApp, useData } from './kit'
import './finder.css'

type Match = { id: string; name: string; page: string; snippet?: string | null; channel?: string | null }
type Routes = readonly (readonly [string, string, LucideIcon, unknown])[]

function Highlight({ text, query }: { text: string; query: string }) {
  const i = text.toLowerCase().indexOf(query.toLowerCase())
  if (!query || i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  )
}

export function Finder({ close, routes }: { close: () => void; routes: Routes }) {
  const { go } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [value, setValue] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [index, setIndex] = useState(0)
  const query = value.trim()
  const ready = !!query && query === submitted
  const { data, error, loading, reload } = useData<Match[]>(
    ready ? 'dashboard/search' : '',
    { query: submitted },
    false
  )

  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => setSubmitted(query), 200)
    return () => clearTimeout(timer)
  }, [query])
  function change(next: string) {
    setValue(next)
    setIndex(0)
    if (list.current) list.current.scrollTop = 0
  }
  const results: Match[] = [
    ...routes
      .filter(([, name]) => name.toLowerCase().includes(query.toLowerCase()))
      .map(([page, name]) => ({ page, name, id: '' })),
    ...(ready && data ? data : []),
  ]
  const selected = results[Math.min(index, results.length - 1)]
  const searching = query && (!ready || loading)
  const label = (item: Match) => (item.id ? routes.find(([page]) => page === item.page)?.[1] : 'Page')
  const open = (item: Match) => go(item.page, item.id)
  return (
    <Modal title="Search workspace" open onClose={close}>
      <div
        className="finder"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && e.target === input.current && selected) {
            e.preventDefault()
            open(selected)
          }
          if (!results.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
          e.preventDefault()
          const next =
            (Math.min(index, results.length - 1) + (e.key === 'ArrowDown' ? 1 : -1) + results.length) %
            results.length
          setIndex(next)
          const target = list.current?.querySelectorAll('button')[next]
          if (e.target !== input.current) target?.focus({ preventScroll: true })
          target?.scrollIntoView({ block: 'nearest' })
        }}
      >
        <div className="finder-query">
          <Search size={17} aria-hidden />
          <input
            ref={input}
            autoFocus
            aria-label="Search"
            aria-controls={listId}
            autoComplete="off"
            placeholder="Pages, people, messages, flows"
            maxLength={100}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
          {value && (
            <Button
              aria-label="Clear search"
              variant="ghost"
              size="icon"
              onClick={() => {
                change('')
                input.current?.focus()
              }}
            >
              <X size={15} />
            </Button>
          )}
        </div>
        {ready && error && (
          <div className="finder-failure">
            <ErrorBox error={error} />
            <Button variant="outline" size="sm" onClick={reload}>
              Retry
            </Button>
          </div>
        )}
        <div className="finder-caption">
          <span>
            {searching
              ? 'Searching…'
              : query
                ? `${results.length} result${results.length === 1 ? '' : 's'}`
                : 'Jump to a page'}
          </span>
          <span aria-hidden>↑ ↓ Move &nbsp; ↵ Open</span>
        </div>
        <span role="status" className="sr-only">
          {searching
            ? 'Searching'
            : selected
              ? `${selected.name}, ${label(selected)}, ${results.indexOf(selected) + 1} of ${results.length}`
              : ''}
        </span>
        <div className="search-items" id={listId} ref={list}>
          {results.map((item, i) => {
            const route = routes.find(([page]) => page === item.page)
            if (!route) return null
            const Icon = route[2]
            return (
              <button
                type="button"
                key={item.page + item.id}
                className={'ov-option' + (item === selected ? ' focused' : '')}
                aria-current={item === selected ? 'true' : undefined}
                onFocus={() => setIndex(i)}
                onClick={() => open(item)}
              >
                <Icon size={17} aria-hidden />
                <span className="finder-result">
                  <span>
                    <Highlight text={item.name} query={query} />
                  </span>
                  {(item.channel || item.snippet) && (
                    <span className="finder-context">
                      {item.channel && (channelNames[item.channel] || item.channel)}
                      {item.channel && item.snippet && ' · '}
                      {item.snippet && <Highlight text={item.snippet} query={query} />}
                    </span>
                  )}
                </span>
                <small>{label(item)}</small>
              </button>
            )
          })}
          {!results.length && !searching && !error && (
            <p role="status" className="muted">
              {query.length < 2
                ? 'Type at least two characters to search message text.'
                : 'No matches found. Try a shorter phrase.'}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
