import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { fixture } from './support'
import { actions, buildAPI } from '../src/server/api'
import { id, tenant, hash, pool, origin } from '../src/server/core'
import { handleCheckout } from '../src/server/sales-stripe'

const runAs =
  (wid: string, uid: string) =>
  (name: string, b: any = {}) =>
    tenant(wid, async (c) => {
      c.uid = uid
      return actions[name].run(c, b)
    })
const service = { name: 'Introductory visit', kind: 'service', minutes: 30, price: 1000, currency: 'GBP' }
const product = { name: 'Guide', kind: 'product', price: 1234, currency: 'GBP', available: 1 }
const start = new Date(Date.now() + 86_400_000).toISOString()
const config = (live = true) => ({
  key: ['rk', live ? 'live' : 'test', randomBytes(24).toString('hex')].join('_'),
  signing: 'whsec_' + randomBytes(24).toString('hex'),
  success: 'https://example.org/thank-you',
})

test('calendar serializes resource overlap and bookings, correlates CRM evidence, reschedules and cancels', async () =>
  fixture(async (wid, uid) => {
    const run = runAs(wid, uid)
    const item = await run('sales/create', service)
    const availability = { itemId: item.id, resource: 'Room A', start, count: 3 }
    const slots = await run('sales/availability', availability)
    assert.equal(slots.length, 3)
    await assert.rejects(
      run('sales/availability', { ...availability, resource: 'room A' }),
      /already has availability/
    )
    const [slotB] = await run('sales/availability', { ...availability, resource: 'Room B' })
    const a = await run('contacts/add', { name: 'First' })
    const b = await run('contacts/add', { name: 'Second' })
    const requests = [a, b].map((p) => ({ slotId: slots[0].id, requestId: id(), contactId: p.id }))
    const winners = await Promise.allSettled(requests.map((r) => run('sales/book', r)))
    assert.equal(winners.filter((x) => x.status === 'fulfilled').length, 1)
    const request = requests[winners.findIndex((x) => x.status === 'fulfilled')]
    const booking = await run('sales/book', request)
    await assert.rejects(run('sales/book', { ...request, slotId: slotB.id }), /new booking/)
    await assert.rejects(
      run('sales/book', { ...request, requestId: id(), slotId: slotB.id }),
      /already has an appointment/
    )
    await assert.rejects(run('sales/close', { id: slots[0].id }), /no longer available/)
    const profile = () => run('contacts/portable', { id: request.contactId })
    assert.equal((await profile()).conversions.length, 1)
    assert.equal((await profile()).conversions[0].evidence, 'calendar')
    assert.equal((await profile()).conversions[0].value, '0.00')
    const before = { id: booking.id, revision: booking.revision }
    const after = await run('sales/change', { ...before, action: 'reschedule', slotId: slots[1].id })
    assert.equal((await profile()).appointments[0].starts_at.toISOString(), slots[1].starts_at.toISOString())
    await assert.rejects(run('sales/change', { ...before, action: 'cancel' }), /changed/)
    await run('sales/change', { ...after, action: 'cancel' })
    assert.equal((await profile()).conversions.length, 0)
    assert.equal((await profile()).appointments[0].cancelled, true)
    await run('sales/close', { id: slots[1].id })
    assert.equal((await run('sales/list')).schedule.length, 5)
  }))

test('sales rejects cross-workspace records, enforces roles and keeps appointments through reviewed contact merges', async () =>
  fixture(async (wid, uid) => {
    const run = runAs(wid, uid)
    const item = await run('sales/create', service)
    const [slot] = await run('sales/availability', { itemId: item.id, resource: 'Office', start })
    const primary = await run('contacts/add', { name: 'Primary' })
    const secondary = await run('contacts/add', { name: 'Other' })
    const { id: booking } = await run('sales/book', {
      requestId: id(),
      contactId: secondary.id,
      slotId: slot.id,
    })
    await run('contacts/merge', { id: primary.id, from: secondary.id, confirm: 'Other' })
    assert.equal((await run('contacts/portable', { id: primary.id })).appointments[0].id, booking)
    await fixture(async (wid2, uid2) => {
      const other = runAs(wid2, uid2)
      assert.deepEqual((await other('sales/list')).items, [])
      await assert.rejects(other('sales/change', { id: booking, revision: 1, action: 'cancel' }), /not found/)
      await assert.rejects(
        other('sales/availability', { itemId: item.id, resource: 'Office', start }),
        /this workspace/
      )
      const person = await other('contacts/add', { name: 'Outsider' })
      await assert.rejects(
        other('sales/book', { requestId: id(), slotId: slot.id, contactId: person.id }),
        /no longer available/
      )
    })
    const token = id()
    await pool.query("update members set role='viewer' where workspace_id=$1 and user_id=$2", [wid, uid])
    await pool.query(
      "insert into sessions(id,user_id,workspace_id,expires_at) values ($1,$2,$3,now()+interval '1 hour')",
      [hash(token), uid, wid]
    )
    const app = await buildAPI({ realtime: false })
    try {
      const headers = {
        origin,
        'x-ownvero': '1',
        cookie: (origin.startsWith('https:') ? '__Host-' : '') + 'ovsession=' + token,
      }
      for (const action of ['connect', 'create', 'book', 'order', 'reconcile', 'link', 'change', 'update']) {
        const res = await app.inject({ method: 'POST', url: '/api/v1/sales/' + action, headers, payload: {} })
        assert.equal(res.statusCode, 403, action)
      }
    } finally {
      await app.close()
    }
  }))

