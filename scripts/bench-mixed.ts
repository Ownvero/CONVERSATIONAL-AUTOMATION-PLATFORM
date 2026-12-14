// Run only on a private database populated by bench-corpus.ts, with no other worker.
// Baseline mode measures existing queries without inserting events or changing state.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { buildAPI, actions } from '../src/server/api'
import { pool, tenant, unseal, id } from '../src/server/core'
import { tick } from '../src/server/worker'

const baseline = process.argv[2] === 'baseline'
assert(baseline || process.argv[2] === 'run')
const {
  rows: [info],
} = await pool.query(
  "select current_database() db,current_setting('server_version') version, (select count(*) from workspaces) tenants"
)
assert(/^bench_rc2_[a-z0-9_]+$/.test(info.db) && info.tenants === '1')
const {
  rows: [actor],
} = await pool.query(
  "select m.workspace_id wid,m.user_id uid from members m join users u on u.id=m.user_id join workspaces w on w.id=m.workspace_id where w.name='Scale test' and u.email='scale@example.test' and u.password='disabled'"
)
assert(actor)
const { wid, uid } = actor
const read = (route: string, params: any, user = uid) =>
  tenant(wid, async (c) => {
    c.uid = user
    return actions[route].run(c, params)
  })
const samples: Record<string, number[]> = {}
function record(name: string, start: number) {
  ;(samples[name] ??= []).push(performance.now() - start)
}
function dist(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b)
  const at = (n: number) => +ordered[Math.ceil(n * ordered.length) - 1].toFixed(2)
  return { n: ordered.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}
const { size, messages, secret } = await tenant(wid, async (c) => {
  const [data] =
    await c.q(`select (select count(*) from contacts)::int size,(select count(*) from messages)::int messages,
 (select count(*) from flows)::int flows,(select count(*) from jobs)::int jobs,(select count(*) from integrations)::int integrations,
 (select secret from connections where account='123' and channel='instagram') secret`)
  assert(
    [10000, 100000, 1000000].includes(data.size) &&
      data.flows === 0 &&
      data.jobs === 0 &&
      data.integrations === 0 &&
      data.secret
  )
  return data
})
const workers = 4,
  burst = 12,
  batches = baseline ? 3 : 25
const users = [uid]
if (!baseline) {
  const { appSecret, token } = JSON.parse(unseal(secret))
  assert.equal(appSecret, token)
  for (let n = 1; n < 4; n++) {
    const next = id()
    await pool.query("insert into users(id,name,email,password) values($1,'Reviewer',$2,'disabled')", [
      next,
      'reader' + n + '@example.test',
    ])
    await pool.query("insert into members(user_id,workspace_id,role) values($1,$2,'owner')", [next, wid])
    users.push(next)
  }
  const draft = {
    nodes: [
      {
        id: 'entry',
        type: 'trigger',
        data: { event: 'comment', keyword: 'GUIDE', channel: 'instagram', match: 'contains' },
        position: { x: 0, y: 0 },
      },
      { id: 'score', type: 'score', data: { amount: 1 }, position: { x: 0, y: 180 } },
    ],
    edges: [{ id: 'a', source: 'entry', target: 'score' }],
  }
  const f = await read('flows/save', { name: 'Sample inquiry', draft })
  await read('flows/publish', { id: f.id, revision: f.revision })
}
const app = await buildAPI({ realtime: false })
try {
  const { appSecret } = JSON.parse(unseal(secret))
  const cpu = process.cpuUsage()
  const begin = performance.now()
  for (let b = 0; b < batches; b++) {
    const batchAt = performance.now()
    const readers = Array.from({ length: 4 }, async (_, n) => {
      const user = users[n] || uid
      const start = performance.now()
      const inbox = await read('inbox/list', { team: 'Specialists', queue: 'all' }, user)
      record('teamInbox', start)
      assert.equal(inbox.totals.all, Math.floor(size / 490))
      assert.equal(inbox.conversations.length, Math.min(Math.floor(size / 490), 40))
      const start2 = performance.now()
      const contacts = await read('contacts/list', { filters: { tag: 'Consultation' } }, user)
      record('taggedContacts', start2)
      assert.equal(contacts.count, size / 1000)
      assert.equal(contacts.rows.length, Math.min(size / 1000, 30))
    })
    if (!baseline) {
      await Promise.all(
        Array.from({ length: burst }, async (_, n) => {
          const event = String(30000001 + b * burst + n)
          const payload = JSON.stringify({
            object: 'instagram',
            entry: [
              {
                id: '123',
                time: Date.now(),
                changes: [
                  {
                    field: 'comments',
                    value: { id: event, text: 'GUIDE', from: { id: event }, media: { id: '456' } },
                  },
                ],
              },
            ],
          })
          const signature = createHmac('sha256', appSecret).update(payload).digest('hex')
          const start = performance.now()
          const response = await app.inject({
            url: '/api/v1/channels/hooks/' + wid + '/meta',
            method: 'POST',
            headers: { 'x-hub-signature-256': 'sha256=' + signature, 'content-type': 'application/json' },
            payload,
          })
          record('ack', start)
          assert.equal(response.statusCode, 200)
        })
      )
      await Promise.all(
        Array.from({ length: workers }, async () => {
          while (await tick(wid)) {
            /* drain */
          }
        })
      )
    }
    await Promise.all(readers)
    record('drain', batchAt)
    if (!baseline && b < batches - 1) await sleep(Math.max(0, 500 - (performance.now() - batchAt)))
  }
  const elapsed = (performance.now() - begin) / 1000
  const usage = process.cpuUsage(cpu)
  const result = await tenant(wid, async (c) => {
    const [state] =
      await c.q(`select (select count(*)::int from jobs where status <> 'done' or attempts<>1) issues,
 (select count(*)::int from channel_events where processed_at is not null) events,
 (select count(*)::int from flow_runs where status='completed') workflows,
 (select count(*)::int from flow_steps) steps,
 (select count(*)::int from messages where direction='out' and status <> 'delivered') external,
 pg_database_size(current_database())/1048576 as db_mib`)
    for (const { kind, ms } of await c.q(
      "select kind,array_agg((extract(epoch from claimed_at-created_at)*1000)::float8) ms from jobs where kind in ('channels.ingest','flow.step') group by kind"
    )) {
      samples[kind + '.claim'] = ms
    }
    return state
  })
  assert.equal(result.issues, 0)
  assert.equal(result.external, 0)
  assert.equal(result.events, baseline ? 0 : burst * batches)
  assert.equal(result.workflows, result.events)
  assert.equal(result.steps, result.workflows * 2)
  if (!baseline) assert(samples['flow.step.claim'].length >= result.events)
  console.log(
    JSON.stringify(
      {
        baseline,
        size,
        messages,
        parallelReaders: 4,
        roles: users.length,
        workers: baseline ? 0 : workers,
        burst: baseline ? 0 : burst,
        batches,
        postgres: info.version,
        node: process.version,
        cpus: availableParallelism(),
        elapsedSeconds: +elapsed.toFixed(3),
        workflowsPerSecond: +(result.events / elapsed).toFixed(2),
        readRequestsPerSecond: +((8 * batches) / elapsed).toFixed(2),
        nodeCpuMs: Math.round((usage.system + usage.user) / 1000),
        peakNodeMiB: Math.round(process.resourceUsage().maxRSS / 1024),
        ...result,
        ms: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, dist(v)])),
      },
      null,
      2
    )
  )
} finally {
  await app.close()
  await pool.end()
}
