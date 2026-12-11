import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api, useApp } from './kit'
import type { Graph } from '../shared/graph'
import { History, SaveQueue, type Draft, type Flow } from './editor-state'
import { canEdit, errorMessage } from './editor-parts'

// An in-flight save can outlive the editor when the user follows a sidebar
// link. Keep the same queue in memory until the server acknowledges the edit.
// Never put customer content into shared persistent browser storage.
const unsaved = new Map<string, { history: History; queue: SaveQueue }>()
export function useDraft(initial: Flow) {
  const { workspace, user } = useApp()
  const key = [workspace.id, user.id, initial.id].join('/')
  const [{ history, queue }] = useState(() => {
    const previous = unsaved.get(key)
    if (previous && canEdit(user.role)) return previous
    const history = new History({ name: initial.name, draft: initial.draft })
    return { history, queue: new SaveQueue(history.current, initial.revision) }
  })
  const [snapshot, setSnapshot] = useState(history.current)
  const [flow, setFlow] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const dirty = snapshot !== queue.saved

  const flush = useCallback(async () => {
    if (queue.saved === history.current) return true
    setSaving(true)
    setError('')
    try {
      await queue.flush(
        () => history.current,
        async (draft: Draft, revision: number) => {
          if (!draft.name.trim()) throw new Error('Give this automation a name to save changes.')
          const result = await api<Flow>('flows/save', { ...draft, id: initial.id, revision })
          setFlow(result)
          return result
        }
      )
      if (unsaved.get(key)?.queue === queue) unsaved.delete(key)
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setSaving(false)
    }
  }, [history, initial.id, queue, key])

  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(flush, 650)
    return () => clearTimeout(timer)
  }, [dirty, snapshot, flush])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (queue.saved === history.current) return
      e.preventDefault()
      e.returnValue = true
    }
    const hide = () => {
      if (document.hidden) void flush()
    }
    const retry = () => {
      void flush()
    }
    window.addEventListener('online', retry)
    window.addEventListener('beforeunload', warn)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('online', retry)
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('visibilitychange', hide)
      if (queue.saved !== history.current) {
        unsaved.set(key, { history, queue })
        void flush().then((ok) => {
          if (!ok)
            toast.error(
              'Could not save ' + history.current.name + '. Reopen it in this tab to recover your edits.'
            )
        })
      } else if (unsaved.get(key)?.queue === queue) unsaved.delete(key)
    }
  }, [flush, history, queue, key])

  function change(update: Partial<Draft>, group?: string) {
    if (busy) return
    if (error) setError('')
    history.change({ ...history.current, ...update }, group)
    setSnapshot(history.current)
  }
  function edit(update: (g: Graph) => Graph, group?: string) {
    change({ draft: update(history.current.draft) }, group)
  }
  function move(direction: 'undo' | 'redo') {
    history.move(direction)
    setSnapshot(history.current)
    setError('')
  }
  async function publish() {
    setBusy(true)
    try {
      if (!(await flush())) return false
      const result = await api<Flow>('flows/publish', { id: initial.id, revision: queue.revision })
      queue.revision = result.revision
      setFlow(result)
      toast.success('Version ' + result.version + ' is live')
      return true
    } catch (e) {
      toast.error(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  async function saveCopy() {
    setBusy(true)
    try {
      const result = await api<Flow>('flows/save', {
        name: (snapshot.name.trim() || initial.name).slice(0, 110) + ' · Copy',
        draft: snapshot.draft,
      })
      queue.saved = history.current
      unsaved.delete(key)
      return result.id
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return {
    flow,
    history,
    graph: snapshot.draft,
    name: snapshot.name,
    dirty,
    saving,
    busy,
    error,
    flush,
    change,
    edit,
    move,
    publish,
    saveCopy,
  }
}
