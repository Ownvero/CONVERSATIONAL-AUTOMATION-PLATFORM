import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { fixture } from './support'
import { id, tenant, type Ctx } from '../src/server/core'
import { actions, deliverEvent } from '../src/server/integrations'

async function add(c: Ctx, kind: string, secret = id(), extras = {}) {
  return actions['integrations/add'].run(c, {
    name: kind,
    kind,
    url: 'https://example.org',
    secret,
    ...extras,
  })
}
async function person(c: Ctx) {
  return (
    await c.q(
      "insert into contacts(name,email) values('A Tester','person@example.org') returning id,updated_at"
    )
  )[0]
}
async function queue(c: Ctx, input: Record<string, unknown>) {
  return actions['integrations/handoff'].run(c, input)
}
function draft(integrationId: string, p: any) {
  return {
    integrationId,
    requestId: id(),
    contactId: p.id,
    updatedAt: p.updated_at.toISOString(),
    approved: true,
    kind: 'ownvero_sign',
    templateId: id(),
    title: 'Pilot',
  }
}
function response(body: unknown, status = 200) {
  return { status, body: JSON.stringify(body), headers: {}, bytes: Buffer.alloc(0) }
}

test('a reviewed agreement queues once, creates a draft only and requires matching signed evidence', async () =>
  fixture(async (wid, uid) => {
    const remote = id(),
      secret = id()
    const row = await tenant(wid, async (c) => {
      c.uid = uid
      const i = await add(c, 'ownvero_sign', secret)
      const p = await person(c),
        input = draft(i.id, p)
      await assert.rejects(queue(c, { ...input, approved: false }))
      await assert.rejects(queue(c, { ...input, send: true }))
      const r = await queue(c, input)
      assert.equal((await queue(c, input)).id, r.id)
      await assert.rejects(queue(c, { ...input, title: 'A different agreement' }))
      const jobs = await c.q("select payload from jobs where kind='integration'")
      assert.deepEqual(jobs, [{ payload: { handoffId: r.id } }])
      assert.ok(
        !JSON.stringify(await c.q('select * from integration_handoffs')).includes('person@example.org')
      )
      return { id: r.id, template: input.templateId }
    })
    let calls = 0
    for (let attempt = 0; attempt < 2; attempt++)
      await tenant(wid, (c) =>
        deliverEvent(c, { handoffId: row.id }, async (url, opts) => {
          calls++
          assert.equal(url, 'https://example.org/api/v1/templates/' + row.template + '/envelopes')
          assert.equal(opts?.headers?.Authorization, 'Bearer ' + secret)
          assert.equal(opts?.headers?.['Idempotency-Key'], row.id)
          assert.deepEqual(JSON.parse(opts!.body!), {
            title: 'Pilot',
            signers: [{ name: 'A Tester', email: 'person@example.org' }],
            metadata: { ownveroRequest: row.id },
          })
          return response(
            { object: 'envelope', id: remote, metadata: { ownveroRequest: row.id }, status: 'draft' },
            201
          )
        })
      )
    assert.equal(calls, 1)
    await tenant(wid, async (c) => {
      c.uid = uid
      const { reconcile } = await import('../src/server/handoffs')
      const data = {
        object: 'envelope',
        id: remote,
        metadata: { ownveroRequest: row.id },
        status: 'completed',
        completedAt: new Date().toISOString(),
        files: { signed: '/signed' },
      }
      await assert.rejects(reconcile(c, row.id, async () => response({ ...data, id: id() })))
      await assert.rejects(reconcile(c, row.id, async () => response({ ...data, files: { signed: null } })))
      const valid = await reconcile(c, row.id, async (url, opts) => {
        assert.equal(url, 'https://example.org/api/v1/envelopes/' + remote)
        assert.equal(opts?.method, 'GET')
        return response(data)
      })
      assert.equal(valid.status, 'completed')
    })
  }))