async function checkout(wid: string, uid: string, live = true) {
  const run = runAs(wid, uid)
  const merchant = config(live)
  await run('sales/connect', merchant)
  const person = await run('contacts/add', { name: 'A customer' })
  const item = await run('sales/create', product)
  const gatewayRevision = (await run('sales/list')).gateway.revision
  const request = {
    gatewayRevision,
    contactId: person.id,
    requestId: id(),
    itemId: item.id,
    revision: item.revision,
  }
  const { id: orderId } = await run('sales/order', request)
  const session = {
    id: 'cs_' + (live ? 'live' : 'test') + '_' + randomBytes(16).toString('hex'),
    object: 'checkout.session',
    mode: 'payment',
    livemode: live,
    client_reference_id: orderId,
    metadata: { ownvero_item: item.id },
    amount_total: item.price,
    currency: 'gbp',
    status: 'open',
    payment_status: 'unpaid',
    url: 'https://checkout.stripe.com/c/pay/fixture#sample',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  }
  const paid = { ...session, status: 'complete', payment_status: 'paid', payment_intent: 'pi_fixture1' }
  const deliver = (payload: any, sessionId?: string) =>
    tenant(wid, (c) =>
      handleCheckout(c, { orderId, sessionId }, async () => ({ status: 200, body: JSON.stringify(payload) }))
    )
  return { run, merchant, request, session, paid, orderId, deliver }
}

test('Stripe fixture reserves one item, reuses an immutable idempotency key after an ambiguous timeout, verifies outcomes once', async () =>
  fixture(async (wid, uid) => {
    const { run, merchant, request, session, paid, orderId, deliver } = await checkout(wid, uid)
    assert.equal((await run('sales/order', request)).id, orderId)
    const other = await run('contacts/add', { name: 'Next customer' })
    await assert.rejects(
      run('sales/order', { ...request, requestId: id(), contactId: other.id }),
      /Inventory/
    )
    const list = await run('sales/list')
    assert.equal(list.items[0].available, 0)
    assert(!JSON.stringify(list).includes(merchant.key))
    assert(!JSON.stringify(list).includes(merchant.signing))
    await assert.rejects(
      run('sales/update', { id: request.itemId, revision: 1, price: 400, available: 1 }),
      /changed/
    )
    let observed: any
    const delay = await tenant(wid, (c) =>
      handleCheckout(c, { orderId }, async (url, options) => {
        assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions')
        observed = options
        throw Error('timeout')
      })
    )
    assert(delay instanceof Date)
    assert.equal(observed.headers['Idempotency-Key'], 'ownvero-checkout-' + orderId)
    assert.equal(new URLSearchParams(observed.body).get('line_items[0][price_data][unit_amount]'), '1234')
    await run('sales/update', { id: request.itemId, revision: 2, price: 400, available: 0 })
    await tenant(wid, (c) =>
      handleCheckout(c, { orderId }, async (url, options) => {
        assert.deepEqual(options, observed)
        return { status: 200, body: JSON.stringify(session) }
      })
    )
    const profile = () => run('contacts/portable', { id: request.contactId })
    assert.equal((await run('sales/link', { id: orderId })).url, session.url)
    assert(!JSON.stringify(await profile()).includes('checkout.stripe'))
    assert.equal((await profile()).conversions.length, 0)
    for (const change of [
      { amount_total: 400 },
      { currency: 'eur' },
      { livemode: false },
      { client_reference_id: id() },
      { metadata: {} },
      { id: 'cs_live_anotherID' },
      { payment_intent: null },
    ]) {
      await assert.rejects(deliver({ ...paid, ...change }, session.id), /Unable to verify/)
    }
    assert.equal((await profile()).conversions.length, 0)
    await Promise.all([deliver(paid, session.id), deliver(paid, session.id), deliver(paid, session.id)])
    const { conversions } = await profile()
    assert.equal(conversions.length, 1)
    assert.equal(conversions[0].evidence, 'stripe')
    assert.equal(conversions[0].value, '12.34')
    assert.deepEqual((await run('sales/list')).totals, [{ currency: 'GBP', minor: '1234', orders: 1 }])
    await assert.rejects(run('sales/link', { id: orderId }), /no longer/)
  }))

