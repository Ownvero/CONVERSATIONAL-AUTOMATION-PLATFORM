/**
 * Seed an isolated temporary tenant in a migrated development DB. Deliberately
 * roll back all benchmark rows, including jobs. No worker or network needed.
 * Use a quiet test DB. PostgreSQL can retain dead tuples until vacuum runs.
 */
import { fixture } from '../test/support'
import { tenant, id } from '../src/server/core'
import { actions } from '../src/server/crm'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
const size = Number(process.argv[2] || 10000)
assert.ok(
  Number.isSafeInteger(size) && size >= 1000 && size <= 200000 && size % 100 === 0,
  'Choose 1,000–200,000 contacts in multiples of 100'
)
const rollback = Error('Rollback benchmark tenant')
await fixture(async (wid, uid) => {
  try {
    await tenant(wid, async (c) => {
      c.uid = uid
      const postgres = (await c.q('show server_version'))[0].server_version
      const stats: Record<string, unknown> = {
        node: process.version,
        postgres,
        cpus: availableParallelism(),
        contacts: size,
        identities: size / 10,
      }
      const t = performance.now()
      const [{ id: connectionId }] = await c.q(
        "insert into connections(channel,account,status) values('email','updates@example.test','connected') returning id"
      )
      await c.q(
        `insert into contacts(name,email,score,tags,source,stage,created_at)
 select 'Sample '||n,'contact'||n||'@example.test',mod(n,100),array[case when mod(n,10)=0 then 'Workshop' else 'Newsletter' end],
 'Seed',case when mod(n,100)>=50 then 'Qualified' else 'Lead' end,now()-n*interval '1 second'
 from generate_series(1,$1::int) n`,
        [size]
      )
      await c.q(
        `insert into identities(contact_id,connection_id,address,channel,consent,last_inbound)
 select id,$1,email,'email',case when score=0 then 'unknown' else 'granted' end,created_at
 from contacts where workspace_id=$2 and tags @> array['Workshop']`,
        [connectionId, wid]
      )
      stats.setupMs = Math.round(performance.now() - t)
      const d = {
        name: 'Benchmark',
        connectionId,
        steps: [{ subject: 'Workshop', body: 'Hello {{name}}', delay: 0 }],
        rate: 10,
        filters: { tag: 'Workshop' },
      }
      async function measure(key: string, fn: () => Promise<void>) {
        const times: number[] = []
        for (let i = 0; i < 5; i++) {
          const start = performance.now()
          await fn()
          times.push(+(performance.now() - start).toFixed(1))
        }
        times.sort((a, b) => a - b)
        stats[key] = { medianMs: times[2], maxMs: times[4] }
      }
      await measure('firstPageAndCount', async () => {
        const rows = await actions['contacts/list'].run(c, {})
        assert.equal(rows.count, size)
        assert.equal(rows.rows.length, 30)
      })
      await measure('segmentAndCount', async () => {
        const matches = await actions['contacts/list'].run(c, {
          filters: { tag: 'Workshop', minScore: 50, channel: 'email', recentDays: 7 },
        })
        assert.equal(matches.count, size / 20)
      })
      await measure('substringSearch', async () => {
        const matches = await actions['contacts/list'].run(c, { filters: { q: 'contact999@example.test' } })
        assert.equal(matches.count, 1)
      })
      await measure('audiencePreview', async () => {
        const preview = await actions['campaigns/preview'].run(c, d)
        assert.equal(preview.matched, size / 10)
        assert.equal(preview.eligible, (size * 9) / 100)
      })
      const launched = performance.now()
      const r = await actions['campaigns/create'].run(c, {
        ...d,
        mode: 'launch',
        requestId: id(),
        expectedEligible: (size * 9) / 100,
      })
      assert.equal(r.count, (size * 9) / 100)
      stats.snapshot = { recipients: r.count, ms: Math.round(performance.now() - launched) }
      console.log(JSON.stringify(stats, null, 2))
      throw rollback
    })
  } catch (error) {
    if (error !== rollback) throw error
  }
})