test('ambiguous writes are quarantined and suppression, removal, changed contacts and other tenants stop dispatch', async () =>
  fixture(async (wid, uid) =>
    fixture(async (other, otherUser) => {
      const items = await tenant(wid, async (c) => {
        c.uid = uid
        const list = []
        for (let n = 0; n < 5; n++) {
          const i = await add(c, 'ownvero_sign'),
            p = await person(c),
            input = draft(i.id, p)
          const { id } = await queue(c, input)
          list.push({ id, input })
        }
        await c.q('update contacts set suppressed=true where id=$1', [list[0].input.contactId])
        await c.q("update contacts set name='Changed',updated_at=clock_timestamp() where id=$1", [
          list[1].input.contactId,
        ])
        await actions['integrations/remove'].run(c, { id: list[2].input.integrationId })
        await c.q("update integration_handoffs set created_at=now()-interval '1 day' where id=$1", [
          list[3].id,
        ])
        return list
      })
      let attempts = 0
      const fail = async () => {
        attempts++
        throw Error('network interrupted')
      }
      await tenant(other, async (c) => {
        c.uid = otherUser
        await assert.rejects(queue(c, items[0].input))
        await deliverEvent(c, { handoffId: items[4].id }, fail)
        assert.deepEqual(await c.q('select * from integration_handoffs'), [])
      })
      for (const item of [...items, items[4]])
        await tenant(wid, (c) => deliverEvent(c, { handoffId: item.id }, fail))
      assert.equal(attempts, 1)
      await tenant(wid, async (c) => {
        const jobs = await c.q('select status from integration_handoffs order by status')
        assert.deepEqual(
          jobs.map((x) => x.status),
          ['cancelled', 'cancelled', 'uncertain', 'uncertain']
        )
      })
    })
  ))

test('signed CRM projection returns a reviewable result, with no instruction or tool execution', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const signingKey = id(),
        token = id(),
        agentId = id(),
        remote = id()
      const i = await add(c, 'workforce', token, { signingKey, agentId })
      const p = await person(c)
      const r = await queue(c, {
        integrationId: i.id,
        requestId: id(),
        contactId: p.id,
        updatedAt: p.updated_at.toISOString(),
        approved: true,
        kind: 'workforce',
      })
      let captured: any
      await deliverEvent(c, { handoffId: r.id }, async (url, opts) => {
        captured = { url, opts }
        return response({ ok: true, result: { id: remote } })
      })
      const { url, opts } = captured
      assert.equal(url, 'https://example.org/api/webhook')
      assert.equal(opts.headers.Authorization, 'Bearer ' + token)
      assert.equal(
        opts.headers['X-OV-Signature'],
        createHmac('sha256', signingKey)
          .update(opts.headers['X-OV-Timestamp'] + '.' + opts.body)
          .digest('hex')
      )
      assert.deepEqual(JSON.parse(opts.body), {
        type: 'run',
        id: agentId,
        channel: 'hubspot',
        key: r.id,
        input: {
          results: [
            { id: p.id, archived: false, properties: { email: 'person@example.org', company: null } },
          ],
        },
      })
      const { reconcile } = await import('../src/server/handoffs')
      const data = { title: 'Check', body: 'Review missing company', evidence: ['sample'] }
      const result = await reconcile(c, r.id, async () =>
        response({
          id: remote,
          status: { state: 'TASK_STATE_COMPLETED' },
          artifacts: [{ parts: [{ data }] }],
        })
      )
      assert.deepEqual(result.review, data)
      const review = actions['integrations/review'].run
      await assert.rejects(review(c, { id: r.id, digest: '1'.repeat(64) }))
      assert.deepEqual(await review(c, { id: r.id, digest: result.digest }), { id: r.id })
      await assert.rejects(review(c, { id: r.id, digest: result.digest }))
      const list = JSON.stringify(await actions['integrations/list'].run(c, {}))
      for (const privateValue of [token, signingKey, data.body, 'person@example.org'])
        assert.ok(!list.includes(privateValue))
    })
  ))

