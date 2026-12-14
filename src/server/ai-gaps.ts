import type { GapReport } from '../shared/ai'
import { clean, terms } from './ai-knowledge'
import { escalation } from './ai-rules'
import type { Ctx } from './core'

// Rebuild from retained, public-to-the-customer messages on demand. There is no
// second copy of customer text to erase, and deleted conversations disappear.
export async function gapReport(c: Ctx): Promise<GapReport> {
  const recent = await c.q<{ id: string; body: string; channel: string; unanswered: boolean }>(
    `with recent as (
      select id,workspace_id,conversation_id,body,created_at from messages
      where workspace_id=$1 and direction='in' and status='received' and body<>''
      order by created_at desc,id desc limit 100
    )
    select m.id,m.body,i.channel,not exists (
      select 1 from messages r where r.workspace_id=m.workspace_id and r.conversation_id=m.conversation_id
      and r.direction='out' and r.status in ('sent','delivered','read','demo') and r.created_at>m.created_at
    ) as unanswered
    from recent m join conversations t on (t.workspace_id,t.id)=(m.workspace_id,m.conversation_id)
    join identities i on (i.workspace_id,i.id)=(t.workspace_id,t.identity_id)
    order by m.created_at desc,m.id desc`,
    [c.wid]
  )
  const groups = new Map<string, GapReport['gaps'][number] & { words: string[] }>()
  for (const row of recent) {
    const question = clean(row.body).replace(/\s+/g, ' ')
    if (
      !/[?？]/.test(question) ||
      question.length > 160 ||
      escalation(question) ||
      /@|https?:|www\.|(?:\d[ .()-]?){6}/i.test(question)
    )
      continue
    const words = terms(question).slice(0, 24)
    if (!words.length) continue
    const key = row.channel + ' ' + question.toLowerCase()
    const item = groups.get(key)
    if (item) {
      item.count++
      item.unanswered ||= row.unanswered
    } else groups.set(key, { question, channel: row.channel, unanswered: row.unanswered, count: 1, words })
  }
  // Use the same minimum overlap as direct answers. Check the whole library,
  // regardless of which agent is in use. Avoid a query per message.
  const gaps = await c.q<GapReport['gaps'][number]>(
    `select q.question,q.channel,q.unanswered,q.count
      from jsonb_to_recordset($2) as q(question text,channel text,unanswered boolean,count int,words text[])
      where not exists (select from ai_chunks k where k.workspace_id=$1 and k.terms && q.words and
        cardinality(array(select unnest(k.terms) intersect select unnest(q.words))) * 2 >= cardinality(q.words))
      order by q.unanswered desc,q.count desc,q.question,q.channel`,
    [c.wid, JSON.stringify([...groups.values()])]
  )
  return { sampled: recent.length, gaps }
}
