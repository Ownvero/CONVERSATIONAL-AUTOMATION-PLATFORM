import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { buildAPI } from '../src/server/api'
import { actions } from '../src/server/auth'
import { origin, pool, tenant, hash, id } from '../src/server/core'

test('a team reset cannot change credentials shared across workspaces or outlive a membership', async () =>
  fixture(async (wid, owner) =>
    fixture(async (other, member) => {
      const app = await buildAPI({ realtime: false })
      try {
        const issue = () =>
          tenant(wid, (c) => {
            c.uid = owner
            return actions['team/reset-password'].run(c, { id: member })
          })
        const add = () =>
          pool.query("insert into members(workspace_id,user_id,role) values($1,$2,'agent')", [wid, member])
        const redeem = async (url: string) =>
          (
            await app.inject({
              method: 'POST',
              url: '/api/v1/auth/reset',
              headers: { origin, 'x-ownvero': '1' },
              payload: {
                email: member + '@example.test',
                token: url.split('#reset/')[1],
                next: 'temporary password for test',
              },
            })
          ).statusCode
        await add()
        await assert.rejects(issue(), /installation operator/)
        await pool.query('delete from members where workspace_id=$1 and user_id=$2', [other, member])
        const first = await issue()
        await pool.query("insert into members(workspace_id,user_id,role) values($1,$2,'owner')", [
          other,
          member,
        ])
        assert.equal(await redeem(first.url), 403)
        const key = hash(id())
        await pool.query(
          "insert into sessions(id,workspace_id,user_id,expires_at) values($1,$2,$3,now()+interval '1 hour')",
          [key, wid, member]
        )
        await pool.query('delete from members where user_id=$1', [member])
        await add()
        assert.equal(await redeem(first.url), 403)
        assert.equal((await pool.query('select id from sessions where id=$1', [key])).rowCount, 0)
        const [a, b] = await Promise.all([issue(), issue()])
        assert.deepEqual((await Promise.all([redeem(a.url), redeem(b.url)])).sort(), [200, 403])
      } finally {
        await app.close()
      }
    })
  ))
