import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { fixture } from './support'
import { id, pool, seal, tenant } from '../src/server/core'
import { dispatch, queueMessage } from '../src/server/deliveries'
import { metaTransport } from '../src/server/instagram-meta'
import { tick } from '../src/server/worker'

const random = () => randomBytes(24).toString('hex')
Object.assign(process.env, {
  INSTAGRAM_LOGIN: 'unified',
  INSTAGRAM_LIVE_SENDS: 'true',
  INSTAGRAM_TEST_USERNAME: '',
  INSTAGRAM_META_APP_ID: '41413',
  INSTAGRAM_META_CONFIG_ID: '123123',
  INSTAGRAM_META_APP_SECRET: random(),
  INSTAGRAM_VERIFY_TOKEN: random(),
})
const rows = (wid: string, sql: string, args: any[] = []) => tenant(wid, (c) => c.q(sql, args))
function setup(wid: string) {
  return tenant(wid, async (c) => {
    const [p] = await c.q("insert into contacts(name) values('Test') returning id")
    const [n] = await c.q(
      "insert into connections(channel,status,account,config,secret) values('instagram','connected','17777',$1,$2) returning id",
      [
        { unified: true, generation: id() },
        seal(JSON.stringify({ appId: '41413', configId: '123123', token: random() })),
      ]
    )
    const [i] = await c.q(
      "insert into identities(channel,address,contact_id,connection_id,last_inbound) values('instagram','123456',$1,$2,now()) returning id",
      [p.id, n.id]
    )
    return queueMessage(c, { identityId: i.id, key: id(), body: 'Test only' })
  })
}

// Interpose in the gap between a successful claim and the tenant transaction.
function afterClaim(t: TestContext, fn: (job: any) => Promise<void>) {
  const query = pool.query.bind(pool) as (...args: any[]) => Promise<any>
  return t.mock.method(pool, 'query', async (sql: string, ...args: any[]) => {
    const result = await query(sql, ...args)
    if (typeof sql === 'string' && sql.includes('lease=gen_random_uuid()') && result.rows[0])
      await fn(result.rows[0])
    return result
  })
}

test('stale claims cannot reserve a DM, and only one worker can recover an expired job', async (t) => {
  let requests = 0
  t.mock.method(metaTransport, 'request', async () => {
    requests++
    return { status: 200, body: JSON.stringify({ message_id: 'accepted' }), headers: {} }
  })
  await fixture(async (wid) => {
    await setup(wid)
    const intercept = afterClaim(t, async (job) => {
      await rows(wid, 'update jobs set lease=gen_random_uuid() where id=$1', [job.id])
    })
    assert(await tick(wid))
    intercept.mock.restore()
    assert.equal(requests, 0)
    assert.equal((await rows(wid, 'select status from messages'))[0].status, 'queued')
    await rows(wid, "update jobs set due_at=now()-interval '1 second' where kind='send'")
    const workers = await Promise.all(Array.from({ length: 6 }, () => tick(wid)))
    assert.equal(workers.filter(Boolean).length, 1)
    assert.equal(requests, 1)
    assert.deepEqual(await rows(wid, 'select status,provider_id from messages'), [
      { status: 'sent', provider_id: 'accepted' },
    ])
    assert.deepEqual(await rows(wid, "select status,lease,payload from jobs where kind='send'"), [
      { status: 'done', lease: null, payload: {} },
    ])
  })
})

test('a rate limit commits the next due time with the attempt while holding the active lease', async (t) => {
  await fixture(async (wid) => {
    await setup(wid)
    let locked = false
    const request = t.mock.method(metaTransport, 'request', async () => {
      locked = (await rows(wid, "select id from jobs where kind='send' for update skip locked")).length === 0
      return {
        status: 429,
        body: JSON.stringify({ error: { message: 'Slow down', code: 4 } }),
        headers: { 'retry-after': '600' },
      }
    })
    assert(await tick(wid))
    assert(locked)
    assert.deepEqual(
      await rows(
        wid,
        `select j.status,j.attempts,j.lease,j.due_at=a.retry_at as same_clock,
    j.due_at>now()+interval '590 seconds' as delayed, m.status as delivery,a.status as result from jobs j
    join messages m on j.payload->>'messageId'=m.id::text join instagram_activity a on a.message_id=m.id where j.kind='send'`
      ),
      [
        {
          status: 'pending',
          attempts: 0,
          lease: null,
          same_clock: true,
          delayed: true,
          delivery: 'queued',
          result: 'rate_limited',
        },
      ]
    )
    assert.equal(await tick(wid), false)
    assert.equal(request.mock.callCount(), 1)
  })
})

