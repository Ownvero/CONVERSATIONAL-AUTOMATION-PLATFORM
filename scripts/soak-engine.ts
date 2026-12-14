/**
 * Isolated real PostgreSQL endurance runner. Use a migrated disposable test DB
 * and no other workers. Stdout is JSON Lines, one record per minute plus the
 * start and final result. Keep the output outside the repository.
 *
 * node --import tsx scripts/soak-engine.ts smoke
 * node --import tsx scripts/soak-engine.ts 24h > /tmp/ownvero-24h.jsonl
 * node --import tsx scripts/soak-engine.ts 7d  > /tmp/ownvero-7d.jsonl
 *
 * One tenant and one process for the whole duration. Four distinct inbound
 * events plus one duplicate per burst, four concurrent local worker loops.
 * Never contacts a messaging or inference provider. Checks every drain.
 * Time spent provisioning and removing the fixture is excluded.
 */
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { id, pool, tenant } from '../src/server/core'
import { actions } from '../src/server/engine'
import { inbound } from '../src/server/inbox'
import { tick } from '../src/server/worker'
import type { Graph } from '../src/shared/graph'
import { fixture } from '../test/support'

const modes = { smoke: 15, '10m': 600, '24h': 86400, '7d': 604800 }
const mode = process.argv[2]
assert(Object.hasOwn(modes, mode), 'Choose smoke, 10m, 24h or 7d')
assert(process.env.DATABASE_URL, 'Use DATABASE_URL for a disposable PostgreSQL database')
const duration = modes[mode as keyof typeof modes]
const intervalMs = mode === 'smoke' || mode === '10m' ? 1000 : 10000
const burst = 4
const workers = 4
const identities = 80
const graph: Graph = {
  nodes: [
    { id: 'in', type: 'trigger', data: { event: 'message', channel: 'webchat' }, position: { x: 0, y: 0 } },
    { id: 'label', type: 'tag', data: { tag: 'Web enquiry' }, position: { x: 0, y: 180 } },
    { id: 'score', type: 'score', data: { amount: 1 }, position: { x: 0, y: 360 } },
    { id: 'out', type: 'message', data: { text: 'Thank you, {{name}}' }, position: { x: 0, y: 540 } },
  ],
  edges: [
    { id: 'a', source: 'in', target: 'label' },
    { id: 'b', source: 'label', target: 'score' },
    { id: 'c', source: 'score', target: 'out' },
  ],
}
const stop = new AbortController()
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort())
const log = (record: object) => console.log(JSON.stringify({ time: new Date().toISOString(), ...record }))
function p95(values: number[]) {
  const sorted = values.sort((a, b) => a - b)
  return values.length ? +sorted[Math.ceil(values.length * 0.95) - 1].toFixed(1) : null
}
const lag = monitorEventLoopDelay({ resolution: 20 })
try {
  let result: Record<string, unknown> | undefined
  await fixture(async (wid, uid) => {
    await pool.query('update workspaces set demo=true where id=$1', [wid])
    const { connectionId, postgres } = await tenant(wid, async (c) => {
      assert(c.demo)
      c.uid = uid
      const [account] = await c.q(
        "insert into connections(channel,status,account) values('webchat','connected','soak') returning id"
      )
      const flow = await actions['flows/save'].run(c, { name: 'Soak intake', draft: graph })
      await actions['flows/publish'].run(c, { id: flow.id, revision: flow.revision })
      return { connectionId: account.id, postgres: (await c.q('show server_version'))[0].server_version }
    })
    log({
      event: 'start',
      mode,
      requested_seconds: duration,
      node: process.version,
      postgres,
      cpus: availableParallelism(),
      workers,
      burst,
      interval_ms: intervalMs,
      identities,
      workspace_id: wid,
    })
    let total = 0,
      duplicates = 0,
      slowBursts = 0
    const ack: number[] = []
    const drain: number[] = []
    const start = performance.now()
    let last = start,
      baseline = process.cpuUsage()
    lag.enable()
    async function sample() {
      const [{ database_bytes, ready, expired, dead }] = await tenant(wid, (c) =>
        c.q(
          `select pg_database_size(current_database())::float8 database_bytes,
          count(*) filter(where status='pending' and due_at<=now())::int ready,
          count(*) filter(where status='working' and due_at<=now())::int expired,
          count(*) filter(where status='dead')::int dead from jobs where status<>'done'`
        )
      )
      const now = performance.now()
      const cpu = process.cpuUsage(baseline)
      const mem = process.memoryUsage()
      log({
        event: 'sample',
        elapsed_seconds: +((now - start) / 1000).toFixed(2),
        total,
        duplicates,
        slow_bursts: slowBursts,
        window_ms: Math.round(now - last),
        ingestion_p95_ms: p95(ack),
        drain_p95_ms: p95(drain),
        node_cpu_ms: Math.round((cpu.user + cpu.system) / 1000),
        node_rss_bytes: mem.rss,
        node_heap_bytes: mem.heapUsed,
        loop_delay_p95_ms: +(lag.percentile(95) / 1e6).toFixed(1),
        database_bytes,
        ready,
        expired,
        dead,
      })
      assert.equal(ready + expired + dead, 0)
      last = now
      baseline = process.cpuUsage()
      ack.length = 0
      drain.length = 0
      lag.reset()
    }
    while (!stop.signal.aborted && performance.now() - start < duration * 1000) {
      const began = performance.now()
      const inputs = Array.from({ length: burst }, (_, k) => ({
        connectionId,
        channel: 'webchat',
        address: 'visitor-' + ((total + k) % identities),
        name: 'Test visitor',
        text: 'Local endurance enquiry',
        eventId: id(),
      }))
      const receipts = await Promise.all(
        [...inputs, inputs[0]].map(async (body) => {
          const at = performance.now()
          const received = await tenant(wid, (c) => inbound(c, body))
          ack.push(performance.now() - at)
          return received
        })
      )
      assert.equal(receipts.filter((r) => 'duplicate' in r && r.duplicate).length, 1)
      duplicates++
      total += burst
      const dispatchStart = performance.now()
      await Promise.all(
        Array.from({ length: workers }, async () => {
          while (await tick(wid)) {
            assert(performance.now() - dispatchStart < 60000, 'One drain exceeded 60s')
          }
        })
      )
      drain.push(performance.now() - dispatchStart)
      if (performance.now() - began > intervalMs) slowBursts++
      if (performance.now() - last >= 60000) await sample()
      const next = Math.min(began + intervalMs, start + duration * 1000) - performance.now()
      if (next > 0)
        await sleep(Math.ceil(next), undefined, { signal: stop.signal }).catch((error) => {
          if (!stop.signal.aborted) throw error
        })
    }
    const elapsed = performance.now() - start
    await sample()
    const [totals] = await tenant(wid, (c) =>
      c.q(
        `select count(*)::int runs, count(*) filter(where status='completed')::int completed,
       percentile_cont(.95) within group (order by extract(epoch from updated_at-created_at)*1000)::int run_p95_ms,
       (select count(*)::int from messages where direction='in') incoming,
       (select count(*)::int from messages where direction='out' and status='demo') demo_outgoing,
       (select count(*)::int from messages where direction='out' and status<>'demo') non_demo_outgoing,
       (select count(*)::int from flow_steps) transitions,
       (select coalesce(sum(score),0)::int from contacts) increments,
       (select count(*)::int from jobs where attempts>1) retries,
       (select count(*)::int from jobs where status<>'done') unfinished_jobs
       from flow_runs`
      )
    )
    result = {
      mode,
      elapsed_seconds: +(elapsed / 1000).toFixed(2),
      total,
      duplicates,
      slow_bursts: slowBursts,
      ...totals,
    }
    if (stop.signal.aborted) return
    assert(elapsed >= duration * 1000)
    for (const k of ['runs', 'completed', 'incoming', 'demo_outgoing', 'increments'])
      assert.equal(totals[k], total, k)
    assert.equal(totals.transitions, total * graph.nodes.length)
    assert.equal(totals.non_demo_outgoing, 0)
    assert.equal(totals.unfinished_jobs, 0)
  })
  log({ event: stop.signal.aborted ? 'interrupted' : 'passed', ...result })
  if (stop.signal.aborted) process.exitCode = 130
} catch (error: any) {
  log({ event: 'failed', code: error?.code || 'SOAK_ERROR' })
  process.exitCode = 1
} finally {
  lag.disable()
  await pool.end()
}
