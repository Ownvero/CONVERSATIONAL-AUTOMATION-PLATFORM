// Disposable database only. Retain the corpus for profiling instead of cascading
// millions of deletes. Each invocation requires a new, migrated bench_* database.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { buildAPI, actions } from '../src/server/api'
import { pool, tenant, seal, id } from '../src/server/core'
import { tick } from '../src/server/worker'

const size = Number(process.argv[2])
assert([10000, 100000, 1000000].includes(size))
const {
  rows: [info],
} = await pool.query(
  "select current_database() db, current_setting('server_version') postgres, (select count(*) from workspaces)::int tenants"
)
assert(/^bench_[a-z0-9_]+$/.test(info.db) && info.tenants === 0, 'Use an empty bench_* database')
const wid = id(),
  uid = id(),
  appSecret = randomBytes(32).toString('hex')
await pool.query("insert into workspaces(id,name) values ($1,'Scale test')", [wid])
await pool.query(
  "insert into users(id,name,email,password) values ($1,'Benchmark','scale@example.test','disabled')",
  [uid]
)
await pool.query("insert into members(user_id,workspace_id,role) values ($1,$2,'owner')", [uid, wid])
const started = performance.now()
const conn = await tenant(
  wid,
  async (c) =>
    (
      await c.q(
        "insert into connections(channel,account,status,secret) values ('instagram','123','connected',$1) returning id",
        [seal(JSON.stringify({ appSecret, token: appSecret }))]
      )
    )[0].id
)
for (let n = 0; n < size; n += 10000) {
  await tenant(wid, async (c) => {
    await c.q(
      `with people as (
    insert into contacts(name,email,score,tags,stage,source,created_at)
    select 'Sample '||n,'contact'||n||'@example.test',n%100,array[case when n%10=0 then 'Workshop' else 'Newsletter' end],
      case when n%100>=50 then 'Qualified' else 'Lead' end,'instagram',now()-n*interval '10 seconds'
    from generate_series($1::int+1,$1::int+10000) n returning id,score,created_at,email
  ), handles as (
    insert into identities(contact_id,connection_id,channel,address,last_inbound,created_at)
    select id,$2,'instagram',substring(email from '[0-9]+'),created_at,created_at from people where score%10=0
    returning id,contact_id,created_at,address
  ), threads as (
    insert into conversations(contact_id,identity_id,status,unread,created_at,updated_at)
    select contact_id,id,case when address::int%50=0 then 'resolved' else 'open' end,case when address::int%30=0 then 1 else 0 end,created_at,created_at+interval '5 minutes' from handles
    returning id,created_at
  )
  insert into messages(conversation_id,direction,body,status,created_at)
  select id,case when t%2=0 then 'in' else 'out' end,
    (array['GUIDE please','Here is your workshop guide.','Can we join this weekend?','How many places do you need?','Two adults','We have space on Sunday.'])[t+1],
    case when t%2=0 then 'received' else 'delivered' end,created_at+t*interval '1 minute'
  from threads cross join generate_series(0,5) t`,
      [n, conn]
    )
  })
}
await pool.query('analyze contacts; analyze identities; analyze conversations; analyze messages')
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
