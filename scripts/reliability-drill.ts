/** Run only through reliability-drill.sh. No provider credentials or real addresses. */
import assert from 'node:assert/strict'
import { access, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { id, pool, tenant, seal, unseal, type Ctx } from '../src/server/core'
import { actions, trigger } from '../src/server/engine'
import { tick as runStep } from '../src/server/engine-runtime'
import { inbound } from '../src/server/inbox'
import { campaigns } from '../src/server/crm-campaigns'
import { actions as operations } from '../src/server/metrics'
import { queueMessage, dispatch } from '../src/server/deliveries'
import { tick } from '../src/server/worker'
import { collectWorkerHealth } from '../src/server/worker-health'
import type { Graph, Kind, Data } from '../src/shared/graph'

const scratch = process.env.DRILL_PATH || ''
const phase = process.argv[2]
const db = new URL(process.env.DATABASE_URL!)
assert.match(scratch, /^\/tmp\/ownvero-drill-[A-Za-z0-9]{10}$/)
assert.equal(db.hostname, '127.0.0.1')
assert.equal(db.username, 'ownvero_server')
assert.equal(db.pathname, phase === 'prepare' ? '/ownvero' : '/restore_drill')
const A = '00000000-0000-4000-a000-000000000001'
const B = '00000000-0000-4000-a000-000000000002'
const uid = '00000000-0000-4000-a000-000000000003'
const web = '00000000-0000-4000-a000-000000000004'
const mail = '00000000-0000-4000-a000-000000000005'
const audience = 12,
  burst = 36
const log = (event: string, data: object = {}) => console.log(JSON.stringify({ event, ...data }))
const tx = <T>(wid: string, fn: (c: Ctx) => Promise<T>) =>
  tenant(wid, (c) => {
    c.uid = uid
    return fn(c)
  })
const query = (wid: string, sql: string, args: any[] = []) => tx(wid, (c) => c.q(sql, args))
const one = async (wid: string, sql: string, args: any[] = []) => (await query(wid, sql, args))[0]
async function until(fn: () => Promise<boolean>, label: string, ms = 45000) {
  const limit = Date.now() + ms
  while (!(await fn())) {
    assert(Date.now() < limit, label + ' deadline reached')
    await sleep(120)
  }
}

async function publish(c: Ctx, name: string, data: Data, ...steps: [Kind, Data][]) {
  const list: [Kind, Data][] = [['trigger', data], ...steps]
  const draft: Graph = {
    nodes: list.map(([type, data], i) => ({ type, data, id: 'n' + i, position: { x: 0, y: i * 160 } })),
    edges: steps.map((_, i) => ({
      id: 'e' + i,
      source: 'n' + i,
      target: 'n' + (i + 1),
      sourceHandle: list[i][0] === 'wait' ? 'reply' : 'next',
    })),
  }
  const saved = await actions['flows/save'].run(c, { name, draft })
  await actions['flows/publish'].run(c, { id: saved.id, revision: saved.revision })
}
function visit(address: string, text: string, eventId = id()) {
  return tx(A, (c) => inbound(c, { channel: 'webchat', connectionId: web, address, text, eventId }))
}
async function seed() {
  const {
    rows: [role],
  } = await pool.query('select current_user,version(),(select count(*)::int from workspaces) occupants')
  assert.equal(role.current_user, 'ownvero_server')
  assert.equal(role.occupants, 0)
  log('cluster', { postgres: role.version, role: role.current_user })
  await pool.query("insert into workspaces(id,name,demo) values($1,$3,true),($2,'Recovery',false)", [
    A,
    B,
    scratch,
  ])
  await pool.query(
    "insert into users(id,name,email,password) values($1,'Drill','disabled@example.test','disabled')",
    [uid]
  )
  await pool.query("insert into members(user_id,workspace_id,role) values($1,$2,'owner'),($1,$3,'owner')", [
    uid,
    A,
    B,
  ])
  await tx(A, async (c) => {
    assert(c.demo)
    await c.q(
      "insert into connections(id,channel,account,status) values($1,'webchat','web','connected'),($2,'email','broadcast@example.test','connected')",
      [web, mail]
    )
    await c.q(
      `with people as (
    insert into contacts(name,email) select 'Subscriber '||n,'subscriber'||n||'@example.test' from generate_series(1,$1::int) n returning id,email
  ) insert into identities(contact_id,channel,address,connection_id,consent) select id,'email',email,$2,'granted' from people`,
      [audience, mail]
    )
    const keyword = (keyword: string) => ({ event: 'keyword', channel: 'webchat', keyword, match: 'exact' })
    await publish(
      c,
      'Reply',
      keyword('collect'),
      ['score', { amount: 3 }],
      ['wait', { seconds: 900, variable: 'answer' }],
      ['score', { amount: 7 }],
      ['message', { text: 'Captured {{answer}}' }]
    )
    await publish(c, 'Short timer', keyword('delay'), ['delay', { seconds: 5 }], ['score', { amount: 2 }])
    await publish(c, 'Burst', keyword('enquiry'), ['score', { amount: 1 }], ['message', { text: 'Thanks' }])
  })
  await Promise.all([visit('prior', 'collect'), visit('pending', 'collect')])
  while (await tick(A)) {}
  await visit('prior', 'first answer')
  while (await tick(A)) {}
  const [initial] = await query(
    A,
    `select count(*) filter(where status='completed')::int completed,count(*) filter(where status='waiting')::int waiting from flow_runs`
  )
  assert.deepEqual(initial, { completed: 1, waiting: 1 })
  const partial = await tx(B, async (c) => {
    assert(!c.demo)
    const [account] = await c.q(
      "insert into connections(channel,status,account,secret) values('email','connected','sink@example.test',$1) returning id",
      [seal('drill secret')]
    )
    const [contact] = await c.q("insert into contacts(name) values('Transport') returning id")
    const [identity] = await c.q(
      "insert into identities(contact_id,connection_id,channel,address,consent) values($1,$2,'email','sink@example.test','granted') returning id",
      [contact.id, account.id]
    )
    const failId = await queueMessage(c, {
      identityId: identity.id,
      key: 'rejected',
      body: 'Injected rejection',
    })
    await publish(c, 'Isolated HTTP', { event: 'webhook', source: 'drill' }, [
      'http',
      { url: 'https://example.org/orders', method: 'POST', body: '{{name}}', variable: 'answer' },
    ])
    return { identityId: identity.id, contactId: contact.id, failId }
  })
  await dispatch(B, partial.failId, 1, async () => {
    throw Object.assign(new Error('fixture'), { permanent: true })
  })
  assert.equal((await one(B, 'select status from messages')).status, 'failed')
  await tick(B)
  await tx(B, (c) =>
    trigger(c, { type: 'webhook', contactId: partial.contactId, eventId: id(), meta: { source: 'drill' } })
  )
  assert(await tick(B))
  assert(await tick(B))
  const post = await one(B, "select payload from jobs where kind='flow.http' and status='pending'")
  assert(post)
  // Let the actual channel pacing slot from the rejected attempt elapse.
  await sleep(520)
  const mid = await tx(B, (c) =>
    queueMessage(c, { identityId: partial.identityId, key: 'inflight', body: 'Injected incomplete response' })
  )
  // Match the worker's claim transition, shortening only the lease for the drill.
  const claimed = await query(
    B,
    `update jobs set lease=gen_random_uuid(),status='working', attempts=attempts+1,
   claimed_at=clock_timestamp(),due_at=clock_timestamp()+interval '2 seconds'
   where status='pending' and kind in ('flow.http','send') returning kind`
  )
  assert.equal(claimed.length, 2)
  await visit('timer', 'delay')
  await tick(A)
  assert.equal((await one(A, "select count(*)::int n from flow_runs where status='sleeping'")).n, 1)
  return { mid, ticket: post.payload }
}

async function interrupt() {
  const { mid, ticket } = await seed()
  const start = (await pool.query('select pg_postmaster_start_time() boot')).rows[0].boot
  const paused = new Set<string>()
  async function rendezvous(name: string) {
    assert(!paused.has(name))
    paused.add(name)
    if (paused.size === 3) await writeFile(scratch + '/interrupted', '')
    await until(
      () =>
        access(scratch + '/restarted').then(
          () => true,
          () => false
        ),
      'database restart'
    )
  }
  // Keep each client checked out without an active query. A socket error
  // during any of these callbacks used to terminate the entire Node process.
  const results = await Promise.allSettled([
    dispatch(B, mid, 1, async () => {
      await rendezvous('message')
      return { providerId: 'local-response' }
    }),
    tx(B, (c) =>
      runStep(c, 'flow.http', ticket, async () => {
        await rendezvous('http')
        return { status: 200, body: 'local-response', bytes: Buffer.from('local-response'), headers: {} }
      })
    ),
    tx(A, async (c) => {
      await c.q("update contacts set score=909 where name='Subscriber 1'")
      await rendezvous('partial SQL')
    }),
  ])
  for (const result of results) {
    assert.equal(result.status, 'rejected')
    assert.equal(result.reason.code, '08006')
  }
  const boot = (await pool.query('select pg_postmaster_start_time() boot')).rows[0].boot
  assert(boot > start)
  await checkpoint()
  log('wal_recovery', {
    interrupted: results.length,
    sameProcess: true,
    priorBoot: start,
    recoveredBoot: boot,
  })
}
async function checkpoint() {
  assert.equal((await one(A, 'select name from workspaces')).name, scratch)
  const stats = await one(
    A,
    `select count(*) filter(where status='waiting')::int waiting,
   count(*) filter(where status='sleeping')::int timers,count(*) filter(where status='completed')::int completed,
   (select count(*)::int from messages where direction='out' and status='demo') as sent,
   (select sum(score)::int from contacts) score from flow_runs`
  )
  assert.deepEqual(stats, { waiting: 1, timers: 1, completed: 1, sent: 1, score: 13 })
  const uncertain = await one(
    B,
    `select count(*) filter(where status='sending')::int reservations,
   count(*) filter(where status='failed')::int failed,
   (select count(*)::int from flow_dispatches where status='sending' and outcome is null) posts,
   (select count(*)::int from jobs where status='working' and lease is not null) leases from messages`
  )
  assert.deepEqual(uncertain, { reservations: 1, failed: 1, posts: 1, leases: 2 })
  assert.equal(
    unseal((await one(B, "select secret from connections where channel='email'")).secret),
    'drill secret'
  )
  log('checkpoint', { phase, ...stats, ...uncertain })
}
async function accessControl() {
  await checkpoint()
  const {
    rows: [r],
  } = await pool.query(`select current_user,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,rolinherit
   from pg_roles where rolname=current_user`)
  assert.deepEqual(r, {
    current_user: 'ownvero_server',
    rolsuper: false,
    rolcreatedb: false,
    rolcreaterole: false,
    rolbypassrls: false,
    rolinherit: false,
  })
  await assert.rejects(pool.query('select id from contacts'), { code: '42501' })
  await assert.rejects(query(A, "insert into contacts(workspace_id,name) values($1,'forbidden')", [B]), {
    code: '42501',
  })
  await assert.rejects(query(A, 'select password from users'), { code: '42501' })
  const cross = await one(
    A,
    `select current_user,
   (select count(*)::int from jobs where workspace_id=$1) as jobs,
   (select count(*)::int from messages where workspace_id=$1) as messages,
   (select count(*)::int from contacts where workspace_id=$1) as contacts`,
    [B]
  )
  assert.deepEqual(cross, { current_user: 'ownvero_tenant', jobs: 0, messages: 0, contacts: 0 })
  log('access_controls', { phase, role: r.current_user, rls: true, deniedOperations: 3 })
}

async function resume() {
  await accessControl()
  await until(async () => (await collectWorkerHealth()).metrics.expired === 2, 'expired lease')
  const before = await collectWorkerHealth()
  assert(before.alerts.some((a) => a.code === 'LEASE_EXPIRED'))
  log('before_recovery', before)
  const message = await one(B, "select id from messages where status='sending'")
  const post = await one(B, "select payload from jobs where kind='flow.http' and status='working'")
  let repeats = 0
  const never = async (): Promise<never> => {
    repeats++
    throw new Error('Duplicate effect')
  }
  await Promise.all([
    dispatch(B, message.id, 2, never),
    tx(B, (c) => runStep(c, 'flow.http', post.payload, never)),
  ])
  assert.equal(repeats, 0)
  assert.equal((await one(B, 'select status from messages where id=$1', [message.id])).status, 'uncertain')
  assert.equal((await one(B, 'select status from flow_dispatches')).status, 'uncertain')
  while (await tick(B)) {}
  const report = await collectWorkerHealth()
  assert.equal(report.metrics.uncertainMessages, 1)
  assert.equal(report.metrics.unreviewedRequests, 1)
  assert.equal(report.metrics.failedDeliveries15m, 1)
  assert.equal(report.metrics.failedWorkflows15m, 1)
  assert.equal(report.metrics.expired, 0)
  const ops = (key: string, b = {}) => tx(B, (c) => operations['ops/' + key].run(c, b))
  const reviews = await ops('list')
  assert.equal(reviews.uncertain.length, 1)
  assert.equal(reviews.requests.length, 1)
  const run = reviews.requests[0].run_id
  await assert.rejects(
    tx(B, (c) => actions['flows/control'].run(c, { id: run, action: 'replay' })),
    /uncertain/
  )
  const ref = 'Drill transport recorded no external effect'
  await ops('reconcile-http', { id: reviews.requests[0].id, status: 'not_applied', reference: ref })
  await ops('reconcile', { id: message.id, status: 'failed', reference: ref })
  assert.equal((await ops('list')).uncertain.length, 0)
  assert.equal((await ops('list')).requests.length, 0)
  log('quarantine', { repeats, blockedReplay: true, reviewed: 2, alerts: report.alerts.map((a) => a.code) })
  await exerciseLoad()
}

async function exerciseLoad() {
  const reply = id()
  const outcomes = await Promise.all([
    visit('pending', 'restored answer', reply),
    visit('pending', 'restored answer', reply),
  ])
  assert.equal(outcomes.filter((result) => 'duplicate' in result && result.duplicate).length, 1)
  const launch = (i: number) =>
    tx(A, (c) =>
      campaigns['campaigns/create'].run(c, {
        name: 'Broadcast ' + i,
        connectionId: mail,
        rate: 240,
        requestId: id(),
        expectedEligible: audience,
        mode: 'launch',
        steps: [{ subject: 'Update', body: 'Hello {{first_name}}', delay: 0 }],
      })
    )
  await Promise.all([launch(1), launch(2)])
  await query(A, "update identities set consent='revoked' where address='subscriber1@example.test'")
  await Promise.all(Array.from({ length: burst }, (_, i) => visit('visitor' + i, 'enquiry')))
  const started = Date.now()
  // This is the real worker entry point, with its four consumer loops.
  const worker = spawn(process.execPath, ['--import', 'tsx', 'src/server/worker.ts'], {
    stdio: ['ignore', 'inherit', 'pipe'],
  })
  let diagnostics = ''
  worker.stderr.setEncoding('utf8')
  worker.stderr.on('data', (line) => {
    process.stderr.write(line)
    diagnostics += line
  })
  const exited = once(worker, 'close')
  let deferred = 0,
    peak = 0
  try {
    await until(
      async () => {
        assert.equal(worker.exitCode, null)
        const state = await one(
          A,
          `select count(*) filter(where status='pending' and due_at<=now())::int ready,
      count(*) filter(where status='pending' and kind='send' and claimed_at is not null and attempts=0)::int delayed,
      (select count(*)::int from campaigns where status='completed') campaigns,
      (select count(*)::int from flow_runs where status='completed') runs from jobs`
        )
        peak = Math.max(peak, state.ready)
        deferred = Math.max(deferred, state.delayed)
        return state.campaigns === 2 && state.runs === burst + 3 && !state.ready
      },
      'concurrent worker drain',
      65000
    )
    const [totals] = await query(
      A,
      `select
    count(*) filter(where direction='out' and status='demo' and run_id is not null)::int workflow_replies,
    count(*) filter(where direction='out' and status='demo' and campaign_id is not null)::int broadcasts,
    count(*) filter(where direction='out' and status<>'demo')::int other_outgoing,
    (select count(*)::int from campaign_targets where status='blocked') blocked,
    (select count(*)::int from flow_runs where vars->>'answer'='restored answer') answered,
    (select sum(score)::int from contacts) score,
    (select count(*)::int from flow_steps where port='reply') replies from messages`
    )
    assert.deepEqual(totals, {
      workflow_replies: burst + 2,
      broadcasts: 2 * (audience - 1),
      other_outgoing: 0,
      blocked: 2,
      answered: 1,
      score: 22 + burst,
      replies: 2,
    })
    assert(deferred > 0, 'No paced sends observed')
    const counts = await query(
      A,
      `select campaign_id,count(distinct conversation_id)::int recipients from messages where campaign_id is not null group by campaign_id`
    )
    assert.equal(counts.length, 2)
    assert(counts.every((row) => row.recipients === audience - 1))
    const report = await collectWorkerHealth()
    assert.equal(report.metrics.ready, 0)
    assert.equal(report.metrics.dead, 0)
    assert.equal(report.metrics.uncertainMessages, 0)
    assert.equal(report.metrics.unreviewedRequests, 0)
    assert(report.metrics.heartbeatSeconds != null && report.metrics.heartbeatSeconds < 90)
    assert.equal(report.status, 'warning') // The two injected failures remain visible for fifteen minutes.
    log('concurrent_load', {
      elapsedMs: Date.now() - started,
      peakReady: peak,
      peakDeferred: deferred,
      workers: 4,
      ...totals,
    })
  } finally {
    worker.kill('SIGTERM')
    await exited
  }
  assert.equal(worker.exitCode, 0)
  assert(!diagnostics.includes('40P01'), 'Campaign processing deadlocked')
  // An intentionally invalid, effect-free fifth attempt verifies DLQ alerting.
  await query(A, "insert into jobs(kind,key,payload,attempts) values('drill.invalid','poison','{}',4)")
  await tick(A)
  const last = await collectWorkerHealth()
  assert.equal(last.metrics.dead, 1)
  assert(last.alerts.some((a) => a.code === 'DEAD_LETTER'))
  assert.equal((await one(A, "select count(*)::int n from events where topic='outbox.dead'")).n, 1)
  log('passed', { deadLetterAlerts: 1, externalEffects: 0 })
}

try {
  if (phase === 'prepare') await interrupt()
  else if (phase === 'access') await accessControl()
  else if (phase === 'resume') await resume()
  else throw new Error('Run via scripts/reliability-drill.sh')
} finally {
  await pool.end()
}