test('support escalation transmits only approved text and reconciles case and commitment counts without notes', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const i = await add(c, 'service'),
        p = await person(c),
        customer = id(),
        remote = id()
      const r = await queue(c, {
        integrationId: i.id,
        requestId: id(),
        contactId: p.id,
        updatedAt: p.updated_at.toISOString(),
        approved: true,
        kind: 'service',
        customer,
        title: 'Delivery',
        summary: 'Customer requests a callback',
      })
      let captured: any
      await deliverEvent(c, { handoffId: r.id }, async (url, opts) => {
        captured = { url, opts }
        return response({ id: remote })
      })
      assert.equal(captured.url, 'https://example.org/api/v1/commands')
      assert.deepEqual(JSON.parse(captured.opts.body), {
        op: 'create',
        customer,
        subject: 'Delivery',
        body: 'Customer requests a callback',
        channel: 'api',
      })
      const { reconcile } = await import('../src/server/handoffs')
      const result = await reconcile(c, r.id, async (url) => {
        assert.equal(url, 'https://example.org/api/v1/ticket?id=' + remote)
        return response({
          ticket: { id: remote, status: 'pending' },
          commitments: [
            { completed_at: null, overdue: true },
            { completed_at: null, overdue: false },
          ],
          messages: [{ note: true, body: 'private' }],
        })
      })
      assert.equal(result.status, 'pending')
      assert.deepEqual(result.commitments, { open: 2, overdue: 1 })
      assert.ok(!JSON.stringify(result).includes('private'))
    })
  ))

test('Ownvero Rank signs only form acquisitions and linked settled GBP orders, with stable remote references', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const secret = id(),
        url = 'https://example.org/api/webhooks/ownvero-crm/project_1'
      const i = await add(c, 'ownvero_rank', secret, { url }),
        p = await person(c),
        form = id(),
        entry = id(),
        order = id(),
        item = id()
      await c.q("insert into crm_forms(id,name,questions,threshold) values($1,'Guide','[]',10)", [form])
      await c.q('insert into crm_entries(id,form_id,contact_id,requested_opt_in) values($1,$2,$3,false)', [
        entry,
        form,
        p.id,
      ])
      await c.q(
        "insert into sales_catalog(id,name,kind,currency,price,available) values($1,'Handbook','product','GBP',1521,1)",
        [item]
      )
      await c.q(
        "insert into sales_orders(id,request_id,contact_id,item_id,name,currency,price,live,gateway_revision,status,settled_at) values($1,$2,$3,$4,'Handbook','GBP',1521,true,$5,'paid',now())",
        [order, id(), p.id, item, id()]
      )
      await c.q(
        "insert into conversions(id,contact_id,name,value,currency,evidence) values($1,$2,'Handbook',15.21,'GBP','stripe')",
        [order, p.id]
      )
      await c.emit('contact.created', { contactId: p.id })
      await c.emit('conversion.created', { contactId: p.id, id: order, evidence: 'stripe' })
      await c.emit('conversion.created', { contactId: p.id, id: id(), evidence: 'stripe' })
      const requests: any[] = []
      const jobs = await c.q(
        "select payload from jobs where kind='integration' and payload->>'integrationId'=$1",
        [i.id]
      )
      assert.equal(jobs.length, 3)
      for (const { payload } of jobs)
        await deliverEvent(c, payload, async (endpoint, opts) => {
          requests.push({ endpoint, ...opts })
          return response({ accepted: true, id: 'rev_1', duplicate: false }, 201)
        })
      assert.equal(requests.length, 2)
      for (const r of requests) {
        assert.equal(r.endpoint, url)
        assert.equal(
          r.headers['X-Ownvero-Rank-Signature'],
          'sha256=' +
            createHmac('sha256', secret)
              .update(r.headers['X-Ownvero-Rank-Timestamp'] + '.' + r.body)
              .digest('hex')
        )
        assert.equal(r.headers['X-Ownvero-Rank-Timestamp'].length, 13)
        assert.ok(!r.body.includes(p.id))
        const data = JSON.parse(r.body)
        assert.equal(data.valuePence, data.eventType === 'conversion' ? 1521 : 0)
        assert.equal(data.externalRef, 'ownvero:' + (data.eventType === 'conversion' ? order : entry))
        assert.ok(data.landingUrl.endsWith('/api/v1/forms/' + wid + '/' + form))
      }
    })
  ))

