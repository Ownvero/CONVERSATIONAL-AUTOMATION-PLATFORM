import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { tenant } from '../src/server/core'
import { searchAction } from '../src/server/search'

test('finder returns one recent matching excerpt per thread, literal handles and tenant-local records', async () =>
  fixture(async (wid) =>
    fixture(async (other) => {
      const lookup = (workspace: string, query: string) =>
        tenant(workspace, (c) => searchAction.run(c, { query }))

      const id = await tenant(wid, async (c) => {
        const [person] = await c.q(
          "insert into contacts(name,email) values('A_B','contact@example.test') returning id"
        )
        await c.q("insert into contacts(name) values('AxB')")
        const [profile] = await c.q(
          "insert into identities(contact_id,channel,address) values($1,'instagram','56789') returning id",
          [person.id]
        )
        const [thread] = await c.q(
          'insert into conversations(contact_id,identity_id) values($1,$2) returning id',
          [person.id, profile.id]
        )
        await c.q(
          `insert into messages(conversation_id,direction,body,created_at) values
          ($1,'in','First 25% offer',now()-interval '1 minute'),
          ($1,'out',repeat('start ',32)||'Second 25% offer'||repeat(' end',50),now()),
          ($1,'note','Private team note',now())`,
          [thread.id]
        )
        await c.q("insert into flows(name,draft) values('A_B','{}')")
        return thread.id
      })
      const items = await lookup(wid, '  a_b ')
      assert.deepEqual(
        items.map((x: { page: string }) => x.page),
        ['contacts', 'automations', 'inbox']
      )
      assert.equal(items[0].name, 'A_B')
      assert.equal(items[2].id, id)
      assert.equal(items[2].snippet, null)
      assert.equal((await lookup(wid, 'CONTACT@'))[0].snippet, 'contact@example.test')
      const results = await lookup(wid, '25% OFF')
      assert.equal(results.length, 1)
      assert.equal(results[0].channel, 'instagram')
      assert.equal(results[0].id, id)
      assert.match(results[0].snippet, /^….*Second 25% offer.*…$/)
      assert.ok(results[0].snippet.length <= 150)
      assert.deepEqual(await lookup(wid, '25_ offer'), [])
      assert.deepEqual(await lookup(wid, 'team note'), [])
      assert.deepEqual(await lookup(wid, ' '), [])
      assert.deepEqual(await lookup(other, 'a_b'), [])
      assert.deepEqual(await lookup(other, '25% offer'), [])
    })
  ))
