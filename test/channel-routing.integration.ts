import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { tenant, seal, id } from '../src/server/core'
import { actions, handleJob, ingest } from '../src/server/channels'
import { actions as inbox } from '../src/server/inbox'
import { canMessageTikTok } from '../src/server/channels.connect'
import { buildRequest, preserveToken } from '../src/server/channels.adapters'
import { normalize } from '../src/server/channels.events'
import { dispatch } from '../src/server/deliveries'
import { buildAPI } from '../src/server/api'

test('Signed business messages require a separate account grant at ingress, consumption and dispatch', async () => {
  const before = process.env.TIKTOK_MESSAGING_APPROVED
  process.env.TIKTOK_MESSAGING_APPROVED = 'true'
  const app = await buildAPI({ realtime: false })
  try {
    await fixture(async (wid, uid) => {
      const keys = { businessMessaging: true, businessId: 'biz', token: id(), appSecret: id() }
      const config = {
        generation: id(),
        region: 'SG',
        businessAccount: true,
        messagingGrant: true,
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      }
      const account = await tenant(
        wid,
        async (c) =>
          (
            await c.q(
              "insert into connections(name,channel,account,status,secret,config) values('TikTok','tiktok','biz','connected',$1,$2) returning *",
              [seal(JSON.stringify(keys)), config]
            )
          )[0]
      )
      assert(canMessageTikTok(account))
      for (const patch of [
        { oauth: true },
        { region: 'USA' },
        { region: 'UK' },
        { region: 'ZZ' },
        { messagingGrant: false },
        { expiresAt: 'expired' },
        { businessAccount: false },
      ])
        assert(!canMessageTikTok({ ...account, config: { ...config, ...patch } }))
      for (const patch of [
        { businessId: 'other' },
        { businessMessaging: false },
        { refreshToken: id() },
        { clientKey: id() },
      ])
        assert(!canMessageTikTok({ ...account, secret: seal(JSON.stringify({ ...keys, ...patch })) }))
      const ts = Math.floor(Date.now() / 1000)
      const post = (business_id: string, message_id: string) => {
        const payload = JSON.stringify({
          event: 'im.message',
          business_id,
          create_time: ts,
          content: {
            conversation_id: 'conversation_1',
            from_user_id: 'customer_1',
            message_id,
            text: 'Interested',
            referral: { ad_id: 'ad_1' },
          },
        })
        return app.inject({
          method: 'POST',
          url: '/api/v1/channels/hooks/' + wid + '/' + account.id,
          payload,
          headers: {
            'content-type': 'application/json',
            'tiktok-signature':
              't=' +
              ts +
              ',s=' +
              createHmac('sha256', keys.appSecret)
                .update(ts + '.' + payload)
                .digest('hex'),
          },
        })
      }
      assert.equal((await post('other', 'foreign')).statusCode, 403)
      assert.equal((await post('biz', 'scoped')).statusCode, 200)
      assert.equal((await post('biz', 'scoped')).statusCode, 200)
      const messageId = await tenant(wid, async (c) => {
        c.uid = uid
        const events = await c.q('select id from channel_events')
        assert.equal(events.length, 1)
        await handleJob(c, 'channels.ingest', { eventId: events[0].id })
        const [v] = await c.q('select id from conversations')
        assert.equal((await inbox['inbox/thread'].run(c, { id: v.id })).blocked, null)
        const result = await inbox['inbox/send'].run(c, { id: v.id, key: id(), body: 'Text reply' })
        assert(result.id)
        const request = buildRequest(
          'tiktok',
          'biz',
          keys,
          'conversation_1',
          { body: 'Text reply', meta: { tiktokMessagingEligible: true } },
          ''
        )
        assert.equal(JSON.parse(request.body!).recipient, 'conversation_1')
        assert.equal(
          (await actions['channels/registry'].run(c, {})).entitlements.tiktokBusinessMessaging,
          true
        )
        return result.id
      })
      assert.equal((await post('biz', 'before_rotation')).statusCode, 200)
      process.env.TIKTOK_MESSAGING_APPROVED = 'false'
      assert.equal((await post('biz', 'after_rotation')).statusCode, 403)
      await dispatch(wid, messageId, 1, async () => assert.fail('Revocation must stop queued sends'))
      await tenant(wid, async (c) => {
        assert.equal((await c.q('select status from messages where id=$1', [messageId]))[0].status, 'blocked')
        const [event] = await c.q('select id from channel_events where processed_at is null')
        await handleJob(c, 'channels.ingest', { eventId: event.id })
        assert.equal((await c.q("select id from messages where direction='in'")).length, 1)
        const [v] = await c.q('select id from conversations')
        assert.match((await inbox['inbox/thread'].run(c, { id: v.id })).blocked, /unavailable/)
        assert.equal(
          (await actions['channels/registry'].run(c, {})).entitlements.tiktokBusinessMessaging,
          false
        )
      })
    })
  } finally {
    if (before === undefined) delete process.env.TIKTOK_MESSAGING_APPROVED
    else process.env.TIKTOK_MESSAGING_APPROVED = before
    await app.close()
  }
})

