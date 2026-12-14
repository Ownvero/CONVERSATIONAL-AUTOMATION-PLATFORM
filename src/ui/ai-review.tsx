'use client'
import { useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import {
  agentChannels,
  channelIds,
  taskLabels,
  type Agent,
  type AgentChannel,
  type Evaluation,
  type GapReport,
} from '../shared/ai'
import { api, Badge, Button, ErrorBox, Loading, Modal, useData } from './kit'
import { failure } from './ai-dialogs'

export function Checks({ agent, close }: { agent: Agent; close: () => void }) {
  const { data, loading, error, reload } = useData<Evaluation[]>('ai/evaluate', { id: agent.id }, false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const [handoff, setHandoff] = useState(false)
  async function change(path: string, body: unknown, form?: HTMLFormElement) {
    setBusy(true)
    setIssue('')
    try {
      await api(path, body)
      form?.reset()
      if (form) setHandoff(false)
      reload()
    } catch (error) {
      setIssue(failure(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      wide
      title={'Checks for ' + agent.name}
      onClose={close}
      description="Compare exact replies and handoffs using the current knowledge and local rules. No model calls or messages."
    >
      <div className="stack ai-form">
        <form
          className="ai-group stack"
          onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            const fields = new FormData(form)
            void change(
              'ai/save-case',
              {
                agentId: agent.id,
                task: fields.get('task'),
                channel: fields.get('channel'),
                prompt: fields.get('prompt'),
                expected: handoff ? null : fields.get('expected'),
              },
              form
            )
          }}
        >
          <div className="ai-two">
            <label className="field">
              Task to test
              <select name="task">
                {agent.tasks.map((t) => (
                  <option key={t} value={t}>
                    {taskLabels[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Test channel
              <select name="channel" defaultValue={agent.channels?.[0] || 'instagram'}>
                {channelIds.map((k) => (
                  <option key={k} value={k}>
                    {agentChannels[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            Example message
            <textarea
              required
              name="prompt"
              rows={2}
              maxLength={1000}
              placeholder="Do you offer gift wrapping?"
            />
          </label>
          <label className="row ai-check">
            <input type="checkbox" checked={handoff} onChange={(e) => setHandoff(e.target.checked)} />
            Expect human review
          </label>
          {!handoff && (
            <label className="field">
              Expected result
              <textarea
                required
                name="expected"
                rows={2}
                maxLength={1000}
                placeholder="Enter the exact response or classification"
              />
            </label>
          )}
          <small className="muted">
            Editors can see these examples. Use fictional data. Save up to 25 checks per agent.
          </small>
          <Button type="submit" disabled={busy || (data?.length || 0) >= 25}>
            Save and check
          </Button>
        </form>
        <ErrorBox error={issue || error} />
        {loading && <Loading />}
        <div className="row ai-between ai-wrap">
          <strong aria-live="polite">
            {data?.length
              ? data.filter((item) => item.passed).length + ' of ' + data.length + ' passed'
              : 'No checks saved'}
          </strong>
          <Button variant="outline" size="sm" disabled={busy || loading} onClick={reload}>
            <RefreshCw size={14} />
            Run again
          </Button>
        </div>
        {data?.map((item) => (
          <div key={item.id} className="stack ai-group">
            <div className="row ai-between ai-wrap">
              <span>
                {taskLabels[item.task]} · {agentChannels[item.channel]}
              </span>
              <div className="row">
                <Badge tone={item.passed ? 'green' : 'amber'}>{item.passed ? 'Passed' : 'Failed'}</Badge>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={'Remove check for ' + item.prompt}
                  disabled={busy}
                  onClick={() => void change('ai/delete-case', { id: item.id })}
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            </div>
            <strong>{item.prompt}</strong>
            <div className="ai-pre">Expected · {item.expected ?? 'Human review'}</div>
            <div className="ai-pre">
              Actual · {item.actual.handoff && 'Human review · '}
              {item.actual.text}
            </div>
            {item.actual.sources.map((s) => (
              <small key={s.id} className="muted">
                {s.title} · v{s.revision}
              </small>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  )
}

export function KnowledgeGaps({ close, draft }: { close: () => void; draft: (question: string) => void }) {
  const { data, error, loading, reload } = useData<GapReport>('ai/gaps', {}, false)
  return (
    <Modal
      open
      wide
      title="Knowledge gaps"
      onClose={close}
      description="Short questions without a strong match in the library. We screen for common sensitive details. Check every example before writing a public FAQ."
    >
      <div className="stack ai-form">
        <ErrorBox error={error} />
        {loading && <Loading />}
        <div className="row ai-between ai-wrap">
          <strong>
            {data && data.gaps.length + ' topics in ' + data.sampled + ' recent incoming messages'}
          </strong>
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw size={14} />
            Refresh
          </Button>
        </div>
        {data && (
          <small className="muted">
            We check up to 100 messages. Unanswered means at least one example has no later successful
            outgoing message in that thread.
          </small>
        )}
        {data?.gaps.map((g) => (
          <div key={g.channel + g.question} className="stack ai-group">
            <strong>{g.question}</strong>
            <div className="row ai-wrap ai-between">
              <div className="row ai-wrap">
                <span>
                  {agentChannels[g.channel as AgentChannel] || g.channel} · {g.count}{' '}
                  {g.count === 1 ? 'question' : 'questions'}
                </span>
                {g.unanswered && <Badge tone="amber">Unanswered</Badge>}
              </div>
              <Button variant="outline" size="sm" onClick={() => draft(g.question)}>
                Draft FAQ
              </Button>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}
