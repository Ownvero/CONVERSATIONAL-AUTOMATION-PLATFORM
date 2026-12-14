import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { id, seal, tenant } from '../src/server/core'
import { actions, send } from '../src/server/channels'
import { twilioSender } from '../src/server/channels.connect'
import { checkTikTokMessagingEligibility } from '../src/shared/channel-registry'

test('Twilio capabilities are scoped to the chosen sender and rechecked before MMS transport', async () => {
  const account = '+15551230001'
  const keys = { sid: 'AC' + '1'.repeat(32), token: id() }
  const inspect = (sms: unknown, mms: unknown, account_sid: string = keys.sid) =>
    twilioSender(account, keys, async (req) => {
      assert.equal(new URL(req.url).searchParams.get('PhoneNumber'), account)
      return {
        incoming_phone_numbers: [
          { phone_number: '+15551230002', account_sid, capabilities: { sms: true, mms: true } },
          { phone_number: account, account_sid, capabilities: { sms, mms } },
        ],
      }
    })
  await assert.rejects(inspect(false, true))
  await assert.rejects(inspect(true, true, 'AC_other'))
  await assert.rejects(inspect('true', true))
  assert.equal((await inspect(true, 'true')).mms, false)
  await fixture(async (wid) => {
    await tenant(wid, async (c) => {
      const secret = seal(JSON.stringify(keys))
      const [row] = await c.q(
        "insert into connections(name,channel,account,status,secret,config) values('Shop','sms',$1,'connected',$2,$3) returning *",
        [account, secret, await inspect(true, false)]
      )
      const registry = async () => (await actions['channels/registry'].run(c, {})).secondaryAccounts[0]
      assert.deepEqual((await registry()).outboundFormats, ['text'])
      const identity = { channel: 'sms', address: '+15551230003', connection_id: row.id }
      const message = { body: 'Hi', media: { type: 'image', url: 'https://example.org/image.png' } }
      for (const config of [row.config, {}])
        await assert.rejects(send(c, { ...row, config }, identity, message), /MMS is unconfirmed/)
      await c.q('update connections set config=$2 where id=$1', [row.id, await inspect(true, true)])
      assert.deepEqual((await registry()).outboundFormats, ['text', 'media'])
      const registryDemo = await actions['channels/registry'].run({ ...c, demo: true }, {})
      assert.deepEqual(registryDemo.secondaryAccounts[0].outboundFormats, [])
      await c.q("update connections set status='revoked' where id=$1", [row.id])
      assert.deepEqual((await registry()).outboundFormats, [])
    })
  })
})

test('Secondary registry isolates tenants and withholds unconfirmed grants and invalid connections', async () => {
  const marker = id()
  const secret = seal(JSON.stringify({ token: marker }))
  await fixture(async (other) => {
    await tenant(other, (c) =>
      c.q(
        "insert into connections(name,channel,account,status,secret) values('Other','line','other','connected',$1)",
        [secret]
      )
    )
    await fixture(async (wid) => {
      await tenant(wid, async (c) => {
        for (const [channel, config] of [
          ['whatsapp', { registrationUncertain: true }],
          ['telegram', { expiresAt: 'missing' }],
          ['viber', { expiresAt: new Date(Date.now() - 60000).toISOString() }],
          ['line', { configuredOnly: true }],
          ['messenger', { degraded: true }],
          ['email', { private: marker }],
          ['tiktok', { oauth: true, grantedScopes: ['video.list', 'user.info.basic', marker] }],
        ]) {
          await c.q(
            "insert into connections(name,channel,account,status,secret,config) values('Test',$1,'fixture','connected',$2,$3)",
            [channel, secret, config]
          )
        }
        const registry = await actions['channels/registry'].run(c, {})
        assert(!JSON.stringify(registry).includes(marker))
        assert(!JSON.stringify(registry).includes(secret))
        assert.equal(registry.secondaryAccounts.length, 7)
        const accounts = Object.fromEntries(registry.secondaryAccounts.map((a: any) => [a.channel, a]))
        assert.equal(accounts.whatsapp.state, 'configured')
        assert.equal(accounts.telegram.state, 'degraded')
        assert.equal(accounts.viber.state, 'revoked')
        assert.equal(accounts.line.state, 'configured')
        assert.equal(accounts.messenger.state, 'degraded')
        assert.equal(accounts.email.grantedScopes, null)
        assert.deepEqual(accounts.tiktok.grantedScopes, ['user.info.basic', 'video.list'])
        for (const a of registry.secondaryAccounts)
          if (a.channel !== 'email') assert.deepEqual(a.outboundFormats, [])
        const [row] = await c.q("select * from connections where channel='telegram'")
        await assert.rejects(
          send(c, row, { channel: 'telegram', address: '123' }, { body: 'Hi' }),
          /Credentials expired/
        )
        await assert.rejects(actions['channels/videos'].run(c, { connectionId: row.id }), /Login Kit/)
      })
    })
  })
})

test('Business Messaging rejects aggregate, obsolete and unassigned country codes', () => {
  const opts = { appApproved: true, businessAccount: true, messagingGrant: true }
  for (const region of ['FX', 'DD', 'EU', 'EZ', 'UN', 'XA', 'ZZ', 'UK', 'GB', 'AA']) {
    assert.equal(checkTikTokMessagingEligibility({ ...opts, region }).eligible, false, region)
  }
  assert.equal(checkTikTokMessagingEligibility({ ...opts, region: 'sg' }).eligible, true)
})