test('Stripe webhook validates raw bytes and freshness, queues one provider read and never trusts payload payment claims', async () =>
  fixture(async (wid, uid) => {
    const { run, merchant, session, paid, deliver } = await checkout(wid, uid)
    await deliver(session)
    const app = await buildAPI({ realtime: false })
    try {
      const payload = JSON.stringify({
        id: 'evt_fixture1',
        livemode: true,
        type: 'checkout.session.completed',
        data: { object: paid },
      })
      const post = (age = 0, tamper = false) => {
        const t = Math.floor(Date.now() / 1000) - age
        const sig = createHmac('sha256', merchant.signing)
          .update(t + '.' + payload)
          .digest('hex')
        return app.inject({
          method: 'POST',
          url: '/api/v1/stripe/' + wid + '/events',
          headers: { 'content-type': 'application/json', 'stripe-signature': 't=' + t + ',v1=' + sig },
          payload: payload + (tamper ? ' ' : ''),
        })
      }
      assert.equal((await post(301)).statusCode, 401)
      assert.equal((await post(0, true)).statusCode, 401)
      assert.equal((await post()).statusCode, 200)
      assert.equal((await post()).statusCode, 200)
      assert.equal(
        (await tenant(wid, (c) => c.q("select id from jobs where key='stripe:event:evt_fixture1'"))).length,
        1
      )
      assert.deepEqual((await run('sales/list')).totals, [])
      const expired = { ...session, status: 'expired', url: null }
      await deliver(expired, session.id)
      await deliver(expired, session.id)
      assert.equal((await run('sales/list')).items[0].available, 1)
      await run('sales/disconnect')
      assert.equal((await post()).statusCode, 401)
    } finally {
      await app.close()
    }
  }))

test('Stripe test mode does not consume inventory or count toward revenue, stale creates require reconciliation', async () =>
  fixture(async (wid, uid) => {
    const { run, session, orderId, paid, deliver } = await checkout(wid, uid, false)
    await tenant(wid, async (c) => {
      await c.q("update sales_orders set created_at=now()-interval '24 hours'")
      await handleCheckout(c, { orderId }, async () => {
        throw Error('Stale create should be blocked')
      })
    })
    assert.equal((await run('sales/list')).orders[0].status, 'review')
    await deliver(paid, session.id)
    const current = await run('sales/list')
    assert.equal(current.orders[0].status, 'paid')
    assert.equal(current.items[0].available, 1)
    assert.deepEqual(current.totals, [])
    assert.equal((await tenant(wid, (c) => c.q('select id from conversions'))).length, 0)
  }))

