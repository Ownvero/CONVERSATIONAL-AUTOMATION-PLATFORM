import { fixture } from './support'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { actions, handleJob, routes, suppressContact, seedCRM } from '../src/server/crm'
import { type Ctx, id, tenant } from '../src/server/core'
import { dispatch } from '../src/server/deliveries'
const act = (c: Ctx, path: string, b: any = {}) => actions[path].run(c, b)
async function prepare(c: Ctx) {
  const [{ id: connectionId }] = await c.q(
    "insert into connections(channel,account,name,status) values('email','updates@example.test','Email','connected') returning id"
  )
  const { id: person } = await act(c, 'contacts/add', {
    name: 'Alex Che',
    email: 'alex@example.test',
    tags: ['VIP'],
    score: 55,
    source: 'Event',
    fields: { city: 'London' },
  })
  const { id: identityId } = await act(c, 'contacts/link', {
    id: person,
    connectionId,
    source: 'verified ownership',
  })
  await act(c, 'contacts/consent', {
    id: person,
    identityId,
    source: 'confirmed via paper form',
    status: 'granted',
  })
  return { person, identityId, connectionId }
}
function draft(connectionId: string) {
  return {
    name: 'Workshop',
    connectionId,
    rate: 30,
    steps: [
      { subject: 'Workshop', body: 'Hi {{name}}', delay: 0, b: 'Hi {{first_name}}' },
      { subject: 'Reminder', body: 'Come along', delay: 5 },
    ],
    filters: { tag: 'VIP', field: 'city', equals: 'London' },
  }
}

test('CRM contacts, segmentation, consent, duplicate reconciliation, retained opt-out and tenant boundaries', async () => {
  await fixture(async (wid, uid) =>
    fixture(async (other) => {
      const p = await tenant(wid, async (c) => {
        c.uid = uid
        const v = await prepare(c)
        await c.q('update identities set last_inbound=now() where id=$1', [v.identityId])
        const filters = {
          q: 'alex',
          channel: 'email',
          recentDays: 5,
          minScore: 35,
          tag: 'VIP',
          field: 'city',
          equals: 'London',
          source: 'Event',
        }
        const result = await act(c, 'contacts/list', { filters })
        assert.equal(result.count, 1)
        assert.equal((await act(c, 'contacts/list', { filters: { q: '%' } })).count, 0)
        const s = await act(c, 'contacts/segment', { name: 'Workshop', filters })
        assert.equal((await act(c, 'contacts/options')).segments[0].id, s.id)
        const { id: from } = await act(c, 'contacts/add', {
          name: 'Alex',
          email: 'alex@example.test',
          tags: ['Workshop'],
        })
        assert.equal((await act(c, 'contacts/list', { filters: { duplicates: true } })).count, 2)
        await act(c, 'contacts/merge', { id: v.person, from, confirm: 'Alex' })
        const detail = await act(c, 'contacts/detail', { id: v.person })
        assert.equal(detail.person.tags.length, 2)
        const update = {
          ...detail.person,
          updated_at: detail.person.updated_at.toISOString(),
          stage: 'Qualified',
        }
        await act(c, 'contacts/update', update)
        assert.equal((await act(c, 'contacts/list', { filters: { stage: 'Qualified' } })).count, 1)
        return v
      })
      await assert.rejects(
        tenant(other, (c) => act(c, 'contacts/detail', { id: p.person })),
        /not found/
      )
      await tenant(wid, async (c) => {
        c.uid = uid
        await suppressContact(c, p.person, 'STOP')
        const detail = await act(c, 'contacts/portable', { id: p.person })
        assert.ok(detail.person.suppressed)
        assert.equal(detail.identities[0].consent, 'revoked')
        await act(c, 'contacts/delete', { id: p.person, confirm: detail.person.name })
        const { id: again } = await act(c, 'contacts/add', { name: 'Alex', email: 'alex@example.test' })
        const { id: identityId } = await act(c, 'contacts/link', {
          id: again,
          connectionId: p.connectionId,
          source: 'Verified',
        })
        assert.equal((await act(c, 'contacts/detail', { id: again })).person.suppressed, true)
        await act(c, 'contacts/restore', { id: again, source: 'New signed request' })
        await act(c, 'contacts/consent', {
          id: again,
          identityId,
          status: 'granted',
          source: 'New signed request',
        })
        assert.equal((await act(c, 'contacts/detail', { id: again })).identities[0].consent, 'granted')
      })
    })
  )
})