test('interrupted public replies are flagged for investigation without posting again', async (t) => {
  const request = t.mock.method(metaTransport, 'request', async () => {
    throw Error('unexpected request')
  })
  await fixture(async (wid) => {
    const mid = await setup(wid)
    await tenant(wid, async (c) => {
      await c.q("update messages set status='sent',meta=$1", [{ commentId: '12345' }])
      await c.q("delete from jobs where kind='send'")
      await c.q("insert into instagram_public(message_id,kind,status) values($1,'public','sending')", [mid])
      await c.job('instagram.public', { messageId: mid }, 'instagram.public/' + mid)
      await c.q("update jobs set status='working',lease=gen_random_uuid(),due_at=now()-interval '1 second'")
    })
    assert(await tick(wid))
    assert.deepEqual(await rows(wid, 'select status from instagram_public'), [{ status: 'uncertain' }])
    assert.deepEqual(await rows(wid, 'select kind,status from instagram_activity'), [
      { kind: 'public', status: 'uncertain' },
    ])
    assert.equal(request.mock.callCount(), 0)
    assert.equal(await tick(wid), false)
  })
})

test('a recovering database cannot exhaust the last delivery attempt', async (t) => {
  const request = t.mock.method(metaTransport, 'request', async () => {
    throw Error('unexpected request')
  })
  await fixture(async (wid) => {
    await setup(wid)
    await rows(wid, "update jobs set attempts=4 where kind='send'")
    const intercept = afterClaim(t, async () => {
      t.mock.method(
        pool,
        'connect',
        async () => {
          throw Object.assign(Error('database restarting'), { code: '57P03' })
        },
        { times: 1 }
      )
    })
    t.mock.method(console, 'error', () => {})
    assert(await tick(wid))
    intercept.mock.restore()
    assert.deepEqual(
      await rows(
        wid,
        "select status,lease,last_error,attempts,due_at>now() as delayed from jobs where kind='send'"
      ),
      [{ status: 'pending', lease: null, last_error: '57P03', attempts: 4, delayed: true }]
    )
    assert.equal((await rows(wid, 'select status from messages'))[0].status, 'queued')
    assert.equal(request.mock.callCount(), 0)
  })
})
test('dead letters clear the pending public attempt without downgrading a sent DM', async (t) => {
  const request = t.mock.method(metaTransport, 'request', async () => {
    throw Error('unexpected request')
  })
  await fixture(async (wid) => {
    const mid = await setup(wid)
    await tenant(wid, async (c) => {
      await c.q("update messages set status='sent',meta=$1", [{ commentId: '12345' }])
      await c.q("delete from jobs where kind='send'")
      await c.q("insert into instagram_public(message_id,kind,status) values($1,'public','sending')", [mid])
      await c.q(
        "insert into instagram_activity(connection_id,message_id,kind,status) select id,$1,'public','sending' from connections",
        [mid]
      )
      await c.job('instagram.public', { messageId: mid }, 'instagram.public/' + mid)
      await c.q("update jobs set attempts=4 where kind='instagram.public'")
    })
    const intercept = afterClaim(t, async () => {
      t.mock.method(
        pool,
        'connect',
        async () => {
          throw Error('unrecoverable job failure')
        },
        { times: 1 }
      )
    })
    t.mock.method(console, 'error', () => {})
    assert(await tick(wid))
    intercept.mock.restore()
    assert.deepEqual(await rows(wid, 'select status from instagram_public'), [{ status: 'uncertain' }])
    assert.deepEqual(await rows(wid, 'select status from instagram_activity'), [{ status: 'uncertain' }])
    assert.deepEqual(await rows(wid, 'select status from messages'), [{ status: 'sent' }])
    assert.deepEqual(await rows(wid, 'select status from jobs'), [{ status: 'dead' }])
    assert.equal(request.mock.callCount(), 0)
  })
})

