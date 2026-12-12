import test from 'node:test'
import assert from 'node:assert/strict'
import { draftSlot, readDraft, writeDraft, clearDraft } from '../src/ui/inbox-drafts'

test('text drafts isolate workspaces, users, conversations, notes and individual comments', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const storage = new Map<string, string>()
  const slot = draftSlot('a', 'alice', 'chat', 'reply')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => storage.get(k),
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  })
  try {
    const first = writeDraft(slot, 'draft')
    assert.equal(first.saved, true)
    assert.equal(readDraft(slot).key, first.key)
    for (const other of [
      draftSlot('b', 'alice', 'chat', 'reply'),
      draftSlot('a', 'bob', 'chat', 'reply'),
      draftSlot('a', 'alice', 'second', 'reply'),
      draftSlot('a', 'alice', 'chat', 'note'),
      draftSlot('a', 'alice', 'chat', 'comment1'),
      draftSlot('a', 'alice', 'chat', 'comment2'),
    ]) {
      assert.equal(readDraft(other).text, '')
      writeDraft(other, 'private')
    }
    const edited = writeDraft(slot, 'new')
    assert.notEqual(edited.key, first.key)
    clearDraft(slot, first.key)
    assert.equal(readDraft(slot).text, 'new')
    clearDraft(slot, edited.key)
    assert.equal(readDraft(slot).text, '')
    storage.set(slot, JSON.stringify({ ...edited, savedAt: Date.now() - 13 * 3600000 }))
    assert.equal(readDraft(slot).text, '')
    assert.equal(storage.has(slot), false)
    storage.set(slot, 'malformed')
    assert.equal(readDraft(slot).text, '')
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('blocked')
      },
    })
    const blocked = writeDraft(slot, 'private mode')
    assert.equal(blocked.saved, false)
    assert.equal(blocked.text, 'private mode')
    clearDraft(slot, blocked.key)
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
})
