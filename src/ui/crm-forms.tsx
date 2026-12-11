'use client'
import { useState } from 'react'
import { ClipboardList, Copy, ExternalLink, Plus, QrCode, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, useData } from './kit'
import { useAccess, useTask, useDebounce } from './crm-common'
import { capture, type Capture } from '../shared/crm'

function FormBuilder({ close, saved }: { close: () => void; saved: () => void }) {
  const [v, set] = useState<Capture>({
    name: '',
    description: '',
    tag: '',
    threshold: 50,
    consent: '',
    embedOrigin: '',
    questions: [],
  })
  const { busy, run } = useTask()
  const [error, setError] = useState('')
  function change(i: number, q: Capture['questions'][number]) {
    set({ ...v, questions: v.questions.map((x, j) => (i === j ? q : x)) })
  }
  const submit = () =>
    run(async () => {
      const result = capture.safeParse(v)
      if (!result.success) {
        setError(result.error.issues[0].path.join(' · ') + ' · ' + result.error.issues[0].message)
        return
      }
      await api('forms/create', result.data)
      saved()
      close()
      toast.success('Form published')
    })
  return (
    <Modal
      open
      onClose={close}
      wide
      title="Create signup form"
      description="Visitors answer one question at a time, then leave their name and email."
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="crm-grid">
          <label className="field">
            Form title
            <input
              required
              value={v.name}
              onChange={(e) => set({ ...v, name: e.target.value })}
              maxLength={120}
            />
          </label>
          <label className="field">
            Add a tag
            <input
              value={v.tag}
              onChange={(e) => set({ ...v, tag: e.target.value })}
              placeholder="Early access"
            />
          </label>
          <label className="field crm-wide">
            Introduction
            <textarea
              value={v.description}
              onChange={(e) => set({ ...v, description: e.target.value })}
              rows={2}
            />
          </label>
        </div>
        {v.questions.map((q, i) => (
          <div className="crm-step stack" key={i}>
            <div className="crm-heading">
              <h3>Question {i + 1}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => set({ ...v, questions: v.questions.filter((_, j) => i !== j) })}
              >
                Remove question
              </Button>
            </div>
            <div className="crm-grid">
              <label className="field">
                Prompt
                <input
                  required
                  placeholder="When do you plan to start?"
                  value={q.label}
                  onChange={(e) => change(i, { ...q, label: e.target.value })}
                />
              </label>
              <label className="field">
                Save answer to field
                <input
                  required
                  value={q.field}
                  onChange={(e) => change(i, { ...q, field: e.target.value })}
                  placeholder="timeline"
                />
              </label>
            </div>
            {q.options.map((o, k) => (
              <div className="crm-fields" key={k}>
                <label className="field">
                  Answer {k + 1}
                  <input
                    required
                    value={o.answer}
                    onChange={(e) =>
                      change(i, {
                        ...q,
                        options: q.options.map((x, j) => (j === k ? { ...o, answer: e.target.value } : x)),
                      })
                    }
                  />
                </label>
                <label className="field">
                  Points
                  <input
                    type="number"
                    min={-500}
                    max={500}
                    value={o.points}
                    onChange={(e) =>
                      change(i, {
                        ...q,
                        options: q.options.map((x, j) =>
                          j === k ? { ...o, points: Number(e.target.value) } : x
                        ),
                      })
                    }
                  />
                </label>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={'Remove answer ' + (k + 1)}
                  disabled={q.options.length <= 2}
                  onClick={() => change(i, { ...q, options: q.options.filter((_, j) => k !== j) })}
                >
                  <Trash2 size={16} />
                </Button>
              </div>
            ))}
            {q.options.length < 10 && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => change(i, { ...q, options: [...q.options, { answer: '', points: 0 }] })}
                >
                  Add answer
                </Button>
              </div>
            )}
          </div>
        ))}
        <div className="crm-heading">
          <Button
            variant="outline"
            disabled={v.questions.length >= 10}
            onClick={() =>
              set({
                ...v,
                questions: [
                  ...v.questions,
                  {
                    label: '',
                    field: '',
                    options: [
                      { answer: '', points: 0 },
                      { answer: '', points: 50 },
                    ],
                  },
                ],
              })
            }
          >
            <Plus size={15} />
            Add question
          </Button>
          {v.questions.length > 0 && (
            <label className="field">
              Qualify at this score
              <input
                type="number"
                min={1}
                max={5000}
                value={v.threshold}
                onChange={(e) => set({ ...v, threshold: Number(e.target.value) })}
              />
            </label>
          )}
        </div>
        <label className="field">
          Optional email consent request
          <textarea
            rows={2}
            value={v.consent}
            onChange={(e) => set({ ...v, consent: e.target.value })}
            placeholder="I agree to receive workshop updates by email."
          />
        </label>
        <p className="crm-muted">
          Leave this blank to omit the checkbox. Verify email ownership and permission before linking an
          identity and granting consent.
        </p>
        <label className="field">
          Website allowed to embed this form
          <input
            type="url"
            value={v.embedOrigin}
            onChange={(e) => set({ ...v, embedOrigin: e.target.value })}
            placeholder="https://example.com"
          />
        </label>
        <div className="crm-note">
          Published questions and consent wording stay fixed so you can review exactly what each person saw.
          Close the form to stop new entries.
        </div>
        {error && <ErrorBox error={error} />}
        <div className="crm-footer">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button disabled={busy} type="submit">
            Publish form
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function ShareForm({ form, close }: { form: any; close: () => void }) {
  const [ref, set] = useState('')
  const code = useDebounce(ref)
  const { data, loading, error } = useData('forms/link', { id: form.id, ref: code })
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Copied')
    } catch {
      toast.error('Select the text and copy it manually')
    }
  }
  return (
    <Modal open title={form.name} description="Share this link or display a QR code." onClose={close}>
      <div className="stack">
        <label className="field">
          Form ID for automation triggers
          <input value={form.id} readOnly onFocus={(e) => e.target.select()} />
        </label>
        <label className="field">
          Referral code
          <input
            value={ref}
            maxLength={64}
            placeholder="workshop-nyc"
            onChange={(e) => set(e.target.value.replace(/[^\w-]/g, ''))}
          />
        </label>
        {error ? (
          <ErrorBox error={error} />
        ) : loading || ref !== code || !data ? (
          <Loading />
        ) : (
          <>
            <img alt="Signup form QR code" className="crm-qr" src={data.qr} />
            <label className="field">
              Public link
              <input readOnly value={data.url} onFocus={(e) => e.target.select()} />
            </label>
            <div className="crm-actions">
              <Button size="sm" onClick={() => copy(data.url)}>
                <Copy size={15} />
                Copy link
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => window.open(data.url, '_blank', 'noopener,noreferrer')}
              >
                <ExternalLink size={14} />
                Open form
              </Button>
              <a href={data.qr} download="signup.png" className="crm-link">
                <QrCode size={16} />
                Download QR
              </a>
            </div>
            {data.embed ? (
              <>
                <label className="field">
                  Embed on {form.embed_origin}
                  <textarea readOnly rows={4} value={data.embed} onFocus={(e) => e.target.select()} />
                </label>
                <Button variant="outline" onClick={() => copy(data.embed)}>
                  Copy embed code
                </Button>
              </>
            ) : (
              <span className="crm-muted">No external website was enabled for this form.</span>
            )}
          </>
        )}
        {form.referrals && (
          <div className="crm-box">
            <strong>Submissions by referral</strong>
            {Object.entries(form.referrals).map(([ref, n]) => (
              <div key={ref} className="crm-heading">
                <span>{ref}</span>
                <strong>{String(n)}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function Forms() {
  const { edit } = useAccess()
  const { busy, run } = useTask()
  const { data, error, loading, reload } = useData('forms/list')
  const [create, setCreate] = useState(false)
  const [share, setShare] = useState<any>()
  const add = edit ? (
    <Button onClick={() => setCreate(true)}>
      <Plus size={16} />
      New form
    </Button>
  ) : undefined
  return (
    <div className="stack">
      <div className="crm-heading">
        <div>
          <h2>Signup forms</h2>
          <span className="crm-muted">Capture leads, score answers and track referrals.</span>
        </div>
        {add}
      </div>
      {error ? (
        <ErrorBox error={error} />
      ) : !data && loading ? (
        <Loading />
      ) : !data?.length ? (
        <Empty
          title="No forms yet"
          description="Publish a form to start collecting leads from links, QR codes or your own site."
        />
      ) : (
        <div className="crm-forms">
          {data.map((f: any) => (
            <div className="card stack crm-form" key={f.id}>
              <div className="crm-heading">
                <div className="crm-icon">
                  <ClipboardList size={20} />
                </div>
                <Badge tone={f.active ? 'green' : 'gray'}>{f.active ? 'Live' : 'Closed'}</Badge>
              </div>
              <div>
                <h3>{f.name}</h3>
                <p className="crm-muted">{f.questions.length} questions · Name and email</p>
              </div>
              <div className="crm-data crm-numbers">
                <div>
                  <span>Views</span>
                  <strong>{f.views}</strong>
                </div>
                <div>
                  <span>Submissions</span>
                  <strong>{f.submissions}</strong>
                </div>
                <div>
                  <span>Opt-in requests</span>
                  <strong>{f.requested}</strong>
                </div>
              </div>
              <div className="crm-actions">
                {f.active && (
                  <Button variant="outline" size="sm" onClick={() => setShare(f)}>
                    <QrCode size={15} />
                    Share form
                  </Button>
                )}
                {edit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('forms/toggle', { id: f.id, active: !f.active })
                        reload()
                        toast.success(f.active ? 'Form closed' : 'Form reopened')
                      })
                    }
                  >
                    {f.active ? 'Close form' : 'Reopen form'}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {create && <FormBuilder close={() => setCreate(false)} saved={reload} />}
      {share && <ShareForm form={share} close={() => setShare(null)} />}
    </div>
  )
}
