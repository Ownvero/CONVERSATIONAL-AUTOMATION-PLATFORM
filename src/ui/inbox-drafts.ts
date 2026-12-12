'use client'
import { useMemo, useState } from 'react'

type Draft = { text: string; key: string; savedAt: number; saved: boolean }
const ttl = 12 * 60 * 60 * 1000
const blank: Draft = { text: '', key: '', savedAt: 0, saved: false }

export function draftSlot(workspace: string, user: string, thread: string, mode: string) {
  return ['ownvero', 'inbox-draft', workspace, user, thread, mode].join(':')
}

// Keep the request ID with the text. A retry after a lost response or reload
// uses the original server-side idempotency key until the user edits the draft.
export function readDraft(slot: string): Draft {
  try {
    const raw = sessionStorage.getItem(slot)
    if (!raw) return blank
    const d = JSON.parse(raw)
    const age = Date.now() - d.savedAt
    if (
      typeof d.text === 'string' &&
      d.text.length <= 10000 &&
      typeof d.key === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(d.key) &&
      age >= 0 &&
      age < ttl
    )
      return { text: d.text, key: d.key, savedAt: d.savedAt, saved: true }
    sessionStorage.removeItem(slot)
  } catch {
    // Storage can be disabled in private or embedded browsing contexts.
  }
  return blank
}
export function requestKey() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // LAN test hosts without TLS still support getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
export function writeDraft(slot: string, text: string): Draft {
  const draft = text ? { text, key: requestKey(), savedAt: Date.now(), saved: false } : blank
  try {
    if (!text) sessionStorage.removeItem(slot)
    else {
      sessionStorage.setItem(slot, JSON.stringify(draft))
      draft.saved = true
    }
  } catch {
    // On quota failure don't resurrect an older draft after a reload.
    try {
      sessionStorage.removeItem(slot)
    } catch {}
  }
  return draft
}

export function clearDraft(slot: string, key: string) {
  // A request from an unmounted composer must not erase a newer edit.
  if (readDraft(slot).key === key) {
    try {
      sessionStorage.removeItem(slot)
    } catch {}
  }
}

export function useDraft(slot: string) {
  const initial = useMemo(() => readDraft(slot), [slot])
  const [edits, setEdits] = useState<Record<string, Draft>>({})
  const draft = edits[slot] ?? initial
  function set(value: string | ((old: string) => string)) {
    const text = typeof value === 'function' ? value(draft.text) : value
    if (text === draft.text) return
    const next = writeDraft(slot, text)
    setEdits((old) => ({ ...old, [slot]: next }))
  }
  function clear() {
    clearDraft(slot, draft.key)
    setEdits((old) => (old[slot] && old[slot].key !== draft.key ? old : { ...old, [slot]: blank }))
  }
  return { ...draft, set, clear }
}
