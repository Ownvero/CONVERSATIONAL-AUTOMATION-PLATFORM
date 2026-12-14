import assert from 'node:assert/strict'
import test from 'node:test'
import type { PoolClient } from 'pg'
import { id, pool, tenant, transaction } from '../src/server/core'
import { dispatch, queueMessage } from '../src/server/deliveries'
import { fixture } from './support'

test('real PostgreSQL socket loss after an injected provider response quarantines delivery across reconnect', () =>
  fixture(async (wid) => {
    const mid = await tenant(wid, async (c) => {
      const [person] = await c.q("insert into contacts(name) values('Test visitor') returning id")
      const [connection] = await c.q(
        "insert into connections(channel,status) values('email','connected') returning id"
      )
      const [identity] = await c.q(
        `insert into identities(contact_id,connection_id,channel,address,consent)
       values($1,$2,'email','inbox@example.test','granted') returning id`,
        [person.id, connection.id]
      )
      return queueMessage(c, { identityId: identity.id, key: id(), body: 'Local test only' })
    })
    let calls = 0
    let active: PoolClient | undefined
    const acquire = (client: PoolClient) => {
      active = client
    }
    // Dispatch is the only pool user in this process. Close only its own
    // connection, after the durable reservation and before result persistence.
    pool.on('acquire', acquire)
    try {
      await assert.rejects(
        dispatch(wid, mid, 1, async () => {
          calls++
          const db = active!
          const ended = new Promise<void>((resolve) => db.once('end', resolve))
          db.connection.stream.destroy()
          await ended
          return { providerId: 'synthetic-acceptance' }
        })
      )
    } finally {
      pool.off('acquire', acquire)
    }
    const status = async () =>
      tenant(wid, async (c) => (await c.q('select status from messages where id=$1', [mid]))[0].status)
    assert.equal(calls, 1)
    assert.equal(await status(), 'sending')
    await dispatch(wid, mid, 2, async () => ({ providerId: String(++calls) }))
    assert.equal(calls, 1)
    assert.equal(await status(), 'uncertain')
  }))

test('a socket lost between queries rejects the transaction without crashing or repeating the callback', async () => {
  let calls = 0
  await assert.rejects(
    transaction(async (db) => {
      calls++
      const done = new Promise<void>((resolve) => db.once('end', resolve))
      db.connection.stream.destroy()
      await done
    }),
    { code: '08006' }
  )
  assert.equal(calls, 1)
  assert.equal((await transaction(async (db) => db.query('select 7 as value'))).rows[0].value, 7)
})
