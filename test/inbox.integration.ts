import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Script } from 'node:vm'
import { buildAPI } from '../src/server/api'
import { actions, inbound } from '../src/server/inbox'
import { id, origin, seal, tenant } from '../src/server/core'
import { dispatch } from '../src/server/deliveries'
import { defaultHours } from '../src/shared/inbox'

async function insert(wid: string, channel = 'webchat') {
  return tenant(
    wid,
    async (c) =>
      (
        await c.q(
          "insert into connections(channel,name,account,status) values($1,'Inbox',$2,'connected') returning id",
          [channel, id()]
        )
      )[0].id
  )
}
function user(wid: string, uid: string) {
  return (name: string, body: any = {}) =>
    tenant(wid, async (c) => {
      c.uid = uid
      return actions['inbox/' + name].run(c, body)
    })
}
test('inbox receipt, assignment, queues, notes, suppression, resolution and reporting', async () =>
  fixture(async (wid, uid) => {
    const run = user(wid, uid)
    const connectionId = await insert(wid)
    await run('settings', {
      ...defaultHours,
      days: [0, 1, 2, 3, 4, 5, 6],
      start: '00:00',
      end: '00:00',
      rules: [{ channel: 'webchat', assign: true, team: '', priority: 'high' }],
    })
    const receive = (eventId: string, text = 'How do I join?', address = 'person') =>
      tenant(wid, (c) => inbound(c, { channel: 'webchat', connectionId, address, eventId, text }))
    const replies = await Promise.all(Array.from({ length: 12 }, () => receive('same')))
    assert.equal(replies.filter((v) => 'duplicate' in v).length, 11)
    const first = replies.find((v) => 'conversationId' in v)!
    const conversation = first.conversationId!
    let thread = await run('thread', { id: conversation })
    assert.equal(thread.detail.assignee_id, uid)
    assert.equal(thread.detail.priority, 'high')
    assert.equal(thread.detail.unread, 1)
    assert.equal(thread.messages.length, 1)
    await Promise.all(Array.from({ length: 10 }, (_, i) => receive('different' + i)))
    await run('update', { id: conversation, read: true, seen: thread.messages[0].id })
    const stale = await run('update', { id: conversation, status: 'resolved', seen: thread.messages[0].id })
    assert.equal(stale.stale, true)
    assert.equal((await run('thread', { id: conversation })).detail.status, 'open')
    assert.equal((await run('thread', { id: conversation })).detail.unread, 11)
    await run('update', {
      id: conversation,
      read: true,
      labels: ['VIP', 'VIP'],
      human: true,
      team: 'Support',
    })
    const queue = await run('list', {
      queue: 'mine',
      team: 'Support',
      channel: 'webchat',
      priority: 'high',
      label: 'VIP',
      search: 'JOIN',
    })
    assert.equal(queue.totals.mine, 1)
    assert.equal(queue.totals.human, 1)
    assert.equal(queue.totals.unread, 0)
    assert.equal(queue.conversations[0].id, conversation)
    assert.equal((await run('list', { queue: 'open' })).totals.open, 1)
    await assert.rejects(run('update', { id: conversation, assigneeId: id() }), /agent/)
    const saved = await run('reply', { title: 'Welcome', body: 'Glad to help.' })
    assert.equal((await run('preferences')).replies[0].id, saved.id)
    await run('delete-reply', { id: saved.id })
    const note = { id: conversation, note: true, body: 'Internal only', key: id() }
    const [one, two] = await Promise.all([run('send', note), run('send', note)])
    assert.equal(one.id, two.id)
    const outgoing = await run('send', { id: conversation, body: 'Welcome', key: id() })
    await dispatch(wid, outgoing.id, 1)
    assert.equal((await run('report')).rows[0].answered, 1)
    await run('update', { id: conversation, status: 'resolved' })
    await assert.rejects(run('send', { id: conversation, key: id(), body: 'closed' }), /Reopen/)
    await receive('reopen', 'Another question')
    thread = await run('thread', { id: conversation })
    assert.equal(thread.detail.status, 'open')
    assert.equal(thread.detail.human, true)
    await receive('stop', 'STOP')
    assert.equal((await run('thread', { id: conversation })).detail.suppressed, true)
    await assert.rejects(run('send', { id: conversation, key: id(), body: 'closed' }), /opted out/)
    await run('availability', { available: false })
    await receive('later', 'New message', 'second')
    const unassigned = await run('list', { queue: 'unassigned' })
    assert.equal(unassigned.conversations.length, 1)
    await fixture(async (other, another) => {
      await assert.rejects(user(other, another)('thread', { id: conversation }), /unavailable/)
      await assert.rejects(
        user(other, another)('send', { id: conversation, note: true, key: id(), body: 'forbidden' }),
        /unavailable/
      )
    })
  }))

