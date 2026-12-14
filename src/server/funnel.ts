import { z } from 'zod'
import type { Action } from './core'
import { channels } from '../shared/inbox'

const parameters = z.strictObject({
  days: z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90)]).default(14),
  channel: z.enum(channels).optional(),
  threshold: z.int().min(0).max(1000).default(50),
  outcome: z.enum(['calendar', 'stripe', 'either']).default('either'),
})

// One first observed entry per person in the period, before channel filtering.
// This prevents the same order being attributed to every channel a person used.
// Verify payment/booking facts against the original records, independently of
// conversion names, external IDs or values entered by an operator.
export const funnel: Action = {
  role: 'viewer',
  read: true,
  run: async (c, body) => {
    const { days, channel, threshold, outcome } = parameters.parse(body)
    const start = new Date()
    start.setUTCHours(0, 0, 0, 0)
    start.setUTCDate(start.getUTCDate() - days + 1)
    const [report] = await c.q(
      `
    with first_touch as (
      select distinct on(v.contact_id) v.contact_id, m.created_at entered, v.id thread, i.channel,
        coalesce(nullif(n.name,''),nullif(n.account,''),i.channel) account,i.connection_id,
        case when m.meta->>'adId' <> '' then 'Ad '||left(m.meta->>'adId',100)
         when m.meta->>'mediaId' <> '' then 'Post '||left(m.meta->>'mediaId',100)
         when m.meta->>'source' <> '' then 'Referral '||left(m.meta->>'source',100)
         else 'Direct' end as content
      from messages m join conversations v on v.id=m.conversation_id and m.workspace_id=v.workspace_id
      join identities i on i.id=v.identity_id and i.workspace_id=v.workspace_id
      left join connections n on n.id=i.connection_id and n.workspace_id=i.workspace_id
      where m.workspace_id=$1 and m.direction='in' and m.created_at between $2 and now()
      order by v.contact_id,m.created_at,m.id
    ), cohort as materialized (
      select f.*,p.score >= $4 as qualified, exists(
        select from messages reply where reply.workspace_id=$1 and reply.conversation_id=f.thread
        and reply.direction='out' and (reply.status in ('sent','delivered','read') or ($6 and reply.status='demo'))
        and reply.created_at between f.entered and now()
      ) as answered
      from first_touch f join contacts p on p.id=f.contact_id and p.workspace_id=$1
      where $3::text is null or f.channel=$3
    ), outcomes as materialized (
      select x.contact_id,x.id,x.evidence,x.created_at,x.campaign_id,o.currency,o.price
      from conversions x join cohort f using(contact_id)
      left join sales_orders o on o.workspace_id=x.workspace_id and o.id=x.id and o.contact_id=x.contact_id
        and o.status='paid' and o.live and o.settled_at is not null and x.evidence='stripe'
      left join sales_bookings b on b.workspace_id=x.workspace_id and b.id=x.id and b.contact_id=x.contact_id
        and not b.cancelled and x.evidence='calendar'
      where x.workspace_id=$1 and x.created_at between f.entered and least(now(),f.entered+interval '30 days')
        and ($5='either' or x.evidence=$5) and (o.id is not null or b.id is not null)
    ), journey as materialized (
      select f.*,x.first_outcome from cohort f left join
        (select contact_id,min(created_at) first_outcome from outcomes group by contact_id) x using(contact_id)
    ), sources as (
      select channel,connection_id,account,content,count(*)::int people,count(*) filter(where answered)::int answered,
       count(*) filter(where qualified)::int qualified,count(first_outcome)::int converted
      from journey group by 1,2,3,4 order by converted desc,people desc,channel,account,content limit 30
    ), revenue as (
      select currency,count(*)::int payments, sum(price)::numeric/100 as gross from outcomes
      where evidence='stripe' group by currency order by currency
    ), campaigns as (
      select k.name,x.campaign_id,count(distinct x.contact_id)::int as people,count(*)::int as outcomes
      from outcomes x join campaigns k on k.id=x.campaign_id and k.workspace_id=$1 and not k.test
      group by x.campaign_id,k.name order by outcomes desc limit 10
    )
    select count(*)::int entered,count(*) filter(where answered)::int answered,
      count(*) filter(where answered and qualified)::int qualified,
      count(first_outcome) filter(where answered and qualified)::int converted,
      count(first_outcome)::int verified,
      round((percentile_cont(.5) within group(order by extract(epoch from first_outcome-entered)))::numeric)::int median_seconds,
      coalesce((select json_agg(s) from sources s),'[]') sources,
      coalesce((select json_agg(r) from revenue r),'[]') revenue,
      coalesce((select json_agg(k) from campaigns k),'[]') campaigns
      from journey`,
      [c.wid, start, channel || null, threshold, outcome, c.demo]
    )
    const bottlenecks = await c.q(
      `select f.id,f.name,r.status,r.node_id,coalesce(nullif(r.error->>'code',''),r.pause_reason) reason,count(*)::int runs
      from flow_runs r join flows f on f.id=r.flow_id and f.workspace_id=r.workspace_id
      where r.workspace_id=$1 and r.created_at>=$2 and r.status in ('failed','waiting','paused')
      group by 1,2,3,4,5 order by runs desc, f.name limit 10`,
      [c.wid, start]
    )
    const usage = await c.q(
      `select provider,model,status,count(*)::int calls,sum(tokens)::bigint::text tokens
      from ai_usage where workspace_id=$1 and created_at>=$2 group by 1,2,3 order by sum(tokens) desc limit 20`,
      [c.wid, start]
    )
    return { ...report, bottlenecks, usage }
  },
}