test('only confirmed email unsubscribe POSTs reach the optional Ownvero CRM suppression route once', async () =>
  fixture(async (wid, uid) => {
    const { default: Fastify } = await import('fastify')
    const { routes } = await import('../src/server/crm')
    const { unsubscribe } = await import('../src/server/crm-forms')
    const secret = id()
    const link = await tenant(wid, async (c) => {
      c.uid = uid
      const p = await person(c)
      const [i] = await c.q(
        "insert into identities(contact_id,channel,address,consent) values($1,'email','person@example.org','granted') returning id",
        [p.id]
      )
      await add(c, 'ownvero-crm-suppression', secret)
      return new URL(unsubscribe(wid, i.id))
    })
    const app = Fastify()
    routes(app)
    try {
      const url = link.pathname + link.search
      await app.inject({ url, method: 'GET' })
      await tenant(wid, async (c) =>
        assert.equal((await c.q("select * from jobs where kind='integration'")).length, 0)
      )
      for (let n = 0; n < 2; n++) assert.equal((await app.inject({ url, method: 'POST' })).statusCode, 200)
      await tenant(wid, async (c) => {
        const rows = await c.q("select payload from jobs where kind='integration'")
        assert.equal(rows.length, 1)
        assert.ok(!JSON.stringify(rows).includes('person@example.org'))
        let sent = 0
        await deliverEvent(c, rows[0].payload, async (endpoint, opts) => {
          assert.equal(endpoint, 'https://example.org/api/delivery/suppress')
          assert.equal(opts?.headers?.Authorization, 'Bearer ' + secret)
          assert.deepEqual(JSON.parse(opts!.body!), { email: 'person@example.org', reason: 'unsubscribe' })
          sent++
          return response({ accepted: true }, 202)
        })
        assert.equal(sent, 1)
      })
    } finally {
      await app.close()
    }
  }))

test('Ownvero CRM checks receipt identity and fails closed on partial success', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const i = await add(c, 'ownvero_crm', id(), { websiteId: id() })
      const p = await person(c)
      await c.emit('contact.created', { contactId: p.id })
      const [{ payload }] = await c.q(
        "select payload from jobs where kind='integration' and payload->>'integrationId'=$1",
        [i.id]
      )
      await assert.rejects(deliverEvent(c, payload, async () => response({})))
      await assert.rejects(
        deliverEvent(c, payload, async () =>
          response({ results: [{ idempotencyKey: id(), status: 'accepted' }] })
        )
      )
      await assert.rejects(
        deliverEvent(c, payload, async () =>
          response({ results: [{ idempotencyKey: payload.eventId, status: 'failed' }] }, 207)
        )
      )
      await deliverEvent(c, payload, async () =>
        response({ results: [{ idempotencyKey: payload.eventId, status: 'duplicate' }] })
      )
    })
  ))