test('Instagram comments permit one private reply without opening the DM window', async () =>
  fixture(async (wid, uid) => {
    const run = user(wid, uid)
    const connectionId = await insert(wid, 'instagram')
    const received = await tenant(wid, (c) =>
      inbound(c, {
        channel: 'instagram',
        connectionId,
        address: '12345',
        text: 'Guide',
        eventId: 'comment_5',
        type: 'comment',
        meta: { commentAt: new Date().toISOString(), commentId: '5555' },
      })
    )
    assert.ok('conversationId' in received)
    const payload = { id: received.conversationId, body: 'More info', key: id() }
    assert.match((await run('thread', payload)).blocked, /24-hour/)
    await assert.rejects(run('send', payload), /24-hour/)
    await run('send', { ...payload, comment: received.messageId })
    await assert.rejects(run('send', { ...payload, key: id(), comment: received.messageId }), /already/)
    await tenant(wid, (c) =>
      inbound(c, {
        channel: 'instagram',
        connectionId,
        address: '12345',
        text: 'Thanks',
        eventId: 'dm_1',
        type: 'message',
      })
    )
    await tenant(wid, (c) =>
      inbound(c, {
        channel: 'instagram',
        connectionId,
        address: '12345',
        text: 'old',
        eventId: 'dm_2',
        type: 'message',
        at: '2020-01-01T00:00:00Z',
      })
    )
    assert.equal((await run('thread', payload)).blocked, null)
  }))
test('WhatsApp template must be approved on this connection and match body exactly', async () =>
  fixture(async (wid, uid) => {
    const run = user(wid, uid)
    const connectionId = await insert(wid, 'whatsapp')
    const result = await tenant(wid, (c) =>
      inbound(c, {
        channel: 'whatsapp',
        connectionId,
        address: '442050000000',
        text: 'Info',
        eventId: 'wa_1',
        at: '2020-01-01T00:00:00Z',
      })
    )
    assert.ok('conversationId' in result)
    const templateId = await tenant(wid, async (c) => {
      await c.q("update identities set consent='granted' where id=$1", [result.identityId])
      return (
        await c.q(
          "insert into whatsapp_templates(connection_id,provider_id,name,language,status,category,body,usable) values($1,'123','hello','en','APPROVED','UTILITY','Hello!',true) returning id",
          [connectionId]
        )
      )[0].id
    })
    const input = { id: result.conversationId, body: 'Hello', key: id() }
    const thread = await run('thread', input)
    assert.equal(thread.templates[0].id, templateId)
    await assert.rejects(run('send', input), /template/)
    await assert.rejects(run('send', { ...input, templateId }), /current approved/)
    await run('send', { ...input, body: 'Hello!', templateId })
  }))

test('widget isolation, secure frame, encrypted attachment, idempotency and erasure', async () =>
  fixture(async (wid, uid) => {
    const app = await buildAPI()
    try {
      const run = user(wid, uid)
      const site = 'https://shop.example.org'
      const config = {
        title: '</script><script>bad()',
        welcome: 'Welcome',
        sites: [site],
        color: '#5858ff',
        side: 'left',
      }
      await run('widget-save', { enabled: true, config })
      const path = '/api/v1/widget/' + wid
      const frame = (referer: string) => app.inject({ url: path + '/frame', headers: { referer } })
      assert.equal((await frame('https://elsewhere.example')).statusCode, 403)
      const html = await frame(site + '/products')
      assert.equal(html.statusCode, 200, html.body.slice(0, 200))
      assert.match(
        String(html.headers['content-security-policy']),
        /frame-ancestors https:\/\/shop.example.org/
      )
      assert.ok(!html.body.includes(config.title))
      const script = html.body.match(/<script nonce="[^"]+">([\s\S]+)<\/script>/)![1]
      new Script(script)
      new Script((await app.inject({ url: path + '/loader.js' })).body)
      const ticket = JSON.parse(script.match(/const cfg=(\{.*\});/)![1]).ticket
      const visitor = id() + id()
      const post = (secret = visitor, message?: any, proof = ticket, from = origin) =>
        app.inject({
          method: 'POST',
          url: path + '/chat',
          headers: { origin: from },
          payload: { ticket: proof, secret, message },
        })
      assert.equal((await post(visitor, undefined, 'invalid')).statusCode, 403)
      assert.equal(
        (await post(visitor, undefined, seal(JSON.stringify({ purpose: 'webchat', wid, site, expires: 0 }))))
          .statusCode,
        403
      )
      assert.equal((await post(visitor, undefined, ticket, site)).statusCode, 403)
      const message = { key: id(), text: 'Hi team' }
      const sent = await post(visitor, message)
      assert.equal(sent.statusCode, 200, sent.body)
      assert.equal((await post(visitor, message)).json().messages.length, 1)
      const cid = (await run('list')).conversations[0].id
      await run('send', { id: cid, key: id(), note: true, body: 'Private' })
      const base64 = Buffer.from('confidential').toString('base64')
      const outgoing = await run('send', {
        id: cid,
        key: id(),
        body: 'Here you go',
        file: { name: 'example.txt', base64 },
      })
      assert.equal((await post()).json().messages.length, 1)
      await dispatch(wid, outgoing.id, 1)
      const response = await post()
      assert.equal(response.json().messages.length, 2)
      assert.ok(!response.body.includes('Private'))
      assert.equal((await post(id() + id())).json().messages.length, 0)
      const file = new URL(response.json().messages[1].media.url)
      const download = () => app.inject({ url: file.pathname + file.search })
      assert.equal((await download()).body, 'confidential')
      assert.equal((await app.inject({ url: file.pathname + '?ticket=bogus' })).statusCode, 403)
      await tenant(wid, async (c) => {
        const [row] = await c.q('select ciphertext from inbox_files')
        assert.ok(row.ciphertext !== base64)
        await c.q('delete from contacts where workspace_id=$1', [wid])
      })
      assert.equal((await download()).statusCode, 404)
      await run('widget-save', { enabled: false, config })
      assert.equal((await post()).statusCode, 404)
    } finally {
      await app.close()
    }
  }))

