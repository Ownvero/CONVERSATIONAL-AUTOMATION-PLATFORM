import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './support'
import { id, tenant } from '../src/server/core'
import { funnel } from '../src/server/funnel'
import { actions } from '../src/server/sales'

test('first-touch reporting deduplicates conversations and excludes unverified sales and cancelled bookings', async () => {
  await fixture(async (wid, uid) => {
    const slot = id()
    await tenant(wid, async (c) => {
      c.uid = uid
      const [p] = await c.q("insert into contacts(name,score) values('Taylor',60) returning id")
      for (const channel of ['instagram', 'webchat']) {
        const [identity] = await c.q(
          "insert into identities(contact_id,channel,address) values($1,$2,'profile') returning id",
          [p.id, channel]
        )
        const [thread] = await c.q(
          'insert into conversations(identity_id,contact_id) values($1,$2) returning id',
          [identity.id, p.id]
        )
        await c.q(
          `insert into messages(conversation_id,direction,meta,created_at) values($1,'in','{"mediaId":"101"}',now()-$2::int*interval '1 hour')`,
          [thread.id, channel === 'instagram' ? 2 : 1]
        )
        await c.q(
          "insert into messages(conversation_id,direction,status) values($1,'out','delivered'),($1,'note','received')",
          [thread.id]
        )
      }
      await c.q(
        "insert into conversions(name,contact_id,value,currency,source) values('Payment received',$1,200,'GBP','stripe')",
        [p.id]
      )
      const read = (options: any = {}) => funnel.run(c, options)
      const empty = await read()
      assert.equal(empty.sources[0].content, 'Post 101')
      assert.equal(empty.entered, 1)
      assert.equal(empty.answered, 1)
      assert.equal(empty.qualified, 1)
      assert.equal(empty.verified, 0)
      assert.deepEqual(empty.revenue, [])
      assert.equal((await read({ channel: 'webchat' })).entered, 0)
      const [service] = await c.q(
        "insert into sales_catalog(kind,name,currency,price,minutes) values('service','Consultation','GBP',1000,30) returning id"
      )
      await c.q(
        "insert into sales_slots(id,item_id,resource,starts_at,ends_at) values($1,$2,'Studio',now()+interval '1 day',now()+interval '25 hours')",
        [slot, service.id]
      )
      await actions['sales/book'].run(c, { contactId: p.id, slotId: slot, requestId: id() })
      const booked = await read()
      assert.equal(booked.converted, 1)
      assert.equal(booked.median_seconds, 7200)
      assert.equal((await read({ outcome: 'stripe' })).verified, 0)
      const other = await read({ threshold: 100 })
      assert.deepEqual([other.converted, other.verified], [0, 1])
      await c.q('update sales_bookings set cancelled=true')
      assert.equal((await read()).verified, 0)
    })
    await fixture(async (other) =>
      tenant(other, async (c) => {
        const result = await funnel.run(c, {})
        assert.equal(result.entered, 0)
        assert.deepEqual(result.sources, [])
      })
    )
  })
})
