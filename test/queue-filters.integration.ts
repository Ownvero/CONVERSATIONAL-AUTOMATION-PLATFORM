import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { tenant } from '../src/server/core'
import { actions } from '../src/server/crm'

test('tag lookup preserves tenant, exact string, compound filter, replacement, rollback and erasure semantics', async () => {
  await fixture(async (wid) =>
    fixture(async (other) => {
      const tag = 'VIP_% ☕'
      const list = (workspace: string, filter = tag) =>
        tenant(workspace, (c) => actions['contacts/list'].run(c, { filters: { tag: filter, minScore: 30 } }))
      const [p] = await tenant(wid, (c) =>
        c.q(
          "insert into contacts(name,score,tags) values ('Example',42,$1),('Low',1,$2),('Similar',53,$3) returning id",
          [['First', tag, tag], [tag], ['VIP222 ☕']]
        )
      )
      assert.equal((await list(wid)).count, 1)
      assert.equal((await list(other)).count, 0)
      assert.equal((await list(wid, tag.toLowerCase())).count, 0)
      await assert.rejects(
        tenant(wid, async (c) => {
          await c.q("update contacts set tags='{}' where id=$1", [p.id])
          throw new Error('Roll back')
        }),
        /Roll back/
      )
      assert.equal((await list(wid)).rows[0].id, p.id)
      await tenant(wid, (c) => c.q("update contacts set tags=array['Changed'] where id=$1", [p.id]))
      assert.equal((await list(wid)).count, 0)
      assert.equal((await list(wid, 'Changed')).count, 1)
      await tenant(other, async (c) =>
        assert.equal((await c.q('select 1 from contact_tag_members')).length, 0)
      )
      await tenant(wid, async (c) => {
        await c.q('delete from contacts where id=$1', [p.id])
        assert.equal((await c.q('select 1 from contact_tag_members where contact_id=$1', [p.id])).length, 0)
      })
    })
  )
})
