'use client'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button, Modal, ErrorBox, Loading, useData, api, Badge } from './kit'

export type Target = { id: string; kind: 'ownvero_sign' | 'workforce' | 'service'; name: string }
type Person = { id: string; name: string; email: string; company: string | null; updated_at: string }
type Template = { name: string; roles: string[]; id?: string }
type Receipt = Target & {
  status: string
  remote_id?: string
  remote_state?: string
  created_at: string
  reviewed: boolean
}
type Result = {
  reviewed: boolean
  status: string
  review?: { title: string; body: string; evidence: string[] }
  digest?: string
  commitments?: { open: number; overdue: number }
}

export function NewHandoff({ target, close, done }: { target: Target; close: () => void; done: () => void }) {
  const [key] = useState(() => crypto.randomUUID())
  const [q, search] = useState('')
  const [selected, select] = useState('')
  const [busy, wait] = useState(false)
  const [error, setError] = useState('')
  const people = useData<Person[]>(q.trim().length >= 2 ? 'integrations/people' : '', { q }, false)
  const templates = useData<Template[]>(
    target.kind === 'ownvero_sign' ? 'integrations/templates' : '',
    { id: target.id },
    false
  )
  const choices = templates.data?.filter((t) => t.id && t.roles.length === 1)
  const person = people.data?.find((p) => p.id === selected)
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!person || busy) return
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    wait(true)
    setError('')
    try {
      const result = await api<{ status: string }>('integrations/handoff', {
        ...fields,
        approved: true,
        kind: target.kind,
        integrationId: target.id,
        contactId: person.id,
        updatedAt: person.updated_at,
        requestId: key,
      })
      toast.success('Handoff · ' + result.status)
      done()
    } catch (e: any) {
      setError(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <Modal open title={'Review handoff · ' + target.name} onClose={close}>
      <form className="stack" onSubmit={create}>
        <label className="field">
          Find a contact
          <input
            type="search"
            value={q}
            onChange={(e) => {
              search(e.target.value)
              select('')
            }}
            maxLength={120}
            placeholder="Type a name or email"
          />
        </label>
        <ErrorBox error={people.error || templates.error || error} />
        {(people.loading || templates.loading) && <Loading />}
        {people.data?.length === 0 && <p className="muted">No matching unsuppressed contacts.</p>}
        {!!people.data?.length && (
          <label className="field">
            Contact
            <select required value={selected} onChange={(e) => select(e.target.value)}>
              <option value="">Choose a contact</option>
              {people.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.email || p.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {person && (
          <div key={person.id} className="stack">
            {target.kind === 'ownvero_sign' && (
              <>
                <p className="muted">
                  Creates a draft using this name and email. Review and send it in Ownvero Sign.
                </p>
                {choices?.length === 0 && <p>No single-signer templates available.</p>}
                <label className="field">
                  Single-signer template
                  <select required name="templateId" defaultValue="">
                    <option value="">Choose a template</option>
                    {choices?.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} · {t.roles[0]}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {target.kind === 'service' && (
              <>
                <label className="field">
                  Customer Service OS customer ID
                  <input required name="customer" placeholder="Existing customer UUID" />
                </label>
                <p className="muted">
                  Verify the customer in Customer Service OS. Only the customer ID, subject and summary will
                  be shared.
                </p>
              </>
            )}
            {target.kind === 'workforce' ? (
              <p className="muted">
                Run the CRM record check using the contact ID, email and company (
                {person.company || 'missing'}). The connector uses the Workforce test projection.
              </p>
            ) : (
              <label className="field">
                {target.kind === 'service' ? 'Case subject' : 'Draft title'}
                <input required name="title" maxLength={180} />
              </label>
            )}
            {target.kind === 'service' && (
              <label className="field">
                Case summary
                <textarea name="summary" maxLength={2000} required />
              </label>
            )}
            <label className="row">
              <input type="checkbox" required /> I verified the recipient and authorise this transfer.
            </label>
            <Button type="submit" disabled={busy}>
              {busy ? 'Queuing…' : 'Approve and queue'}
            </Button>
          </div>
        )}
      </form>
    </Modal>
  )
}

export function HandoffLog({ rows, reload }: { rows: Receipt[]; reload: () => void }) {
  const [busy, wait] = useState(false)
  const [receipt, show] = useState<{ row: Receipt; result: Result } | null>(null)
  async function check(row: Receipt, envelopeId?: string) {
    wait(true)
    try {
      const result = await api<Result>('integrations/check', { id: row.id, envelopeId })
      show({ row, result })
      reload()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      wait(false)
    }
  }
  async function review() {
    if (!receipt?.result.digest) return
    wait(true)
    try {
      await api('integrations/review', { id: receipt.row.id, digest: receipt.result.digest })
      show(null)
      reload()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      {rows.map((row) => (
        <div className="ov-rule" key={row.id}>
          <div>
            <strong>{row.name}</strong>
            <p className="muted">
              {new Date(row.created_at).toLocaleString()} · {row.remote_id || row.id}
            </p>
            {row.status === 'uncertain' && (
              <p>Check the remote system with this request ID before sending again.</p>
            )}
          </div>
          <Badge tone={row.status === 'uncertain' ? 'amber' : row.status === 'rejected' ? 'red' : 'gray'}>
            {row.remote_state || row.status}
            {row.reviewed ? ' · reviewed' : ''}
          </Badge>
          {row.kind === 'ownvero_sign' && row.status === 'uncertain' && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                const envelopeId = String(new FormData(e.currentTarget).get('envelopeId')).trim()
                if (envelopeId) void check(row, envelopeId)
              }}
            >
              <label className="field">
                Envelope ID from Ownvero Sign
                <input name="envelopeId" required />
              </label>
              <Button size="sm" variant="outline" disabled={busy} type="submit">
                Verify and link draft
              </Button>
            </form>
          )}
          {row.remote_id && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => check(row)}>
              Check status
            </Button>
          )}
        </div>
      ))}
      {receipt && (
        <Modal open title={receipt.row.name} onClose={() => show(null)}>
          <div className="stack">
            <p>Reported status · {receipt.result.status}</p>
            {receipt.result.commitments && (
              <p>
                Open commitments · {receipt.result.commitments.open} ({receipt.result.commitments.overdue}{' '}
                overdue)
              </p>
            )}
            {receipt.result.review && (
              <>
                <h3>{receipt.result.review.title}</h3>
                <p>{receipt.result.review.body}</p>
                <p className="muted">{receipt.result.review.evidence.join(' · ')}</p>
                {!receipt.result.reviewed && (
                  <Button disabled={busy} onClick={review}>
                    Mark result reviewed
                  </Button>
                )}
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