test('CSV preview, import, exclusion and inactivity purge', async () => {
  await fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const csv =
        'email,name,company,consent\nme@example.test,Alex,Builders,yes\nME@example.test,Alex,Builders,yes'
      const preview = await act(c, 'contacts/import', { csv })
      assert.equal(preview.count, 1)
      assert.equal(preview.skipped, 1)
      assert.equal((await act(c, 'contacts/list')).count, 0)
      await act(c, 'contacts/import', { csv, confirm: true })
      assert.equal((await act(c, 'contacts/import', { csv })).count, 0)
      assert.match((await act(c, 'contacts/export', { format: 'ownvero_crm' })).csv, /Builders/)
      assert.equal((await c.q('select * from identities')).length, 0)
      await c.q("update contacts set updated_at=now()-interval '45 days'")
      const { ids } = await act(c, 'contacts/retention', { days: 30 })
      assert.equal(ids.length, 1)
      assert.equal((await act(c, 'contacts/retention', { days: 30, ids, confirm: 'DELETE' })).deleted, 1)
    })
  )
})

test('A/B sequence selects an eligible contact, queues once, advances after acceptance, and honors suppression', async () => {
  await fixture(async (wid, uid) => {
    const out = await tenant(wid, async (c) => {
      c.uid = uid
      const p = await prepare(c)
      const d = draft(p.connectionId)
      const pre = await act(c, 'campaigns/preview', d)
      assert.equal(pre.eligible, 1)
      assert.equal(pre.sample[0].steps[0].b.body, 'Hi Alex\n\nUnsubscribe · [unsubscribe link]')
      const campaignId = id()
      await act(c, 'campaigns/create', { ...d, requestId: campaignId, mode: 'launch', expectedEligible: 1 })
      await handleJob(c, 'crm.tick', { campaignId })
      await handleJob(c, 'crm.tick', { campaignId })
      const messages = await c.q('select * from messages where campaign_id=$1', [campaignId])
      assert.equal(messages.length, 1)
      assert.ok(messages[0].meta.unsubscribeUrl)
      return { ...p, campaignId, mid: messages[0].id, url: messages[0].meta.unsubscribeUrl }
    })
    await dispatch(wid, out.mid, 1, async () => ({ providerId: 'local-test' }))
    await tenant(wid, async (c) => {
      const { campaignId } = out
      await handleJob(c, 'crm.tick', { campaignId })
      const [s] = await c.q('select * from campaign_targets where campaign_id=$1 and step=1', [campaignId])
      assert.equal(s.status, 'waiting')
      await c.q('update campaign_targets set due_at=now() where id=$1', [s.id])
      const event = await act(c, 'contacts/convert', {
        id: out.person,
        name: 'Booked',
        value: 12,
        currency: 'GBP',
        externalId: 'booking-42',
      })
      assert.equal(event.campaign_id, campaignId)
      await suppressContact(c, out.person, 'STOP')
      await handleJob(c, 'crm.tick', { campaignId })
      const report = await act(c, 'campaigns/report', { id: campaignId })
      assert.equal(report.groups.find((g: any) => g.step === 1).status, 'blocked')
      assert.equal(report.conversions[0].amount, '12.00')
      assert.equal((await act(c, 'campaigns/preview', draft(out.connectionId))).eligible, 0)
    })
  })
})

