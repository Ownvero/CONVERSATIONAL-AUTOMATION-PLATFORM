'use client'
import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CircleCheck, RotateCcw } from 'lucide-react'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, useData } from './kit'
import type { Graph } from '../shared/graph'
import { BlockIcon, Channel, errorMessage, summary, title } from './editor-parts'
import { entry, type Draft } from './editor-state'

type Report = { issues: string[]; warnings: string[]; demo: boolean }
export function Review({
  id,
  draft,
  children,
}: {
  id?: string
  draft: Graph
  children?: (ready: boolean) => ReactNode
}) {
  const { data, error, reload } = useData<Report>('flows/check', { id, draft }, false)
  return (
    <>
      <div className="ed-note stack" aria-live="polite">
        {!data && !error && <span>Checking connections and workflow steps…</span>}
        {error && <ErrorBox error={error} />}
        {data && !error && (
          <>
            {!data.issues.length && (
              <span className="row">
                <CircleCheck size={16} />
                {data.demo
                  ? 'Demo workspace · No external delivery'
                  : 'Configuration checked · Delivery rules apply at send time'}
              </span>
            )}
            {data.issues.map((issue, i) => (
              <ErrorBox key={i} error={issue} />
            ))}
            {data.warnings.map((warning, i) => (
              <span key={i}>{warning}</span>
            ))}
          </>
        )}
        {(error || !!data?.issues.length) && (
          <div>
            <Button size="sm" variant="outline" onClick={reload}>
              Check again
            </Button>
          </div>
        )}
      </div>
      {children?.(!!data && !data.issues.length && !error)}
    </>
  )
}

export function DraftSummary({
  graph,
  previous,
  changed,
}: {
  graph: Graph
  previous?: Graph
  changed?: string[]
}) {
  return (
    <div className="ed-steps">
      {graph.nodes.map((n, i) => {
        if (changed && !changed.includes(n.id)) return null
        const old = previous?.nodes.find((node) => node.id === n.id)
        return (
          <div className="ed-step" key={n.id}>
            <BlockIcon kind={n.type} />
            <span>
              <strong>
                {i + 1} · {title(n)}
                {previous && !old ? ' · New' : ''}
              </strong>
              {n.type === 'trigger' && <Channel id={n.data.channel} />}
              {old && (
                <small>
                  <del>{summary(old)}</del>
                </small>
              )}
              <small>{summary(n)}</small>
            </span>
          </div>
        )
      })}
    </div>
  )
}

const examples = [
  'Change the keyword to "GUIDE"',
  'Change the first reply to "Which topic interests you?"',
  'Change step 2 to "How can I help?"',
  'Set the reply timeout to 2 hours',
  'Wait for their reply',
  'Add tag "Guide request"',
  'Add 5 points',
  'Send "Thanks for sharing!"',
  'Hand off to "Sales"',
]
type Proposal = { draft: Graph; changed: string[]; before: Graph }
export function EditByText({
  id,
  graph,
  close,
  apply,
  disabled,
}: {
  id: string
  graph: Graph
  close: () => void
  apply: (draft: Graph) => void
  disabled: boolean
}) {
  const [prompt, setPrompt] = useState('')
  const [proposal, setProposal] = useState<Proposal>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function preview() {
    setError('')
    setBusy(true)
    try {
      const result = await api<Omit<Proposal, 'before'>>('flows/propose-edit', { id, draft: graph, prompt })
      setProposal({ ...result, before: graph })
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const stale = disabled || (proposal && proposal.before !== graph)
  return (
    <Modal
      title="Describe changes"
      open
      onClose={close}
      description="Edit this draft with local rules. Publishing stays separate."
    >
      <div className="stack">
        {!proposal ? (
          <>
            <label className="field">
              What should change?
              <textarea
                autoFocus
                value={prompt}
                disabled={busy}
                rows={4}
                maxLength={2000}
                placeholder={examples.slice(0, 2).join('\n')}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </label>
            <small className="muted">
              Use up to six instructions, one per line. New steps go at the end of a single open path.
            </small>
            <details className="ed-vars">
              <summary>Choose an example</summary>
              {examples.map((text) => (
                <button
                  className="ed-item"
                  disabled={busy}
                  key={text}
                  onClick={() => setPrompt((current) => [current.trim(), text].filter(Boolean).join('\n'))}
                >
                  {text}
                </button>
              ))}
            </details>
          </>
        ) : (
          <>
            <strong>
              Review {proposal.changed.length} {proposal.changed.length === 1 ? 'change' : 'changes'}
            </strong>
            <DraftSummary graph={proposal.draft} previous={proposal.before} changed={proposal.changed} />
            <Review draft={proposal.draft} id={id} />
            {stale && <ErrorBox error="Your draft changed. Reopen it and review these instructions again." />}
          </>
        )}
        {error && <ErrorBox error={error} />}
        <div className="row ed-end">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => (proposal ? setProposal(undefined) : close())}
          >
            {proposal ? 'Back' : 'Cancel'}
          </Button>
          {proposal ? (
            <Button disabled={!!stale} onClick={() => apply(proposal.draft)}>
              Apply to draft
            </Button>
          ) : (
            <Button disabled={busy || disabled || !prompt.trim()} onClick={preview}>
              {busy ? 'Checking…' : 'Review changes'} <ArrowRight size={15} />
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function DraftHistory({ id, restore }: { id: string; restore: (draft: Draft) => void }) {
  const [revision, setRevision] = useState<number>()
  const list = useData<{ revision: number; name: string; saved_at: string; steps: number }[]>(
    'flows/drafts',
    { id }
  )
  const snapshot = useData<Draft>(revision ? 'flows/draft' : '', { id, revision }, false)
  const { error, loading, reload } = revision ? snapshot : list
  return (
    <div className="stack">
      <small className="muted">
        The last 20 replaced drafts are available. Restoring changes the draft name and steps only.
      </small>
      {revision && (
        <div>
          <Button variant="ghost" onClick={() => setRevision(undefined)}>
            <ArrowLeft size={15} />
            Back to drafts
          </Button>
        </div>
      )}
      {loading && <Loading />}
      {error && (
        <>
          <ErrorBox error={error} />
          <Button variant="outline" onClick={reload}>
            Retry
          </Button>
        </>
      )}
      {!revision && list.data?.length === 0 && (
        <Empty title="No earlier drafts" description="Earlier drafts appear here after a saved change." />
      )}
      {!revision &&
        list.data?.map((row) => (
          <button className="ed-item" key={row.revision} onClick={() => setRevision(row.revision)}>
            <span>
              <strong>
                Draft {row.revision} · {row.name}
              </strong>
              <small>{new Date(row.saved_at).toLocaleString()}</small>
            </span>
            <Badge>{row.steps} steps</Badge>
          </button>
        ))}
      {revision && snapshot.data && (
        <>
          <strong>
            Draft {revision} · {snapshot.data.name}
          </strong>
          <DraftSummary graph={snapshot.data.draft} />
          <Button
            disabled={!!snapshot.error}
            onClick={() => restore({ draft: snapshot.data!.draft, name: snapshot.data!.name })}
          >
            <RotateCcw size={15} />
            Restore this draft
          </Button>
        </>
      )}
    </div>
  )
}
