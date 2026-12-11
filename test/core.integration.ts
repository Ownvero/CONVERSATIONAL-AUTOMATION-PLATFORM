import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { tenant, pool, seal, unseal, id } from '../src/server/core'
test('tenant isolation, outbox deduplication, rollbacks and immutable audit', async () =>
  fixture(async (a) =>
    fixture(async (b) => {
      const k = id()
      await tenant(a, async (c) => {
        await c.q("insert into contacts(name) values ('Private')")
        await c.emit('changed')
        await c.job('test', {}, k)
      })
      await Promise.all(Array.from({ length: 6 }, () => tenant(a, (c) => c.job('test', {}, k))))
      await tenant(b, async (c) => {
        assert.equal((await c.q('select * from contacts')).length, 0)
        assert.equal((await c.q('select * from events')).length, 0)
        assert.equal((await c.q('select * from workspaces')).length, 1)
        assert.equal((await c.q('select id from users')).length, 1)
      })
      await assert.rejects(tenant(b, (c) => c.q('insert into contacts(workspace_id) values($1)', [a])))
      await assert.rejects(tenant(a, (c) => c.q("update events set topic='changed'")))
      await assert.rejects(
        tenant(a, async (c) => {
          await c.job('test', {}, id())
          throw Error('rollback')
        })
      )
      assert.equal((await pool.query('select id from jobs where workspace_id=$1', [a])).rows.length, 1)
    })
  ))
test('AES-GCM tampering fails', () => {
  const s = seal('token')
  assert.equal(unseal(s), 'token')
  assert.throws(() => unseal((s[0] === 'g' ? 'h' : 'g') + s.slice(1)))
})
