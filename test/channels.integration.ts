import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHmac } from 'node:crypto'
import Fastify from 'fastify'
import { type Ctx, tenant, seal, hash, id, PublicError } from '../src/server/core'
import { actions, ingest, routes, handleJob, send } from '../src/server/channels'
import { callback } from '../src/server/channels.connect'
import { tick } from '../src/server/worker'

const appSecret = randomBytes(32).toString('hex')
const verifyToken = randomBytes(24).toString('hex')
const secret = seal(JSON.stringify({ appSecret, verifyToken, token: appSecret }))
function insert(c: Ctx, provider = 'instagram', account = '123') {
  return c
    .q(
      "insert into connections(name,channel,account,status,secret) values('Test',$1,$2,'connected',$3) returning *",
      [provider, account, secret]
    )
    .then((rows) => rows[0])
}

test('Signed Meta requests atomically enqueue ciphertext and deduplicate concurrent deliveries', async () =>
  fixture(async (wid, uid) => {
    const app = Fastify()
    app.setErrorHandler((e, req, reply) => {
      reply.code(e instanceof PublicError ? e.status : 500).send({ error: 'request failed' })
    })
    app.removeContentTypeParser('application/json')
    app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, data, done) => {
      ;(req as any).rawBody = data
      done(null, JSON.parse(data.toString()))
    })
    routes(app)
    try {
      const connection = await tenant(wid, (c) => insert(c))
      await tenant(wid, (c) => insert(c, 'instagram', '124'))
      const url = '/api/v1/channels/hooks/' + wid + '/meta'
      const challenge = '?hub.mode=subscribe&hub.challenge=hello&hub.verify_token='
      assert.equal((await app.inject({ url: url + challenge + 'wrong' })).statusCode, 403)
      assert.equal((await app.inject({ url: url + challenge + verifyToken })).body, 'hello')
      const payload = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: '123',
            time: Date.now(),
            changes: [
              {
                field: 'comments',
                value: { id: '9876', text: 'Private fixture', from: { id: '1001' }, media: { id: '456' } },
              },
            ],
          },
        ],
      })
      const signature = 'sha256=' + createHmac('sha256', appSecret).update(payload).digest('hex')
      const post = (body: string) =>
        app.inject({
          method: 'POST',
          url,
          payload: body,
          headers: { 'x-hub-signature-256': signature, 'content-type': 'application/json' },
        })
      assert.equal((await post(payload + ' ')).statusCode, 403)
      const responses = await Promise.all(Array.from({ length: 8 }, () => post(payload)))
      for (const response of responses) assert.equal(response.statusCode, 200, response.payload)
      const event = await tenant(wid, async (c) => {
        c.uid = uid
        const records = await c.q('select * from channel_events')
        assert.equal(records.length, 1)
        assert.equal(records[0].connection_id, connection.id)
        const jobs = await c.q("select * from jobs where kind='channels.ingest'")
        assert.equal(jobs.length, 1)
        assert(!JSON.stringify({ jobs, records }).includes('Private fixture'))
        const accounts = JSON.stringify(await actions['channels/list'].run(c, {}))
        assert(!accounts.includes(appSecret) && !accounts.includes(secret) && !accounts.includes(verifyToken))
        return records[0].id
      })
      await tick(wid)
      await tenant(wid, async (c) => {
        await handleJob(c, 'channels.ingest', { eventId: event })
        const messages = await c.q('select * from messages')
        assert.equal(messages.length, 1)
        assert.equal(messages[0].body, 'Private fixture')
        assert.equal(messages[0].meta.commentId, '9876')
        assert.equal((await c.q('select last_inbound from identities'))[0].last_inbound, null)
        assert.equal((await c.q('select payload from channel_events'))[0].payload, '')
        await actions['channels/disconnect'].run(c, { connectionId: connection.id })
        assert.equal((await c.q('select secret from connections where id=$1', [connection.id]))[0].secret, '')
      })
    } finally {
      await app.close()
    }
  }))

test('Receipt updates respect provider account boundaries, preserve reads and suppress complaints', async () =>
  fixture(async (wid) => {
    await tenant(wid, async (c) => {
      const a = await insert(c, 'email', 'a@example.org')
      const b = await insert(c, 'email', 'b@example.org')
      const [person] = await c.q('insert into contacts default values returning id')
      for (const connection of [a, b]) {
        const [identity] = await c.q(
          "insert into identities(contact_id,connection_id,address,channel) values($1,$2,'customer@example.org','email') returning id",
          [person.id, connection.id]
        )
        const [v] = await c.q(
          'insert into conversations(contact_id,identity_id) values($1,$2) returning id',
          [person.id, identity.id]
        )
        await c.q(
          "insert into messages(conversation_id,direction,body,provider_id,status) values($1,'out','Test','shared','sent')",
          [v.id]
        )
      }
      for (const status of ['read', 'sent', 'failed'] as const) {
        await ingest(c, a.id, [
          { kind: 'receipt', eventId: id(), providerId: 'shared', status, suppress: status === 'failed' },
        ])
        const [row] = await c.q('select id from channel_events where processed_at is null')
        await handleJob(c, 'channels.ingest', { eventId: row.id })
        const outgoing = await c.q('select meta,status from messages order by status')
        assert.equal(outgoing[0].status, status === 'failed' ? 'failed' : 'delivered')
        assert(outgoing[0].meta.readAt)
        assert.equal(outgoing[1].status, 'sent')
      }
      assert((await c.q('select suppressed from contacts'))[0].suppressed)
    })
  }))

