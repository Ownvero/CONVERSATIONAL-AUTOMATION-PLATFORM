import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { pool, tenant, type Ctx } from './core'
import { dispatch, dispatchPublic } from './deliveries'
import { cleanupFiles } from './inbox-files'
export async function runJob(c: Ctx, kind: string, b: any) {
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
export async function tick(onlyWorkspace?: string) {
  const [job] = (
    await pool.query(
      `update jobs set lease=gen_random_uuid(),status='working',attempts=attempts+1,due_at=now()+interval '180 seconds'
 where id=(select id from jobs where status in ('pending','working') and due_at<=now() and ($1::uuid is null or workspace_id=$1) order by due_at,id for update skip locked limit 1)
 returning *`,
      [onlyWorkspace || null]
    )
  ).rows
  if (!job) return false
  const { id, lease, kind, payload, workspace_id: wid, attempts } = job
  try {
    const defer =
      kind === 'send'
        ? await dispatch(wid, payload.messageId, attempts)
        : kind === 'instagram.public'
          ? await dispatchPublic(wid, payload.messageId)
          : undefined
    await tenant(wid, async (c) => {
      if (!(await c.q('select id from jobs where id=$1 and lease=$2 for update', [id, lease])).length) return
      const processed =
        kind !== 'send' && kind !== 'instagram.public' ? await runJob(c, kind, payload) : undefined
      const scheduled = processed instanceof Date ? processed : defer
      if (scheduled)
        await c.q("update jobs set status='pending',attempts=attempts-1,due_at=$2,lease=null where id=$1", [
          id,
          scheduled,
        ])
      else await c.q("update jobs set status='done',lease=null,last_error='',payload='{}' where id=$1", [id])
    })
  } catch (e: any) {
    const code = /^[0-9A-Z_]{3,32}$/.test(e.code) ? e.code : 'JOB_ERROR'
    console.error(JSON.stringify({ job: id, kind, attempts, code }))
    await tenant(wid, async (c) => {
      const dead = attempts >= 5
      const [row] = await c.q(
        `update jobs set status=$3,due_at=now()+$4::int*interval '1 second',last_error=$5,lease=null where id=$1 and lease=$2 returning id`,
        [id, lease, dead ? 'dead' : 'pending', Math.min(3600, 2 ** attempts * 5), code]
      )
      if (dead && row) {
        if (kind === 'flow.step' || kind === 'flow.http') await (await import('./engine')).dead(c, payload)
        if (kind === 'send')
          await c.q(
            `update messages set status=case when status='sending' then 'uncertain' else 'failed' end where id=$1 and status in ('sending','queued')`,
            [payload.messageId]
          )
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
  await maintenance()
  const timer = setInterval(() => maintenance().catch(() => console.error('Maintenance unavailable')), 30000)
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
  clearInterval(timer)
  await pool.end()
}