test('parallel conversation bursts preserve complete paged histories and distinct account identities', async (t) =>
  fixture(async (wid, uid) => {
    const run = user(wid, uid)
    const connectionId = await insert(wid, 'telegram')
    const alternate = await insert(wid, 'telegram')
    const receive = (address: string, n: number, account = connectionId) =>
      tenant(wid, (c) =>
        inbound(c, {
          connectionId: account,
          channel: 'telegram',
          eventId: address + '-' + n,
          address,
          text: 'Message number ' + n,
        })
      )
    const start = performance.now()
    // Distinct visitors in parallel and one particularly active conversation.
    await Promise.all(Array.from({ length: 24 }, (_, i) => receive(String(i + 100), 0)))
    for (let batch = 0; batch < 4; batch++) {
      await Promise.all(Array.from({ length: 20 }, (_, i) => receive('100', 20 * batch + i + 1)))
    }
    const delivered = await receive('100', 0, alternate)
    const elapsed = Math.round(performance.now() - start)
    t.diagnostic('Local fixture committed 105 inbound events across 25 conversations in ' + elapsed + ' ms')
    assert.ok('conversationId' in delivered)
    const list = await run('list')
    assert.equal(list.totals.all, 25)
    const target = list.conversations.find((v: { unread: number }) => v.unread === 81)
    assert.ok(target)
    assert.notEqual(target.id, delivered.conversationId)
    const page = await run('thread', { id: target.id })
    assert.equal(page.more, true)
    assert.equal(page.messages.length, 60)
    const old = await run('thread', { id: target.id, before: page.messages[0].id })
    assert.equal(old.more, false)
    assert.equal(old.messages.length, 21)
    assert.equal(new Set([...old.messages, ...page.messages].map((m) => m.id)).size, 81)
    assert.equal((await run('list', { search: 'number 80' })).totals.open, 1)
  }))

test('Unified Login rejects disabled manual replies before consuming a comment, while notes remain internal', async () => {
  const prior = process.env.INSTAGRAM_LIVE_SENDS
  process.env.INSTAGRAM_LIVE_SENDS = 'false'
  try {
    await fixture(async (wid, uid) => {
      const run = user(wid, uid)
      const connectionId = await insert(wid, 'instagram')
      const received = await tenant(wid, (c) =>
        inbound(c, {
          channel: 'instagram',
          connectionId,
          address: '12345',
          text: 'GUIDE',
          eventId: 'comment_disabled',
          type: 'comment',
          meta: { commentAt: new Date().toISOString(), commentId: '987' },
        })
      )
      assert.ok('conversationId' in received)
      await tenant(wid, (c) =>
        c.q('update connections set config=$2 where id=$1', [connectionId, { unified: true }])
      )
      const payload = { id: received.conversationId, body: 'Team draft', key: id() }
      assert.match((await run('thread', payload)).restricted, /disabled/)
      await assert.rejects(run('send', { ...payload, comment: received.messageId }), /disabled/)
      await run('send', { ...payload, note: true })
      const thread = await run('thread', payload)
      assert.equal(thread.messages.length, 2)
      assert.equal(thread.messages[0].private_eligible, true)
      assert.equal(thread.messages[1].direction, 'note')
      await tenant(wid, (c) =>
        c.q('update connections set config=$2 where id=$1', [
          connectionId,
          { unified: true, expiresAt: '2000-01-01T00:00:00Z' },
        ])
      )
      assert.match((await run('thread', payload)).restricted, /Reconnect Instagram/)
    })
  } finally {
    if (prior === undefined) delete process.env.INSTAGRAM_LIVE_SENDS
    else process.env.INSTAGRAM_LIVE_SENDS = prior
  }
})