test('pipeline scores confirmed facts, excludes unavailable products, rejects races and verifies paid outcomes without extra revenue', async () =>
  fixture(async (wid, uid) => {
    const { run, request, deliver, paid, session, orderId } = await checkout(wid, uid)
    const criteria = ['Need', 'Budget', 'Timeline', 'Authority']
    const stages = ['Discovery', 'Proposal', 'Decision']
    const { id: pipelineId } = await run('sales/pipeline', { name: 'New business', criteria, stages })
    const details = {
      name: 'Design guide',
      stage: 0,
      estimate: 2000,
      currency: 'GBP',
      confirmed: [0],
      request: '',
    }
    const input = { ...details, pipelineId, contactId: request.contactId, requestId: id() }
    await assert.rejects(run('sales/opportunity', { ...input, confirmed: [1, 1] }), /distinct criteria/)
    await assert.rejects(run('sales/opportunity', { ...input, stage: 3 }), /valid stage/)
    const { id: deal } = await run('sales/opportunity', input)
    assert.equal((await run('sales/opportunity', input)).id, deal)
    const list = () => run('sales/opportunities', { pipelineId })
    assert.equal((await list()).rows[0].score, 25)
    assert.equal((await list()).rows[0].next, 'Confirm Budget')
    assert.equal((await list()).rows[0].suggestion, undefined)
    await run('sales/create', { ...product, name: 'Guide to design', price: 999 })
    assert.deepEqual((await list()).rows[0].suggestion.matched, ['guide', 'design'])
    assert.deepEqual((await list()).summary, [{ stage: 0, deals: 1, currency: 'GBP', minor: '2000' }])
    const update = { id: deal, ...details, revision: 1, status: 'open', request: 'quote' }
    await run('sales/progress', update)
    await assert.rejects(run('sales/progress', update), /has changed/)
    assert.equal((await list()).rows[0].next, 'Prepare the requested quote')
    assert.equal(
      (await tenant(wid, (c) => c.q("select id from events where topic='sales.quote_requested'"))).length,
      1
    )
    const close = { id: deal, ...details, revision: 2, status: 'paid', orderId }
    await assert.rejects(run('sales/progress', close), /verified Stripe/)
    await deliver(paid, session.id)
    const other = await run('contacts/add', { name: 'Another buyer' })
    const wrong = await run('sales/opportunity', { ...input, contactId: other.id, requestId: id() })
    await assert.rejects(run('sales/progress', { ...close, id: wrong.id, revision: 1 }), /verified Stripe/)
    assert.equal((await run('sales/payments', { id: deal }))[0].id, orderId)
    await run('sales/progress', close)
    assert.equal((await run('sales/payments', { id: deal })).length, 0)
    const record = await run('contacts/portable', { id: request.contactId })
    assert.equal(record.opportunities[0].status, 'paid')
    assert.equal(record.conversions.length, 1)
    assert.equal(record.conversions[0].value, '12.34')
    await run('contacts/delete', { id: request.contactId, confirm: 'A customer' })
    assert.equal((await list()).rows.length, 1)
    assert.equal((await run('sales/list')).orders[0].contact_id, null)
  }))

test('checkout settings changes require renewed review and open links expire safely', async () =>
  fixture(async (wid, uid) => {
    const { run, request, deliver, session, orderId } = await checkout(wid, uid, false)
    await deliver(session)
    const [scheduled] = await tenant(wid, (c) =>
      c.q('select due_at,payload from jobs where key=$1', ['stripe:expiry:' + orderId])
    )
    assert.equal(scheduled.payload.sessionId, session.id)
    assert(scheduled.due_at.getTime() > session.expires_at * 1000)
    await run('sales/connect', config(true))
    await assert.rejects(run('sales/order', { ...request, requestId: id() }), /settings changed/)
    await run('sales/connect', config(false))
    await assert.rejects(run('sales/link', { id: orderId }), /no longer/)
    await deliver(session, session.id)
    assert.equal((await run('sales/link', { id: orderId })).url, session.url)
  }))

test('appointment overlap stays protected on CRM merge and suppression prevents new bookings or queued checkouts', async () =>
  fixture(async (wid, uid) => {
    const { run, request, orderId } = await checkout(wid, uid)
    const second = await run('contacts/add', { name: 'Another contact' })
    const item = await run('sales/create', service)
    const [a] = await run('sales/availability', { itemId: item.id, start, resource: 'A' })
    const [b] = await run('sales/availability', { itemId: item.id, start, resource: 'B' })
    await run('sales/book', { slotId: a.id, requestId: id(), contactId: request.contactId })
    const booking = await run('sales/book', { slotId: b.id, requestId: id(), contactId: second.id })
    const merge = { id: request.contactId, from: second.id, confirm: 'Another contact' }
    await assert.rejects(run('contacts/merge', merge), /overlapping appointments/)
    await run('sales/change', { id: booking.id, revision: booking.revision, action: 'cancel' })
    await run('contacts/merge', merge)
    await run('contacts/suppress', { id: request.contactId, source: 'Contact requested erasure' })
    await assert.rejects(
      run('sales/book', { slotId: b.id, requestId: id(), contactId: request.contactId }),
      /suppressed/
    )
    let writes = 0
    await tenant(wid, (c) =>
      handleCheckout(c, { orderId }, async () => {
        writes++
        throw Error('Unexpected checkout request')
      })
    )
    assert.equal(writes, 0)
    assert.equal((await run('sales/list')).orders[0].status, 'review')
  }))
