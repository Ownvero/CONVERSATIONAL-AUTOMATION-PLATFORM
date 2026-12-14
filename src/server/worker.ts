import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { pool, tenant, type Ctx } from './core'
import { dispatch, dispatchPublic, deadDelivery, type DeliveryLease } from './deliveries'
import { cleanupFiles } from './inbox-files'
export async function runJob(c: Ctx, kind: string, b: any) {
  if (kind === 'sales.checkout') return (await import('./sales-stripe')).handleCheckout(c, b)
  if (kind.startsWith('flow.')) return (await import('./engine')).handleJob(c, kind, b)
  if (kind.startsWith('crm.')) return (await import('./crm')).handleJob(c, kind, b)
  if (kind.startsWith('channels.')) return (await import('./channels')).handleJob(c, kind, b)
  if (kind === 'integration') return (await import('./integrations')).deliverEvent(c, b)
  if (kind === 'maintenance') {
    await cleanupFiles(c)
    await c.q('delete from workspace_invites where expires_at<now()')
    await c.q('delete from channel_oauth where expires_at<now()')
    await c.q("delete from private_replies where created_at<now()-interval '10 days'")
    await c.q("delete from rate_slots where next_at<now()-interval '1 day'")
    await c.q("delete from jobs where status='done' and created_at<now()-interval '30 days'")
    const days = Number(
      (await c.q('select settings from workspaces where id=$1', [c.wid]))[0].settings.retention
    )
    if (Number.isInteger(days) && days > 0) {
      await (await import('./engine')).retire(c, days)
      await c.q(
        "update channel_events set payload='' where payload<>'' and created_at<now()-$1::int*interval '1 day'",
        [days]
      )
      await c.q(
        "delete from messages where status not in ('queued','sending','uncertain') and created_at<now()-$1::int*interval '1 day'",
        [days]
      )
    }
    return
  }
  throw Error('Unknown job kind')
}
function backoff(attempts: number) {
  const base = Math.min(3600, 2 ** attempts * 5)
  return Math.min(3600, base + Math.floor(Math.random() * base * 0.2))
}
export async function tick(onlyWorkspace?: string) {
  // Fair workspace allocation: when claiming globally across tenants, prioritize
  // workspaces with the fewest active working jobs so one high-volume workspace
  // cannot starve smaller workspaces under backpressure.
  const [job] = (
    await pool.query(
      onlyWorkspace
        ? `update jobs set lease=gen_random_uuid(),status='working',attempts=attempts+1,due_at=now()+interval '180 seconds'
 where id=(select id from jobs where status in ('pending','working') and due_at<=now() and workspace_id=$1 order by due_at,id for update skip locked limit 1)
 returning *`
        : `update jobs set lease=gen_random_uuid(),status='working',attempts=attempts+1,due_at=now()+interval '180 seconds'
 where id=(
   select j.id from jobs j
   where j.status in ('pending','working') and j.due_at<=now()
   order by (select count(*) from jobs w where w.workspace_id=j.workspace_id and w.status='working' and w.due_at>now()), j.due_at, j.id
   for update skip locked limit 1
 )
 returning *`,
      onlyWorkspace ? [onlyWorkspace] : []
    )
  ).rows
  if (!job) return false
  const { id, lease, kind, payload, workspace_id: wid, attempts } = job
  const claim: DeliveryLease = {
    lock: async (c) =>
      (
        await c.q(
          "select id from jobs where id=$1 and lease=$2 and status='working' and due_at>clock_timestamp() for update",
          [id, lease]
        )
      ).length > 0,
    finish: async (c, schedule) => {
      if (schedule === 'retry') {
        await c.q(
          `update jobs set status='pending',due_at=clock_timestamp()+$2::int*interval '1 second',
            lease=null,last_error='PROVIDER_RETRY' where id=$1 and lease=$3`,
          [id, backoff(attempts), lease]
        )
      } else if (schedule) {
        await c.q(
          "update jobs set status='pending',attempts=attempts-1,due_at=$2,lease=null where id=$1 and lease=$3",
          [id, schedule, lease]
        )
      } else
        await c.q(
          "update jobs set status='done',lease=null,last_error='',payload='{}' where id=$1 and lease=$2",
          [id, lease]
        )
    },
  }
  try {
    if (kind === 'send') await dispatch(wid, payload.messageId, attempts, undefined, claim)
    else if (kind === 'instagram.public') await dispatchPublic(wid, payload.messageId, claim)
    else
      await tenant(wid, async (c) => {
        if (!(await claim.lock(c))) return
        const processed = await runJob(c, kind, payload)
        await claim.finish(c, processed instanceof Date ? processed : undefined)
      })
  } catch (e: any) {
    const code = typeof e?.code === 'string' && /^[0-9A-Z_]{3,32}$/.test(e.code) ? e.code : 'JOB_ERROR'
    console.error(JSON.stringify({ job: id, kind, attempts, code }))
    await tenant(wid, async (c) => {
      // A contended row or restarting database isn't a provider rejection.
      // Preserve the job's attempt budget and add jitter to avoid a retry herd.
      const transient = [
        '40001',
        '40P01',
        '55P03',
        '53300',
        '57P01',
        '57P02',
        '57P03',
        '08003',
        '08006',
      ].includes(code)
      const dead = !transient && attempts >= 5
      const [row] = await c.q(
        `update jobs set status=$3,due_at=clock_timestamp()+$4::int*interval '1 second',last_error=$5,lease=null,attempts=attempts-$6::int
          where id=$1 and lease=$2 returning id`,
        [id, lease, dead ? 'dead' : 'pending', backoff(attempts), code, transient ? 1 : 0]
      )
      if (dead && row) {
        if (kind === 'flow.step' || kind === 'flow.http') await (await import('./engine')).dead(c, payload)
        if (kind === 'send' || kind === 'instagram.public')
          await deadDelivery(c, payload.messageId, kind === 'instagram.public')
        await c.emit('outbox.dead', { id, kind, code })
      }
    })
  }
  return true
}
async function maintenance() {
  await pool.query(
    `insert into heartbeats(name) values('worker') on conflict(name) do update set last_at=now()`
  )
  await pool.query('delete from sessions where expires_at<now()')
  await pool.query(
    `insert into jobs(workspace_id,kind,payload,key) select id,'maintenance','{}','clean:'||date_trunc('hour',now())::text from workspaces on conflict do nothing`
  )
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let stop = false
  for (const event of ['SIGTERM', 'SIGINT'])
    process.on(event, () => {
      stop = true
    })
  // Retry a failed cold start as well as a later database interruption.
  // At most one maintenance pass may be running per worker process.
  let timer: ReturnType<typeof setTimeout> | undefined
  async function heartbeat() {
    let interval = 30000
    try {
      await maintenance()
    } catch {
      console.error('Maintenance unavailable')
      interval = 5000
    }
    if (!stop) timer = setTimeout(heartbeat, interval)
  }
  await heartbeat()
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (!stop) {
        try {
          if (!(await tick())) await sleep(350)
        } catch {
          console.error('Worker retrying database')
          await sleep(2000)
        }
      }
    })
  )
  clearTimeout(timer)
  await pool.end()
}