test('OAuth state binds tenant and user, is single-use, expires, never exposes tokens', async () =>
  fixture(async (wid, uid) =>
    fixture(async (other) => {
      const state = randomBytes(32).toString('base64url')
      const insertState = async (c: Ctx, key: string, expired: boolean) =>
        c.q(
          `insert into channel_oauth(user_id,channel,state_hash,payload,expires_at)
    values($1,'instagram',$2,$3,now()+$4::int*interval '1 minute')`,
          [uid, hash(key), secret, expired ? -1 : 10]
        )
      await tenant(wid, (c) => insertState(c, state, false))
      await assert.rejects(
        tenant(other, async (c) => {
          c.uid = uid
          await callback(c, { state })
        }),
        /expired/
      )
      await assert.rejects(
        tenant(wid, async (c) => {
          c.uid = id()
          await callback(c, { state })
        }),
        /expired/
      )
      await tenant(wid, async (c) => {
        c.uid = uid
        await callback(c, { state })
        const { pending } = await actions['channels/setup'].run(c, {})
        assert.equal(pending.length, 1)
        assert.match(pending[0].error, /cancelled/)
        assert(!JSON.stringify(pending).includes(appSecret))
        await assert.rejects(callback(c, { state }), /expired/)
        const expired = randomBytes(32).toString('base64url')
        await insertState(c, expired, true)
        await assert.rejects(callback(c, { state: expired }), /expired/)
        await actions['channels/select'].run(c, { requestId: pending[0].id })
        assert.equal((await actions['channels/setup'].run(c, {})).pending.length, 0)
      })
    })
  ))

test('Demo and unapproved templates cannot cross the provider boundary', async () =>
  fixture(async (wid) => {
    await tenant(wid, async (c) => {
      const connection = await insert(c, 'whatsapp')
      const identity = { channel: 'whatsapp', connection_id: connection.id, address: '123456789' }
      const message = { body: 'Confirm', meta: { template: { name: 'appointment', language: 'en_US' } } }
      await assert.rejects(send({ ...c, demo: true }, connection, identity, message), /matching live account/)
      await assert.rejects(send(c, connection, identity, message), /approved WhatsApp/)
      await c.q(
        `insert into whatsapp_templates(connection_id,provider_id,name,language,category,status,body,usable)
      values($1,'123','appointment','en_US','UTILITY','APPROVED','Confirm',true)`,
        [connection.id]
      )
      await assert.rejects(
        send(c, connection, identity, { ...message, body: 'Altered' }),
        /approved WhatsApp/
      )
      await assert.rejects(
        send(c, { ...connection, workspace_id: id() }, identity, message),
        /matching live account/
      )
      await assert.rejects(
        actions['channels/check'].run({ ...c, demo: true }, { connectionId: connection.id }),
        /demo/
      )
    })
  }))

test('Real Fastify form parser rejects duplicate fields and accepts a signed Twilio opt-out', async () =>
  fixture(async (wid) => {
    const { buildAPI } = await import('../src/server/api')
    const { origin } = await import('../src/server/core')
    const app = await buildAPI()
    try {
      const sid = 'AC' + '4'.repeat(32),
        token = randomBytes(32).toString('hex')
      const account = '+15551110001'
      const row = await tenant(wid, async (c) => {
        const connection = await insert(c, 'sms', account)
        await c.q('update connections set secret=$2 where id=$1', [
          connection.id,
          seal(JSON.stringify({ sid, token })),
        ])
        return connection
      })
      const url = '/api/v1/channels/hooks/' + wid + '/' + row.id
      const fields: Record<string, string> = {
        AccountSid: sid,
        MessageSid: 'SM123',
        To: account,
        From: '+15551110002',
        Body: 'Remove me',
        OptOutType: 'STOP',
      }
      const signature = createHmac('sha1', token)
        .update(
          origin +
            url +
            Object.keys(fields)
              .sort()
              .map((k) => k + fields[k])
              .join('')
        )
        .digest('base64')
      const headers = { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature }
      const payload = new URLSearchParams(fields).toString()
      const post = (payload: string) => app.inject({ url, method: 'POST', payload, headers })
      assert.equal((await post('Body=altered&' + payload)).statusCode, 400)
      assert.equal((await post(payload + '&extra=untrusted')).statusCode, 403)
      const response = await post(payload)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.body, '<Response/>')
      await tick(wid)
      await tenant(wid, async (c) => {
        const [contact] = await c.q('select phone,suppressed from contacts')
        assert.deepEqual(contact, { phone: fields.From, suppressed: true })
        assert.equal((await c.q('select consent from identities'))[0].consent, 'revoked')
      })
    } finally {
      await app.close()
    }
  }))