test('a killed worker leaves one durable attempt and recovery never posts it again', async (t) => {
  await fixture(async (wid) => {
    const mid = await setup(wid)
    // Stop a real child process inside the provider transport. No external
    // connection is used. Only the reservation transaction can have committed.
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        `
      import { tick } from './src/server/worker.ts'
      import { metaTransport } from './src/server/instagram-meta.ts'
      metaTransport.request=async()=>{
        process.send('transport')
        await new Promise(()=>{})
      }
      await tick(process.env.TEST_WORKSPACE_ID)
      process.exit(1)
    `,
      ],
      {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        env: { ...process.env, TEST_WORKSPACE_ID: wid },
      }
    )
    const exited = once(child, 'exit')
    try {
      const [message] = await Promise.race([
        once(child, 'message', { signal: AbortSignal.timeout(15000) }),
        exited,
      ])
      assert.equal(message, 'transport')
      assert.equal((await rows(wid, 'select status from messages where id=$1', [mid]))[0].status, 'sending')
    } finally {
      child.kill('SIGKILL')
      await exited
    }
    const req = t.mock.method(metaTransport, 'request', async () => {
      throw Error('unexpected repeat')
    })
    await rows(wid, "update jobs set due_at=now()-interval '1 second' where status='working'")
    await Promise.all([tick(wid), tick(wid)])
    assert.equal(req.mock.callCount(), 0)
    assert.equal((await rows(wid, 'select status from messages where id=$1', [mid]))[0].status, 'uncertain')
    assert.deepEqual(await rows(wid, 'select status,attempts from jobs'), [{ status: 'done', attempts: 2 }])
  })
})

test('revocation after reservation fences the provider and member permission is checked again', async () => {
  await fixture(async (wid, uid) => {
    const mid = await setup(wid)
    let calls = 0,
      stage = 0
    const transport = async () => ({ providerId: String(++calls) })
    await dispatch(wid, mid, 1, transport, {
      lock: async () => {
        if (++stage === 2) await rows(wid, "update identities set consent='revoked'")
        return true
      },
      finish: async () => {},
    })
    assert.equal(stage, 2)
    assert.equal(calls, 0)
    assert.equal((await rows(wid, 'select status from messages'))[0].status, 'blocked')
    await rows(wid, "update identities set consent='granted'")
    const [i] = await rows(wid, 'select id from identities')
    const second = await tenant(wid, (c) =>
      queueMessage(c, { identityId: i.id, key: id(), body: 'Manual', userId: uid })
    )
    await rows(wid, "update members set role='viewer'")
    await dispatch(wid, second, 1, transport)
    assert.equal(calls, 0)
    assert.equal((await rows(wid, 'select status from messages where id=$1', [second]))[0].status, 'blocked')
  })
})

test('a pending opt-out transaction wins over a competing dispatch that sees old consent', async () => {
  await fixture(async (wid) => {
    const mid = await setup(wid)
    let calls = 0
    const entered = Promise.withResolvers<void>()
    const commit = Promise.withResolvers<void>()
    const withdrawal = tenant(wid, async (c) => {
      await c.q("update identities set consent='revoked'")
      entered.resolve()
      await commit.promise
    })
    await entered.promise
    // Use a lock_timeout on the dispatch DB session and wait for its lock
    // conflict to prove the write was not issued using the old snapshot.
    let databasePid = 0
    const start = Promise.withResolvers<void>()
    const send = dispatch(wid, mid, 1, async () => ({ providerId: String(++calls) }), {
      lock: async (c) => {
        const [row] = await c.q('select pg_backend_pid() as pid')
        databasePid = row.pid
        start.resolve()
        return true
      },
      finish: async () => {},
    })
    try {
      await start.promise
      let waiting = false
      for (let n = 0; n < 100 && !waiting && !calls; n++) {
        const {
          rows: [row],
        } = await pool.query('select cardinality(pg_blocking_pids($1))>0 as blocked', [databasePid])
        waiting = row.blocked
        if (!waiting) await new Promise((r) => setTimeout(r, 10))
      }
      assert(waiting)
    } finally {
      commit.resolve()
      await Promise.all([withdrawal, send])
    }
    assert.equal(calls, 0)
    assert.equal((await rows(wid, 'select status from messages'))[0].status, 'blocked')
  })
})

test('one global worker alternates tied queues despite a deep backlog of older jobs', async () => {
  await fixture(async (a) =>
    fixture(async (b) => {
      await rows(
        a,
        `insert into jobs(kind,payload,key,due_at)
         select 'maintenance','{}','a-'||i,now()-interval '1 hour' from generate_series(1,200) i`
      )
      await rows(
        b,
        `insert into jobs(kind,payload,key,due_at)
         select 'maintenance','{}','b-'||i,now()-interval '1 minute' from generate_series(1,5) i`
      )
      for (let n = 0; n < 6; n++) assert.equal(await tick(), true)
      for (const wid of [a, b]) {
        assert.equal((await rows(wid, "select id from jobs where status='done'")).length, 3)
      }
    })
  )
})

test.after(async () => {
  await pool.end()
})