test('test recipient uses the regular queue and cancellation blocks a reserved message', async () => {
  await fixture(async (wid, uid) => {
    const mid = await tenant(wid, async (c) => {
      c.uid = uid
      const p = await prepare(c),
        campaignId = id()
      await act(c, 'campaigns/create', {
        ...draft(p.connectionId),
        requestId: campaignId,
        mode: 'test',
        identityId: p.identityId,
      })
      await handleJob(c, 'crm.tick', { campaignId })
      await act(c, 'campaigns/cancel', { id: campaignId })
      return (await c.q('select id from messages where campaign_id=$1', [campaignId]))[0].id
    })
    let called = false
    await dispatch(wid, mid, 1, async () => {
      called = true
      return { providerId: 'never' }
    })
    assert.equal(called, false)
    await tenant(wid, async (c) => {
      assert.equal((await c.q('select status from messages where id=$1', [mid]))[0].status, 'blocked')
    })
  })
})

test('progressive form sessions are tamper-resistant, replay-safe and never grant marketing permission', async () => {
  await fixture(async (wid, uid) => {
    const app = Fastify()
    routes(app)
    try {
      const url = await tenant(wid, async (c) => {
        c.uid = uid
        const { id } = await act(c, 'forms/create', {
          name: '<script>hello</script>',
          consent: 'Contact me',
          tag: 'Workshop',
          threshold: 50,
          questions: [
            {
              field: 'timing',
              label: 'When?',
              options: [
                { answer: 'Soon', points: 50 },
                { answer: 'Later', points: 15 },
              ],
            },
          ],
        })
        const { url, qr } = await act(c, 'forms/link', { id, ref: 'event' })
        assert.match(qr, /^data:image\/png;base64,/)
        const u = new URL(url)
        return u.pathname + u.search
      })
      const view = await app.inject({ method: 'GET', url })
      assert.equal(view.statusCode, 200)
      assert.ok(!view.body.includes('<script>'))
      const state = (s: string) => s.match(/name="state" value="([^"]+)"/)?.[1]!
      const next = await app.inject({
        method: 'POST',
        url,
        payload: { state: state(view.body), answer: '0' },
      })
      const payload = { state: state(next.body), name: 'Ada', email: 'ada@example.test', consent: 'yes' }
      const results = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url, payload })))
      assert.ok(results.every((x) => x.statusCode === 200 && x.body.includes('Thank you')))
      const bad = await app.inject({ method: 'POST', url, payload: { ...payload, state: 'bad' } })
      assert.ok(bad.statusCode >= 400)
      await tenant(wid, async (c) => {
        const rows = await act(c, 'contacts/list', { filters: { source: 'event', stage: 'Qualified' } })
        assert.equal(rows.count, 1)
        const item = await act(c, 'contacts/detail', { id: rows.rows[0].id })
        assert.equal(item.person.fields.timing, 'Soon')
        assert.equal(item.consents[0].status, 'requested')
        assert.equal(item.identities.length, 0)
        const forms = await act(c, 'forms/list')
        assert.equal(forms[0].submissions, 1)
        c.demo = true
        await seedCRM(c)
      })
    } finally {
      await app.close()
    }
  })
})

