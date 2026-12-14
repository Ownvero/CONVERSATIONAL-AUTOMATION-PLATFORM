'use client'
import { useState } from 'react'
import type { ThreadReview } from '../shared/ai'
import { Button, ErrorBox, Loading, useData } from './kit'

export function ConversationInsights({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const { data, loading, error, reload } = useData<ThreadReview>(open ? 'ai/insights' : '', {
    conversationId: id,
  })
  return (
    <details className="ib-rule" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Conversation insights</summary>
      {loading && <Loading />}
      {error && (
        <>
          <ErrorBox error={error} />
          <Button onClick={reload} variant="outline" size="sm">
            Retry
          </Button>
        </>
      )}
      {data && (
        <div className="stack">
          <small className="muted">
            Local rules reviewed {data.checked} recent messages. These are suggestions. Verify them against
            the conversation.
          </small>
          <strong>{data.recommendation}</strong>
          {data.insights.map((item) => (
            <div className="ib-rule" key={item.label}>
              <strong>
                {item.label} · {item.value}
              </strong>
              <div className="ib-pre">“{item.evidence}”</div>
              <small className="muted">
                {item.speaker} · {new Date(item.at).toLocaleString()}
              </small>
            </div>
          ))}
        </div>
      )}
    </details>
  )
}
