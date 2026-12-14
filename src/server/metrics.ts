import { funnel } from './funnel'
import { instagramOverview } from './overview'
import { searchAction } from './search'
import { z } from 'zod'
import { type Action, fail, hash } from './core'
export const actions: Record<string, Action> = {
  'dashboard/funnel': funnel,
  'dashboard/overview': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const days = z
        .union([z.literal(7), z.literal(14), z.literal(30), z.literal(90)])
        .default(14)
        .parse(b.days)
      // All buckets share the same UTC date boundary, including empty days.
      const start = new Date()
      start.setUTCHours(0, 0, 0, 0)
      start.setUTCDate(start.getUTCDate() - days + 1)
      const since = new Date(start.getTime() - days * 86400000)
      const series = await c.q(
        `with dates as (select generate_series($1::date,current_date,'1 day'::interval)::date d),
   msg as (select created_at::date d,count(*) filter(where direction='in')::int incoming,
   count(*) filter(where direction='out' and status in ('sent','delivered','read','demo'))::int outgoing,
   count(distinct conversation_id) filter(where direction='in')::int conversations from messages where created_at>=$1 group by 1),
   people as (select created_at::date d,count(*)::int contacts from contacts where created_at>=$1 group by 1),
   runs as (select created_at::date d,count(*)::int runs,count(*) filter(where status='completed')::int completed from flow_runs where created_at>=$1 group by 1),
   leads as (select created_at::date d,count(*)::int conversions from conversions where created_at>=$1 group by 1)
   select to_char(d,'YYYY-MM-DD') as day,coalesce(incoming,0) incoming,coalesce(outgoing,0) outgoing,coalesce(contacts,0) contacts,coalesce(conversations,0) conversations,
   coalesce(runs,0) runs,coalesce(completed,0) completed,coalesce(conversions,0) conversions from dates left join msg using(d) left join people using(d) left join runs using(d) left join leads using(d) order by d`,
        [since]
      )
      const channels = await c.q(
        `select i.channel,count(*)::int count from messages m join conversations v on v.id=m.conversation_id join identities i on i.id=v.identity_id
    where m.created_at>=$1 and m.direction<>'note' and m.status in ('received','sent','delivered','read','demo') group by i.channel order by count desc`,
        [start]
      )
      const flows = await c.q(
        `select f.id,f.name,f.status,f.draft#>>'{nodes,0,data,channel}' channel,count(r.id)::int runs,
    count(*) filter(where r.status='completed')::int completed from flows f left join flow_runs r on r.flow_id=f.id and r.created_at>=$1
    group by f.id order by runs desc, f.updated_at desc limit 5`,
        [start]
      )
      const recent = await c.q(
        `select v.id,p.name,i.channel,m.body,m.created_at,v.unread from conversations v join contacts p on p.id=v.contact_id join identities i on i.id=v.identity_id
   cross join lateral (select body,created_at from messages where conversation_id=v.id and workspace_id=$1 and direction='in' order by created_at desc limit 1) m
   order by m.created_at desc limit 5`,
        [c.wid]
      )
      const [totals] = await c.q(
        `select (select count(*)::int from conversations where unread>0) unread,(select count(*)::int from contacts) total,
   (select count(*)::int from conversations where status='open') open, (select count(*)::int from connections where status='connected') connected,
   (select count(*)::int from flows where status='live') live,(select round(avg(extract(epoch from first_reply_at-created_at)))::int from conversations where first_reply_at>=created_at and created_at>=$1) response,
   (select count(*)::int from messages where status in ('failed','blocked','uncertain') and created_at>=$1) issues`,
        [start]
      )
      const conversions = await c.q(
        `select source,name,currency,count(*)::int count,sum(value) value from conversions where created_at>=$1 group by 1,2,3 order by 4 desc limit 50`,
        [start]
      )
      const instagram = await instagramOverview(c, start)
      return { days, series, channels, flows, recent, totals, conversions, instagram }
    },
  },
  'dashboard/feed': {
    role: 'viewer',
    read: true,
    run: async (c) => {
      const [summary] = await c.q(
        `select count(*) filter(where unread>0 and status='open')::int unread from conversations`
      )
      const items = await c.q(
        `select id,topic,payload,created_at from events where topic in ('message.received','outbox.dead','campaign.completed','flow.published','contact.created','message.uncertain','message.failed','contact.suppressed','conversion.created','message.blocked') order by created_at desc limit 20`
      )
      return { items, ...summary }
    },
  },
  'dashboard/search': searchAction,
  'ops/list': {
    role: 'admin',
    read: true,
    run: async (c) => ({
      counts: await c.q(`select status,count(*)::int count from jobs group by status`),
      pressure: (
        await c.q(
          `select count(*) filter(where status='pending')::int ready,
          count(*) filter(where status='working')::int expired,
          coalesce(floor(extract(epoch from now()-min(due_at))),0)::int lag
          from jobs where workspace_id=$1 and status in ('pending','working') and due_at<=now()`,
          [c.wid]
        )
      )[0],
      requests: (
        await c.q(
          `select d.id,d.created_at,d.run_id,d.seq,f.name from flow_dispatches d
          join flow_runs r on r.id=d.run_id and r.workspace_id=d.workspace_id
          join flows f on f.id=r.flow_id and f.workspace_id=r.workspace_id
          where d.workspace_id=$1 and d.status in ('uncertain','sending') and d.outcome is null
            and r.status in ('failed','cancelled','completed')
          order by d.created_at,d.id limit 50`,
          [c.wid]
        )
      ).map((row) => ({ ...row, key: hash(row.run_id + ':' + row.seq) })),
      failed: await c.q(
        "select id,kind,attempts,created_at,last_error from jobs where status='dead' order by created_at desc limit 50"
      ),
      uncertain: await c.q(
        "select id,created_at,conversation_id from messages where status='uncertain' order by created_at desc limit 50"
      ),
    }),
  },
  'ops/reconcile-http': {
    role: 'admin',
    run: async (c, b) => {
      const input = z
        .strictObject({
          id: z.uuid(),
          status: z.enum(['applied', 'not_applied']),
          reference: z.string().trim().min(1).max(300),
        })
        .parse(b)
      const [row] = await c.q(
        `update flow_dispatches d set reviewed_at=clock_timestamp(),reviewed_by=$2,
          review_reference=$3,outcome=$4
          from flow_runs r where d.id=$1 and d.workspace_id=$5 and d.status in ('sending','uncertain')
          and d.outcome is null and d.run_id=r.id and r.workspace_id=d.workspace_id
          and r.status in ('failed','cancelled','completed') returning d.id,d.run_id`,
        [input.id, c.uid, input.reference, input.status, c.wid]
      )
      if (!row) fail('Request unavailable, still active or already reviewed.', 409)
      await c.emit('audit.flow.reconciled', { id: row.id, runId: row.run_id, outcome: input.status })
      return row
    },
  },
  'ops/reconcile': {
    role: 'admin',
    run: async (c, b) => {
      const s = z
        .object({
          id: z.uuid(),
          status: z.enum(['sent', 'failed']),
          reference: z.string().trim().min(1).max(300),
        })
        .parse(b)
      if (
        s.status === 'sent' &&
        (await c.q("select 1 from instagram_activity where message_id=$1 and status='uncertain'", [s.id]))
          .length
      )
        fail('Only a confirmed Instagram response can mark this message as sent.', 409)
      const [row] = await c.q(
        "update messages set status=$2,provider_id=case when $2='sent' then $3 else provider_id end,meta=meta||jsonb_build_object('reconciled',true,'reference',$3::text) where id=$1 and status='uncertain' returning id",
        [s.id, s.status, s.reference]
      )
      if (!row) fail('Message has already been reviewed.', 409)
      await c.emit('message.reconciled', { id: s.id, status: s.status })
      return row
    },
  },
  'ops/retry': {
    role: 'admin',
    run: async (c, b) => {
      const [row] = await c.q(
        `update jobs set attempts=0,status='pending',due_at=now() where id=$1 and status='dead' and kind not in ('send','instagram.public','flow.step','flow.http') returning id`,
        [z.uuid().parse(b.id)]
      )
      if (!row) fail('Use the conversation or automation history to review this action.')
      return row
    },
  },
}