test('unsubscribe GET is passive, POST revokes consent and duplicate POST is harmless', async () => {
  await fixture(async (wid, uid) => {
    const ctx = await tenant(wid, async (c) => {
      c.uid = uid
      const p = await prepare(c),
        campaignId = id()
      await act(c, 'campaigns/create', {
        ...draft(p.connectionId),
        requestId: campaignId,
        mode: 'launch',
        expectedEligible: 1,
      })
      await handleJob(c, 'crm.tick', { campaignId })
      const [msg] = await c.q('select meta from messages')
      return { ...p, url: new URL(msg.meta.unsubscribeUrl) }
    })
    const app = Fastify()
    routes(app)
    try {
      const url = ctx.url.pathname + ctx.url.search
      const view = await app.inject({ url, method: 'GET' })
      assert.equal(view.statusCode, 200)
      await tenant(wid, async (c) =>
        assert.equal((await act(c, 'contacts/detail', { id: ctx.person })).person.suppressed, false)
      )
      const wrong = await app.inject({ method: 'POST', url: url.replace(wid, id()) })
      assert.ok(wrong.statusCode >= 400)
      const responses = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url })))
      assert.ok(responses.every((r) => r.statusCode === 200))
      await tenant(wid, async (c) => {
        const p = await act(c, 'contacts/detail', { id: ctx.person })
        assert.equal(p.person.suppressed, true)
        assert.equal(p.consents.filter((s: any) => s.status === 'suppressed').length, 1)
      })
    } finally {
      await app.close()
    }
  })
})

test('approved WhatsApp templates are mandatory and checked again when the audience is queued', async () => {
  await fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const { person } = await prepare(c)
      const [{ id: connectionId }] = await c.q(
        "insert into connections(channel,account,name,status) values('whatsapp','12345678','WA','connected') returning id"
      )
      await c.q(
        "insert into identities(contact_id,connection_id,address,channel,consent) values($1,$2,'447911555555','whatsapp','granted')",
        [person, connectionId]
      )
      const d = {
        name: 'Workshop',
        rate: 5,
        connectionId,
        steps: [{ body: 'Welcome', delay: 0, template: { name: 'hello', language: 'en' } }],
      }
      await assert.rejects(act(c, 'campaigns/preview', d), /approved/)
      await c.q(
        "insert into whatsapp_templates(connection_id,provider_id,name,language,status,category,body,usable) values($1,'1234','hello','en','APPROVED','MARKETING','Welcome',true)",
        [connectionId]
      )
      assert.equal((await act(c, 'campaigns/preview', d)).eligible, 1)
      const campaignId = id()
      await act(c, 'campaigns/create', { ...d, mode: 'launch', expectedEligible: 1, requestId: campaignId })
      await c.q("update whatsapp_templates set status='PAUSED'")
      await handleJob(c, 'crm.tick', { campaignId })
      assert.equal((await act(c, 'campaigns/report', { id: campaignId })).groups[0].status, 'blocked')
      assert.equal((await c.q('select id from messages')).length, 0)
    })
  )
})

test('future schedule, replay protection, draft replacement and competing ticks', async () => {
  await fixture(async (wid, uid) => {
    const campaignId = id()
    await tenant(wid, async (c) => {
      c.uid = uid
      const p = await prepare(c),
        draftId = id()
      const d = { ...draft(p.connectionId), scheduledAt: new Date(Date.now() + 3600000).toISOString() }
      await act(c, 'campaigns/create', { ...d, mode: 'draft', requestId: draftId })
      await act(c, 'campaigns/create', {
        ...d,
        draftId,
        mode: 'launch',
        expectedEligible: 1,
        requestId: campaignId,
      })
      assert.equal((await act(c, 'campaigns/list')).length, 1)
      await handleJob(c, 'crm.tick', { campaignId })
      assert.equal((await c.q('select * from messages')).length, 0)
      await assert.rejects(
        act(c, 'campaigns/create', { ...d, mode: 'launch', expectedEligible: 1, requestId: campaignId }),
        /already processed/
      )
      await c.q("update campaigns set scheduled_at=now()-interval '1 minute'")
      await c.q("update campaign_targets set due_at=now()-interval '1 minute'")
    })
    await Promise.all([1, 2, 3].map(() => tenant(wid, (c) => handleJob(c, 'crm.tick', { campaignId }))))
    await tenant(wid, async (c) => {
      assert.equal((await c.q('select * from messages')).length, 1)
      assert.equal((await c.q("select * from jobs where kind='send'")).length, 1)
    })
  })
})
