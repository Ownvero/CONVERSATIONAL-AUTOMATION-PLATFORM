'use client'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button, useApp } from './kit'

export function useAccess() {
  const { user } = useApp()
  const admin = ['admin', 'owner'].includes(user.role)
  return { admin, edit: admin || user.role === 'editor', agent: user.role !== 'viewer' }
}
export function useTask() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await action()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to save. Try again.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, run }
}
export function useDebounce(value: string) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), 240)
    return () => clearTimeout(t)
  }, [value])
  return debounced
}
export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
export const when = (s: string) =>
  new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export function Pager({
  offset,
  setOffset,
  more,
  count,
}: {
  offset: number
  setOffset: (n: number) => void
  more: boolean
  count?: number
}) {
  return (
    <div className="crm-pager row">
      <span className="muted">
        {count != null
          ? count
            ? offset + 1 + '–' + Math.min(offset + 30, count) + ' of ' + count.toLocaleString()
            : 'No results'
          : 'Page ' + (1 + offset / 30)}
      </span>
      <Button
        variant="outline"
        size="icon"
        disabled={!offset}
        aria-label="Previous page"
        onClick={() => setOffset(offset - 30)}
      >
        <ChevronLeft size={16} />
      </Button>
      <Button
        variant="outline"
        size="icon"
        disabled={!more}
        aria-label="Next page"
        onClick={() => setOffset(offset + 30)}
      >
        <ChevronRight size={16} />
      </Button>
    </div>
  )
}
export function Tabs({
  items,
  active,
  onChange,
}: {
  items: string[]
  active: string
  onChange: (v: string) => void
}) {
  return (
    <div className="crm-tabs">
      {items.map((tab) => (
        <button key={tab} type="button" aria-pressed={active === tab} onClick={() => onChange(tab)}>
          {tab}
        </button>
      ))}
    </div>
  )
}
export function Narrow({ children }: { children: ReactNode }) {
  return <div className="crm-scroll">{children}</div>
}
