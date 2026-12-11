import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { tenant, seal, id } from '../src/server/core'
import { actions, routes } from '../src/server/crm'
import { ingest, handleJob } from '../src/server/channels'
import { normalize } from '../src/server/channels.events'
import { queueMessage, dispatch } from '../src/server/deliveries'

test('Tracked social signup, attribution, link pause, duplicate submission and tenant boundaries', () =>
  fixture(async (wid, uid) => {
    const app = Fastify()
    routes(app)
    const run = (key: string, b: any = {}) =>
      tenant(wid, async (c) => {
        c.uid = uid
        return actions[key].run(c, b)
      })
    try {
      const form = await run('forms/create', {
        name: 'Social enrollment',
        consent: 'News',
        threshold: 50,
        questions: [
          {
            field: 'goal',
            label: 'How soon?',
            options: [
              { answer: 'Now', points: 50 },
              { answer: 'Later', points: 0 },
            ],
          },
        ],
      })
      const link = await run('social/create', { form: form.id, network: 'TikTok', label: 'Spring' })
      const share = await run('social/share', link)
      const uri = new URL(share.url),
        url = uri.pathname + uri.search + '&ref=wrong'
      assert.match(share.qr, /^data:image\/png;/)
      await fixture(async (other) => {
        await assert.rejects(tenant(other, (c) => actions['social/share'].run(c, link)))
        assert.deepEqual(await tenant(other, (c) => actions['social/links'].run(c, {})), [])
      })
      const view = await app.inject({ url })
      assert.equal(view.statusCode, 200, view.body)
      const answer = await app.inject({
        method: 'POST',
        url,
        payload: { answer: '0', state: view.body.match(/name="state" value="([^"]+)"/)?.[1] },
      })
      assert.equal(answer.statusCode, 200, answer.body)
      const payload = {
        state: answer.body.match(/name="state" value="([^"]+)"/)?.[1],
        name: 'Ana',
        email: 'ana@example.test',
        consent: 'yes',
      }
      const submit = () => app.inject({ method: 'POST', url, payload })
      await run('social/change', { id: link.id, active: false })
      assert.ok((await submit()).statusCode >= 400)
      assert.ok((await app.inject({ url })).statusCode >= 400)
      await run('social/change', { id: link.id, active: true })
      for (const r of await Promise.all([submit(), submit()])) assert.equal(r.statusCode, 200, r.body)
      const [report] = await run('social/links')
      assert.deepEqual([report.views, report.leads, report.qualified, report.requested], [1, 1, 1, 1])
      const people = await run('contacts/list', { filters: { source: 'TikTok · Spring' } })
      assert.equal(people.count, 1)
      assert.equal((await run('contacts/detail', { id: people.rows[0].id })).identities.length, 0)
    } finally {
      await app.close()
    }
  }))
test('LINE and Viber revocation callbacks block already queued sends and record permissions once', () =>
  fixture(async (wid) => {
    for (const channel of ['line', 'viber'] as const) {
      const bot = channel === 'line' ? 'U' + 'a'.repeat(32) : 'pa:145'
      const sender = channel === 'line' ? 'U' + 'b'.repeat(32) : 'acct0='
      const src = { mode: 'active', source: { type: 'user', userId: sender }, timestamp: Date.now() - 1000 }
      const messages =
        channel === 'line'
          ? {
              destination: bot,
              events: [
                {
                  ...src,
                  webhookEventId: 'A1',
                  type: 'message',
                  message: { type: 'text', id: '456', text: 'Hello' },
                },
              ],
            }
          : {
              event: 'message',
              message_token: '23',
              timestamp: src.timestamp,
              sender: { id: sender },
              message: { type: 'text', text: 'Hello' },
            }
      const stop =
        channel === 'line'
          ? { destination: bot, events: [{ ...src, webhookEventId: 'B1', type: 'unfollow' }] }
          : { event: 'unsubscribed', message_token: '24', timestamp: Date.now(), user_id: sender }
      const mid = await tenant(wid, async (c) => {
        const [conn] = await c.q(
          "insert into connections(channel,account,status,secret) values($1,$2,'connected',$3) returning id",
          [channel, bot, seal('{}')]
        )
        async function event(body: any) {
          await ingest(c, conn.id, normalize(channel, bot, {}, body))
          for (const row of await c.q('select id from channel_events where processed_at is null'))
            await handleJob(c, 'channels.ingest', { eventId: row.id })
        }
        await event(messages)
        const [ident] = await c.q('select id from identities where connection_id=$1', [conn.id])
        const mid = await queueMessage(c, {
          identityId: ident.id,
          key: id(),
          body: 'Queued before unsubscribe',
        })
        await event(stop)
        await event(stop)
        const logs = await c.q('select status from consents where identity_id=$1', [ident.id])
        assert.deepEqual(logs, [{ status: 'revoked' }])
        return mid
      })
      await dispatch(wid, mid, 1, async () => {
        throw Error('Unexpected send')
      })
      assert.equal(
        (await tenant(wid, (c) => c.q('select status from messages where id=$1', [mid])))[0].status,
        'blocked'
      )
    }
  }))
test('An unsubscribe processed before the original Viber message prevents a fresh reply window', () =>
  fixture(async (wid) => {
    await tenant(wid, async (c) => {
      const [conn] = await c.q(
        "insert into connections(channel,account,status,secret) values('viber','pa:401','connected',$1) returning id",
        [seal('{}')]
      )
      for (const body of [
        { event: 'unsubscribed', timestamp: Date.now(), message_token: '702', user_id: 'user42=' },
        {
          event: 'message',
          timestamp: Date.now() - 3000,
          message_token: '701',
          sender: { id: 'user42=' },
          message: { type: 'text', text: 'Hello' },
        },
      ]) {
        await ingest(c, conn.id, normalize('viber', 'pa:401', {}, body))
        const [row] = await c.q('select id from channel_events where processed_at is null')
        await handleJob(c, 'channels.ingest', { eventId: row.id })
      }
      assert.equal((await c.q('select consent from identities'))[0].consent, 'revoked')
    })
  }))
