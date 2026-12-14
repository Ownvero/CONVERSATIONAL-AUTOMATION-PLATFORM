// Disposable database only. Retain the corpus for profiling instead of cascading
// millions of deletes. Each invocation requires a new, migrated bench_* database.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { buildAPI, actions } from '../src/server/api'
import { seedCorpus } from './bench-corpus'
import { pool, tenant } from '../src/server/core'
import { tick } from '../src/server/worker'

const size = Number(process.argv[2])
assert([10000, 100000, 1000000].includes(size))
const { wid, uid, appSecret, info, started } = await seedCorpus(size)
const seeded = performance.now()
const app = await buildAPI({ realtime: false })
const acks: number[] = [],
  lists: number[] = [],
  contacts: number[] = []
async function sample(times: number[], work: () => Promise<void>) {
  const start = performance.now()
  await work()
  times.push(performance.now() - start)
}
const parallel = 4,
  events = 120,
  burst = 12
try {
  const workStart = performance.now()
  for (let batch = 0; batch < events; batch += burst) {
    await Promise.all(
      Array.from({ length: burst }, (_, offset) =>
        sample(acks, async () => {
          const event = String(10000001 + batch + offset)
          const payload = JSON.stringify({
            object: 'instagram',
            entry: [
              {
                id: '123',
                time: Date.now(),
                changes: [
                  {
                    field: 'comments',
                    value: { id: event, text: 'Workshop', from: { id: event }, media: { id: '456' } },
                  },
                ],
              },
            ],
          })
          const res = await app.inject({
            url: '/api/v1/channels/hooks/' + wid + '/meta',
            method: 'POST',
            headers: {
              'x-hub-signature-256':
                'sha256=' + createHmac('sha256', appSecret).update(payload).digest('hex'),
              'content-type': 'application/json',
            },
            payload,
          })
          assert.equal(res.statusCode, 200)
        })
      )
    )
    await Promise.all([
      ...Array.from({ length: parallel }, async () => {
        while (await tick(wid)) {
          /* drain */
        }
      }),
      sample(lists, async () => {
        const result = await tenant(wid, (c) => {
          c.uid = uid
          return actions['inbox/list'].run(c, {})
        })
        assert.equal(result.conversations.length, 40)
      }),
      sample(contacts, async () => {
        const result = await tenant(wid, (c) => actions['contacts/list'].run(c, {}))
        assert(result.count >= size && result.rows.length === 30)
      }),
    ])
  }
  const elapsed = (performance.now() - workStart) / 1000
  const [stats] = await tenant(wid, (c) =>
    c.q(`select count(*)::int as events, count(processed_at)::int as processed,
  percentile_cont(.95) within group(order by extract(epoch from processed_at-created_at)*1000)::int as queue_to_ingest_p95_ms,
  (select percentile_cont(.95) within group(order by extract(epoch from claimed_at-created_at)*1000)::int
     from jobs where kind='channels.ingest') as claim_p95_ms,
  (select count(*)::int from messages) messages,(select count(*)::int from contacts) contacts,
  (select count(*)::int from jobs where status<>'done' or attempts<>1) job_issues,
  pg_database_size(current_database())/1048576 as db_mib from channel_events`)
  )
  assert.equal(stats.events, events)
  assert.equal(stats.processed, events)
  assert.equal(stats.job_issues, 0)
  assert.equal(stats.messages, size * 0.6 + events)
  assert.equal(stats.contacts, size + events)
  function summary(times: number[]) {
    const ordered = times.slice().sort((a, b) => a - b)
    const at = (n: number) => +ordered[Math.ceil(ordered.length * n) - 1].toFixed(2)
    return { n: ordered.length, median: at(0.5), p95: at(0.95), max: at(1) }
  }
  console.log(
    JSON.stringify(
      {
        size,
        postgres: info.postgres,
        node: process.version,
        seedSeconds: +((seeded - started) / 1000).toFixed(2),
        parallel,
        burst,
        elapsed: +elapsed.toFixed(2),
        eventsPerSecond: +(events / elapsed).toFixed(2),
        ...stats,
        ackMs: summary(acks),
        inboxMs: summary(lists),
        contactsMs: summary(contacts),
        peakNodeMiB: Math.round(process.resourceUsage().maxRSS / 1024),
      },
      null,
      2
    )
  )
} finally {
  await app.close()
  await pool.end()
}
