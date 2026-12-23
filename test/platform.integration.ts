import { fixture } from './support'
import { pool, tenant, id, hash, origin, password } from '../src/server/core'
import { dispatch, queueMessage } from '../src/server/deliveries'
import { buildAPI } from '../src/server/api'
import { eventRequest } from '../src/server/integrations'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
test('dispatched messages recheck opt-out, takeover and IG reply uniqueness, quarantine timeouts', async () =>
  fixture(async (wid) => {
    let sent = 0
    const send = async () => ({ providerId: String(++sent) })
    const identityId = await tenant(wid, async (c) => {
      const [p] = await c.q("insert into contacts(name) values('Only test') returning id")
      const [n] = await c.q(
        "insert into connections(channel,status) values('instagram','connected') returning id"
      )
      const [i] = await c.q(
        "insert into identities(channel,address,contact_id,connection_id,last_inbound) values('instagram','567',$1,$2,now()) returning id",
        [p.id, n.id]
      )
      return i.id
    })
    const queue = (meta: any = {}) =>
      tenant(wid, (c) => queueMessage(c, { identityId, key: id(), body: 'hello', meta }))
    const status = (mid: string) =>
      tenant(wid, async (c) => (await c.q('select status from messages where id=$1', [mid]))[0].status)
    const m1 = await queue()
    await tenant(wid, (c) => c.q('update conversations set human=true'))
    await dispatch(wid, m1, 1, send)
    assert.equal(await status(m1), 'blocked')
    await tenant(wid, (c) => c.q('update conversations set human=false'))
    const meta = { commentId: '12345', commentAt: new Date() }
    const m2 = await queue(meta),
      m3 = await queue(meta)
    await dispatch(wid, m2, 1, send)
    await dispatch(wid, m2, 2, send)
    await tenant(wid, (c) => c.q('delete from rate_slots'))
    await dispatch(wid, m3, 1, send)
    assert.equal(await status(m2), 'sent')
    assert.equal(await status(m3), 'blocked')
    assert.equal(sent, 1)
    const m4 = await queue()
    await tenant(wid, (c) => c.q('delete from rate_slots'))
    await dispatch(wid, m4, 1, async () => {
      throw Error('connection interrupted')
    })
    await dispatch(wid, m4, 2, send)
    assert.equal(await status(m4), 'uncertain')
    assert.equal(sent, 1)
    const m5 = await queue()
    await tenant(wid, (c) => c.q("update identities set consent='revoked'"))
    await dispatch(wid, m5, 1, send)
    assert.equal(await status(m5), 'blocked')
    assert.equal(sent, 1)
    const m6 = await queue()
    await tenant(wid, (c) => c.q("update messages set status='sending' where id=$1", [m6]))
    await dispatch(wid, m6, 2, send)
    assert.equal(await status(m6), 'uncertain')
    assert.equal(sent, 1)
  }))
test('auth, CSRF, scoped keys, reauthorization, role denial, no cross-tenant session switching', async () =>
  fixture(async (wid, uid) =>
    fixture(async (other) => {
      const app = await buildAPI()
      try {
        const pass = id() + id()
        await pool.query('update users set password=$1 where id=$2', [await password(pass), uid])
        const headers = { origin, 'x-ownvero': '1' }
        const login = await app.inject({
          url: '/api/v1/auth/login',
          method: 'POST',
          headers,
          payload: { email: uid + '@example.test', password: pass },
        })
        assert.equal(login.statusCode, 200)
        assert.match(String(login.headers['set-cookie']), /HttpOnly/)
        const cookie = login.cookies[0].name + '=' + login.cookies[0].value
        const call = (path: string, payload: any = {}, extra: any = {}) =>
          app.inject({
            url: '/api/v1/' + path,
            method: 'POST',
            headers: { ...headers, cookie, ...extra },
            payload,
          })
        assert.equal((await call('account/me')).statusCode, 200)
        assert.equal((await call('dashboard/overview', { days: 7 })).statusCode, 200)
        assert.equal((await call('contacts/list', {}, { origin: 'https://example.test' })).statusCode, 403)
        assert.equal((await call('auth/switch', { id: other })).statusCode, 403)
        const key = (await call('integrations/key', { name: 'reader', scopes: ['contacts/list'] })).json().key
        assert.ok(key)
        const auth = { authorization: 'Bearer ' + key }
        assert.equal((await call('contacts/list', {}, auth)).statusCode, 200)
        assert.equal((await call('contacts/add', { name: 'No' }, auth)).statusCode, 403)
        assert.equal((await call('account/me', {}, auth)).statusCode, 403)
        await pool.query("update members set role='viewer' where user_id=$1", [uid])
        assert.equal((await call('contacts/add', { name: 'No' })).statusCode, 403)
        assert.equal((await call('auth/logout')).statusCode, 200)
        assert.equal((await call('account/me')).statusCode, 401)
      } finally {
        await app.close()
      }
    })
  ))
test('Ownvero CRM and Ownvero signatures, minimal contact mapping, event idempotency', () => {
  const event = { id: id(), created_at: new Date(), payload: { contactId: id() }, topic: 'contact.created' },
    secret = id()
  const r = eventRequest({ kind: 'webhook' }, event, secret)
  assert.equal(
    r.headers['X-Ownvero-Signature'],
    'sha256=' +
      createHmac('sha256', secret)
        .update(r.headers['X-Ownvero-Timestamp'] + '.' + r.body)
        .digest('hex')
  )
  const contact = eventRequest({ kind: 'ownvero-crm-hook' }, event, secret, {
    name: 'Test Client',
    email: 'x@example.test',
    id: id(),
    consent: 'granted',
  })
  assert.equal(
    contact.headers['X-Ownvero-CRM-Signature'],
    'sha256=' + createHmac('sha256', secret).update(contact.body).digest('hex')
  )
  assert.ok(!contact.body.includes('consent'))
  const a = eventRequest({ kind: 'ownvero_crm', options: { websiteId: id() } }, event, secret)
  assert.equal(JSON.parse(a.body).events[0].idempotencyKey, event.id)
})
