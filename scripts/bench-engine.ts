/**
 * Bounded, isolated PostgreSQL benchmark. Run against an idle, migrated test
 * database without a separate worker. The temporary tenant is removed on exit.
 */
import { fixture } from '../test/support'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { performance } from 'node:perf_hooks'
import { pool, tenant } from '../src/server/core'
import { actions } from '../src/server/engine'
import { inbound } from '../src/server/inbox'
import { tick } from '../src/server/worker'
import type { Graph } from '../src/shared/graph'

const seconds = Number(process.argv[2] || 60)
assert.ok(Number.isInteger(seconds) && seconds >= 1 && seconds <= 300, 'Use a duration of 1 to 300 seconds')
const parallelEvents = 8,
  workers = 4,
  conversations = 40
const draft: Graph = {
  nodes: [
    {
      id: 'onMessage',
      type: 'trigger',
      data: { event: 'message', channel: 'webchat' },
      position: { x: 0, y: 0 },
    },
    {
      id: 'label',
      type: 'set',
      data: { variable: 'label', value: 'New {{channel}} lead' },
      position: { x: 0, y: 180 },
    },
    { id: 'tag', type: 'tag', data: { tag: '{{label}}' }, position: { x: 0, y: 360 } },
    { id: 'score', type: 'score', data: { amount: 1 }, position: { x: 0, y: 540 } },
  ],
  edges: [
    { id: 'e1', source: 'onMessage', target: 'label' },
    { id: 'e2', source: 'label', target: 'tag' },
    { id: 'e3', source: 'tag', target: 'score' },
  ],
}
await fixture(async (wid, uid) => {
  const { connectionId, postgres } = await tenant(wid, async (c) => {
    c.uid = uid
    const [conn] = await c.q(
      "insert into connections(channel,status,account) values('webchat','connected','benchmark') returning id"
    )
    const flow = await actions['flows/save'].run(c, { name: 'Lead intake', draft })
    await actions['flows/publish'].run(c, { id: flow.id, revision: flow.revision })
    return { connectionId: conn.id, postgres: (await c.q('show server_version'))[0].server_version }
  })
  // Each burst is fully drained before the next. Include ingestion, claim and
  // idle checks in throughput. Database setup and teardown are excluded.
  const start = performance.now()
  let total = 0
  while (performance.now() - start < seconds * 1000) {
    await Promise.all(
      Array.from({ length: parallelEvents }, (_, i) => {
        const index = total + i
        return tenant(wid, (c) =>
          inbound(c, {
            eventId: 'event-' + index,
            connectionId,
            channel: 'webchat',
            address: 'client-' + (index % conversations),
            name: 'Example visitor',
            text: 'I would like to learn more',
          })
        )
      })
    )
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (await tick(wid)) {
          /* Drain due work for this tenant only. */
        }
      })
    )
    total += parallelEvents
  }
  const elapsed = (performance.now() - start) / 1000
  const [stats] = await tenant(wid, (c) =>
    c.q(`select count(*)::int runs,
    count(*) filter(where status='completed')::int completed,
    percentile_cont(.95) within group (order by extract(epoch from updated_at-created_at)*1000)::int p95_ms,
    (select count(*)::int from conversations) conversations,
    (select count(*)::int from messages where direction='in') incoming,
    (select count(*)::int from flow_steps) transitions,
    (select coalesce(sum(score),0)::int from contacts) increments,
    (select count(*)::int from jobs where attempts>1) retries,
    (select count(*)::int from jobs where status<>'done') unfinished_jobs
    from flow_runs`)
  )
  console.log(
    JSON.stringify(
      {
        node: process.version,
        postgres,
        cpus: availableParallelism(),
        parallelEvents,
        workers,
        seconds: +elapsed.toFixed(2),
        runs_per_second: +(total / elapsed).toFixed(2),
        ...stats,
      },
      null,
      2
    )
  )
  assert.equal(stats.incoming, total)
  assert.equal(stats.runs, total)
  assert.equal(stats.completed, total)
  assert.equal(stats.increments, total)
  assert.equal(stats.transitions, total * 4)
  assert.equal(stats.unfinished_jobs, 0)
})
await pool.end()
