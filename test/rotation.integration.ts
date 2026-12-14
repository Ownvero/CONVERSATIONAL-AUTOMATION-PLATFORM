import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { rotateKeys } from '../scripts/rotate-keys'
import { seal, unseal, tenant, pool } from '../src/server/core'
import { fixture } from './support'

test('rotation visits encrypted gateway fields, OAuth grants and pending callbacks atomically', async () => {
  // The operator command covers the whole installation. Refuse any unrelated data.
  assert.equal(
    (await pool.query('select from workspaces limit 1')).rowCount,
    0,
    'Use an empty disposable test database'
  )
  await fixture(async (wid, uid) => {
    const original = process.env.MASTER_KEY,
      prior = process.env.MASTER_KEY_PREVIOUS
    try {
      const ciphertext = seal('temporary')
      await tenant(wid, async (c) => {
        const [n] = await c.q(
          "insert into connections(channel,secret) values ('instagram',$1) returning id",
          [ciphertext]
        )
        await c.q("insert into channel_events(connection_id,event_key,payload) values ($1,'sample',$2)", [
          n.id,
          ciphertext,
        ])
        await c.q(
          "insert into channel_oauth(user_id,channel,state_hash,payload,expires_at) values ($1,'instagram','sample',$2,now())",
          [uid, ciphertext]
        )
        await c.q('insert into ai_gateways(providers) values($1)', [
          JSON.stringify([{ secret: ciphertext, provider: 'test' }, { secret: '' }]),
        ])
        await c.q("insert into sales_gateways(live,secret) values(false,'broken')")
      })
      process.env.MASTER_KEY_PREVIOUS = original
      process.env.MASTER_KEY = randomBytes(32).toString('hex')
      await assert.rejects(rotateKeys())
      assert.equal(
        (await pool.query('select secret from connections where workspace_id=$1', [wid])).rows[0].secret,
        ciphertext
      )
      await pool.query('update sales_gateways set secret=$1 where workspace_id=$2', [ciphertext, wid])
      const result = await rotateKeys()
      assert.equal(result['channel_oauth.payload'], 1)
      assert.equal(result['channel_events.payload'], 1)
      delete process.env.MASTER_KEY_PREVIOUS
      assert.throws(() => unseal(ciphertext))
      const row = (await pool.query('select providers from ai_gateways where workspace_id=$1', [wid])).rows[0]
      assert.equal(unseal(row.providers[0].secret), 'temporary')
      assert.equal(row.providers[0].provider, 'test')
      assert.equal(row.providers[1].secret, '')
    } finally {
      process.env.MASTER_KEY = original
      if (prior) process.env.MASTER_KEY_PREVIOUS = prior
      else delete process.env.MASTER_KEY_PREVIOUS
    }
  })
})