test('Only actual Messenger and WhatsApp referral replies open a window, and STOP overrides attribution', async () =>
  fixture(async (wid) =>
    tenant(wid, async (c) => {
      const ts = Math.floor(Date.now() / 1000)
      const wa = normalize(
        'whatsapp',
        '100',
        { waba: '200' },
        {
          object: 'whatsapp_business_account',
          entry: [
            {
              id: '200',
              changes: [
                {
                  field: 'messages',
                  value: {
                    metadata: { phone_number_id: '100' },
                    messages: [
                      {
                        from: '44123456789',
                        id: 'wamid.test',
                        timestamp: String(ts),
                        type: 'text',
                        text: { body: 'STOP' },
                        referral: { source_id: 'ad123', source_type: 'ad', ctwa_clid: 'click123' },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }
      )
      const messenger = normalize(
        'messenger',
        '100',
        {},
        {
          object: 'page',
          entry: [
            {
              id: '100',
              time: ts,
              messaging: [
                {
                  sender: { id: '11' },
                  recipient: { id: '100' },
                  timestamp: ts * 1000,
                  postback: { mid: 'postback', payload: 'offer', referral: { ref: 'promo', source: 'ADS' } },
                },
                {
                  sender: { id: '22' },
                  recipient: { id: '100' },
                  timestamp: ts * 1000,
                  referral: { source: 'ADS', ad_id: 'impression' },
                },
                {
                  sender: { id: '33' },
                  recipient: { id: '100' },
                  message: { mid: 'without-time', text: 'delayed' },
                },
              ],
            },
          ],
        }
      )
      assert.equal(messenger.length, 2)
      for (const [channel, events] of [
        ['whatsapp', wa],
        ['messenger', messenger],
      ] as const) {
        const [row] = await c.q(
          "insert into connections(name,channel,account,status,secret) values('Ads',$1,'100','connected',$2) returning id",
          [channel, seal('{}')]
        )
        await ingest(c, row.id, events)
        for (const job of await c.q('select id from channel_events where processed_at is null'))
          await handleJob(c, 'channels.ingest', { eventId: job.id })
      }
      const rows = await c.q(
        'select i.address,i.last_inbound,m.meta,p.suppressed from identities i join contacts p on p.id=i.contact_id join conversations v on v.identity_id=i.id join messages m on m.conversation_id=v.id order by i.address'
      )
      assert.equal(rows.length, 3)
      assert(rows.every((r) => r.meta.type === 'referral'))
      assert.equal(rows[0].meta.source, 'promo')
      assert.equal(rows[0].last_inbound.getTime(), ts * 1000)
      assert.equal(rows[1].last_inbound, null)
      assert.equal(rows[2].meta.clickId, 'click123')
      assert(rows[2].suppressed)
      assert.equal(
        JSON.parse('{"message_template_id":9345678901234567890}', preserveToken).message_template_id,
        '9345678901234567890'
      )
    })
  ))
