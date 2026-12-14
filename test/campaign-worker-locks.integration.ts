import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { id, tenant } from '../src/server/core'
import { campaigns, handleJob } from '../src/server/crm-campaigns'

test('campaign workers take shared conversation locks in a common order even when recipient deadlines disagree', async () =>
  fixture(async (wid, uid) => {
    const first = id(),
      second = id()
    await tenant(wid, async (c) => {
      c.uid = uid
      const [connection] = await c.q(
        "insert into connections(channel,account,status) values('email','fixture@example.test','connected') returning id"
      )
      await c.q(
        `with audience as (
       insert into contacts(name,email) select 'Contact '||n,'subscriber'||n||'@example.test' from generate_series(1,8) n returning id,email
     ) insert into identities(contact_id,connection_id,channel,address,consent)
       select id,$1,'email',email,'granted' from audience`,
        [connection.id]
      )
      for (const requestId of [first, second])
        await campaigns['campaigns/create'].run(c, {
          connectionId: connection.id,
          requestId,
          mode: 'launch',
          expectedEligible: 8,
          name: 'Overlap',
          rate: 60,
          steps: [{ body: 'Fixture', subject: 'Update', delay: 0 }],
        })
      await c.q(
        `with ranked as (
       select id,row_number() over(partition by campaign_id order by identity_id) n from campaign_targets
     ) update campaign_targets t set due_at=now()-interval '1 minute'+interval '1 second'*
       (case when t.campaign_id=$1 then r.n else -r.n end) from ranked r where t.id=r.id`,
        [first]
      )
    })
    // Record the real UPSERT order too. The regression must be observable even
    // when one transaction happens to finish before the second starts.
    const orders = await Promise.all(
      [first, second].map((campaignId) =>
        tenant(wid, async (c) => {
          const order: string[] = []
          const query = c.q
          c.q = (sql, params) => {
            if (sql.includes('insert into conversations(')) order.push(params![1])
            return query(sql, params)
          }
          await handleJob(c, 'crm.tick', { campaignId })
          return order
        })
      )
    )
    assert.equal(orders[0].length, 8)
    assert.deepEqual(orders[0], orders[1])
    await tenant(wid, async (c) => {
      const [totals] = await c.q(
        'select count(*)::int messages,count(distinct conversation_id)::int conversations from messages'
      )
      assert.deepEqual(totals, { messages: 16, conversations: 8 })
    })
  }))
