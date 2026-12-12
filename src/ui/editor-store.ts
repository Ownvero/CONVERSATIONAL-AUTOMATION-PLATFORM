import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, useApp } from './kit'
import type { Graph } from '../shared/graph'
import { History, matchesSave, SaveQueue, type Draft, type Flow } from './editor-state'
import { canEdit, errorMessage } from './editor-parts'

// A sidebar navigation can outlive the editor's save. Keep a failed draft
// recoverable in this tab, never in shared persistent browser storage.
type Session = { history: History; queue: SaveQueue; flow: Flow; conflict: boolean }
const unsaved = new Map<string, Session>()
function warn(e: BeforeUnloadEvent) {
  e.preventDefault()
  e.returnValue = true
}
function forget(key: string, session: Session) {
  if (unsaved.get(key) === session) unsaved.delete(key)
  if (!unsaved.size) window.removeEventListener('beforeunload', warn)
}
function conflictError(e: unknown) {
  return (
    e instanceof Error && 'status' in e && e.status === 409 && !('sessionChanged' in e && e.sessionChanged)
  )
}

export function useDraft(initial: Flow) {
  const { workspace, user } = useApp()
  const key = [workspace.id, user.id, initial.id].join('/')
  const [session] = useState<Session>(() => {
    const previous = unsaved.get(key)
    if (previous && canEdit(user.role)) return previous
    const history = new History({ name: initial.name, draft: initial.draft })
    return {
      history,
      queue: new SaveQueue(history.current, initial.revision),
      flow: initial,
      conflict: false,
    }
  })
  const { history, queue } = session
  const mounted = useRef(false)
  const copying = useRef(false)
  const [snapshot, setSnapshot] = useState(history.current)
  const [flow, setFlow] = useState(session.flow)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(queue.pending)
  const dirty = queue.hasChanges(snapshot)
  const conflict =
    session.conflict ||
    (!queue.pending && !queue.needsConfirmation && !busy && initial.revision > queue.revision)

  const flush = useCallback(async () => {
    if (!queue.hasChanges(history.current)) return true
    if (session.conflict || copying.current) return false
    setSaving(true)
    setError('')
    try {
      await queue.flush(
        () => history.current,
        async (draft: Draft, revision: number) => {
          if (!draft.name.trim())
            throw Object.assign(new Error('Give this automation a name to save changes.'), { status: 422 })
          const id = initial.id
          try {
            session.flow = await api<Flow>('flows/save', { ...draft, id, revision })
          } catch (e) {
            if (!conflictError(e)) throw e
            const current = await api<Flow>('flows/get', { id })
            if (!matchesSave(current, draft, revision, session.flow.version)) throw e
            session.flow = current
          }
          return session.flow
        }
      )
      forget(key, session)
      return true
    } catch (e) {
      if (conflictError(e)) session.conflict = true
      setError(errorMessage(e))
      return false
    } finally {
      setFlow(session.flow)
      setSaving(false)
    }
  }, [session, history, initial.id, queue, key])

  useEffect(() => {
    if (!dirty || conflict || busy) return
    const timer = setTimeout(flush, 650)
    return () => clearTimeout(timer)
  }, [dirty, conflict, busy, snapshot, flush])

  useEffect(() => {
    mounted.current = true
    forget(key, session)
    if (queue.pending) void flush()
    const check = (e: BeforeUnloadEvent) => {
      if (queue.hasChanges(history.current)) warn(e)
    }
    const hide = () => {
      if (document.hidden) void flush()
    }
    const retry = () => {
      void flush()
    }
    window.addEventListener('online', retry)
    window.addEventListener('beforeunload', check)
    document.addEventListener('visibilitychange', hide)
    return () => {
      mounted.current = false
      window.removeEventListener('online', retry)
      window.removeEventListener('beforeunload', check)
      document.removeEventListener('visibilitychange', hide)
      if (queue.hasChanges(history.current)) {
        unsaved.set(key, session)
        window.addEventListener('beforeunload', warn)
        void flush().then((ok) => {
          if (!ok && !copying.current && unsaved.get(key) === session)
            toast.error('Could not save your draft. Reopen the automation in this tab to recover your edits.')
        })
      }
    }
  }, [flush, history, queue, key, session])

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
    if (busy) return
    history.move(direction)
    setSnapshot(history.current)
    setError('')
  }
  async function leave() {
    return (await flush()) && mounted.current && !queue.hasChanges(history.current)
  }
  async function publish() {
    if (busy || conflict) return false
    setBusy(true)
    try {
      if (!(await leave())) return false
      const result = await api<Flow>('flows/publish', { id: initial.id, revision: queue.revision })
      queue.revision = result.revision
      session.flow = result
      setFlow(result)
      toast.success('Version ' + result.version + ' is live')
      return true
    } catch (e) {
      if (conflictError(e)) session.conflict = true
      toast.error(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  async function loadLatest() {
    if (busy || queue.pending) return false
    setBusy(true)
    try {
      const result = await api<Flow>('flows/get', { id: initial.id })
      if (!mounted.current || queue.pending || history.current !== snapshot) return false
      const latest = { name: result.name, draft: result.draft }
      queue.reset(latest, result.revision)
      history.reset(latest)
      session.conflict = false
      session.flow = result
      setSnapshot(latest)
      setFlow(result)
      setError('')
      forget(key, session)
      return true
    } catch (e) {
      toast.error(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  async function saveCopy() {
    if (busy || queue.pending || copying.current) return
    copying.current = true
    setBusy(true)
    try {
      const result = await api<Flow>('flows/save', {
        name: (snapshot.name.trim() || initial.name).slice(0, 110) + ' · Copy',
        draft: snapshot.draft,
      })
      if (
        (!mounted.current && unsaved.get(key) !== session) ||
        queue.pending ||
        history.current !== snapshot
      ) {
        toast.success('Copy saved in Automations')
        return
      }
      queue.reset(snapshot, queue.revision)
      forget(key, session)
      if (mounted.current) return result.id
      toast.success('Copy saved in Automations')
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      copying.current = false
      setBusy(false)
    }
  }
  return {
    flow: initial.revision === flow.revision && initial.updated_at > flow.updated_at ? initial : flow,
    history,
    graph: snapshot.draft,
    name: snapshot.name,
    dirty,
    saving,
    busy,
    conflict,
    error: conflict ? 'A newer version was saved in another session.' : error,
    flush,
    leave,
    change,
    edit,
    move,
    publish,
    saveCopy,
    loadLatest,
  }
}