test('an uncertain agreement can only be linked by reading a provider envelope bound to that request', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const i = await add(c, 'ownvero_sign'),
        p = await person(c)
      const row = await queue(c, draft(i.id, p))
      await deliverEvent(c, { handoffId: row.id }, async () => response({}, 503))
      const { reconcile } = await import('../src/server/handoffs')
      const remote = id()
      const envelope = { id: remote, object: 'envelope', status: 'draft' }
      const wrong = async () => response({ ...envelope, metadata: { ownveroRequest: id() } })
      await assert.rejects(reconcile(c, row.id, wrong, remote))
      assert.deepEqual(await c.q('select status,remote_id from integration_handoffs'), [
        { status: 'uncertain', remote_id: null },
      ])
      const result = await reconcile(
        c,
        row.id,
        async (url, opts) => {
          assert.equal(opts?.method, 'GET')
          assert.equal(url, 'https://example.org/api/v1/envelopes/' + remote)
          return response({ ...envelope, metadata: { ownveroRequest: row.id } })
        },
        remote
      )
      assert.equal(result.status, 'draft')
      assert.deepEqual(await c.q('select status,remote_id from integration_handoffs'), [
        { status: 'accepted', remote_id: remote },
      ])
      await assert.rejects(reconcile(c, row.id, wrong, id()))
    })
  ))

test('merging contacts cancels queued work while preserving evidence and uncertain requests for review', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const { contacts } = await import('../src/server/crm-contacts')
      const i = await add(c, 'ownvero_sign'),
        p = await person(c),
        keep = await person(c)
      const r = await queue(c, draft(i.id, p))
      const pending = await queue(c, draft(i.id, keep))
      await deliverEvent(c, { handoffId: r.id }, async () => response({}, 503))
      const merge = {
        id: keep.id,
        from: p.id,
        confirm: 'A Tester',
        fromUpdatedAt: p.updated_at.toISOString(),
        updatedAt: keep.updated_at.toISOString(),
      }
      await assert.rejects(
        contacts['contacts/merge'].run(c, { ...merge, fromUpdatedAt: '2020-01-01T00:00:00.000Z' })
      )
      await contacts['contacts/merge'].run(c, merge)
      const rows = await c.q(
        'select id,status,contact_id,ciphertext from integration_handoffs order by status'
      )
      assert.deepEqual(rows, [
        { id: pending.id, status: 'cancelled', contact_id: keep.id, ciphertext: '' },
        { id: r.id, status: 'uncertain', contact_id: keep.id, ciphertext: '' },
      ])
      await c.q("update contacts set updated_at=now()-interval '45 days'")
      await c.q("update crm_activity set created_at=now()-interval '45 days'")
      assert.deepEqual((await contacts['contacts/retention'].run(c, { days: 30 })).ids, [])
    })
  ))

test('CSV updates refuse conflicting identities and preserve qualified stages on partial imports', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const { contacts } = await import('../src/server/crm-contacts')
      const p = await person(c)
      await c.q("update contacts set stage='Qualified' where id=$1", [p.id])
      await c.q("insert into contacts(name,phone) values('Other','+44123456789')")
      const input = { dedupe: 'update', confirm: true }
      const crossed = await contacts['contacts/import'].run(c, {
        ...input,
        csv: 'name,email,phone\nCrossed,person@example.org,+44123456789',
      })
      assert.equal(crossed.updated, 0)
      assert.equal(crossed.ambiguous, 1)
      const csv = 'name,email\nCurrent,person@example.org'
      const { previewHash } = await contacts['contacts/import'].run(c, { dedupe: 'update', csv })
      await c.q('update contacts set updated_at=clock_timestamp() where id=$1', [p.id])
      await assert.rejects(contacts['contacts/import'].run(c, { ...input, csv, previewHash }), /changed/)
      const result = await contacts['contacts/import'].run(c, { ...input, csv })
      assert.equal(result.updated, 1)
      assert.deepEqual(await c.q('select stage,name from contacts where id=$1', [p.id]), [
        { name: 'Current', stage: 'Qualified' },
      ])
      await person(c)
      const duplicate = await contacts['contacts/import'].run(c, {
        ...input,
        csv: 'name,email\nDuplicate,person@example.org',
      })
      assert.equal(duplicate.updated, 0)
      assert.equal(duplicate.ambiguous, 1)
    })
  ))
