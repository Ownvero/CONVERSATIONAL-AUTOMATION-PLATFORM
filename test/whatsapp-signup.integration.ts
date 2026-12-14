import test from 'node:test'
import { strict as assert } from 'node:assert'
import { runInNewContext } from 'node:vm'

// Configure a reserved origin before loading the server. All Graph operations
// below receive an injected transport and SDK events run in a local VM.
process.env.APP_ORIGIN = 'https://ownvero.example.test'
process.env.META_APP_ID = '12345'
process.env.META_APP_SECRET = 'fixture-app-secret'
process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID = '67890'
const { fixture } = await import('./support')
const { tenant, id } = await import('../src/server/core')
const { whatsAppActions, whatsAppFrame, applyWhatsAppRevocation } =
  await import('../src/server/channels.whatsapp')
const { actions, credentials } = await import('../src/server/channels.connect')

test('WhatsApp sandbox accepts only trusted FINISH events paired with codes, in either order', async () =>
  fixture(async (wid) =>
    tenant(wid, async (c) => {
      const { html, policy } = whatsAppFrame(c)
      assert(!html.includes(process.env.META_APP_SECRET!))
      assert.match(policy, /sandbox allow-scripts/)
      assert(!policy.includes('allow-same-origin'))
      assert.throws(() => whatsAppFrame({ ...c, demo: true }))
      for (const codeFirst of [true, false]) {
        const results: any[] = []
        let receive: any, login: any
        const button: any = {}
        const window: any = {
          addEventListener: (event: string, cb: any) => {
            if (event === 'message') receive = cb
          },
        }
        const facebook = {
          init: (options: any) => assert.equal(options.appId, '12345'),
          login: (cb: any, options: any) => {
            login = cb
            assert.equal(options.config_id, '67890')
          },
        }
        runInNewContext(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)![1], {
          window,
          FB: facebook,
          document: { getElementById: () => button },
          parent: { postMessage: (payload: any) => results.push(payload) },
          location: { origin: process.env.APP_ORIGIN },
        })
        window.fbAsyncInit()
        button.onclick()
        const payload = JSON.stringify({
          type: 'WA_EMBEDDED_SIGNUP',
          event: 'FINISH',
          data: { phone_number_id: '101', waba_id: '202' },
        })
        receive({ origin: 'https://fakefacebook.com', data: payload })
        const done = () => login({ authResponse: { code: 'temporary-code' } })
        const finish = () => receive({ origin: 'https://www.facebook.com', data: payload })
        if (codeFirst) done()
        else finish()
        assert.equal(results.length, 0)
        if (codeFirst) finish()
        else done()
        finish()
        assert.equal(results.length, 1)
        assert.equal(results[0].phone, '101')
        assert.equal(results[0].waba, '202')
        assert.equal(results[0].code, 'temporary-code')
      }
    })
  ))

test('Embedded Signup binds state, checks WABA ownership and gates sending on registration without retaining the PIN', async () =>
  fixture(async (wid, uid) => {
    const token = id(),
      verifyToken = id(),
      code = id(),
      pin = '725138'
    let registrations = 0
    const api = whatsAppActions(async (req, writing) => {
      const url = new URL(req.url)
      assert.equal(url.origin, 'https://graph.facebook.com')
      if (url.pathname.endsWith('/oauth/access_token')) {
        assert.equal(url.searchParams.get('code'), code)
        return { access_token: token }
      }
      assert.equal(req.headers?.Authorization, 'Bearer ' + token)
      if (url.pathname.endsWith('/202/phone_numbers'))
        return {
          data: [
            { id: '101', verified_name: 'Store' },
            { id: '303', verified_name: 'Branch' },
          ],
        }
      assert.match(url.pathname, /\/(101|303)\/register$/)
      assert(writing)
      assert.deepEqual(JSON.parse(req.body!), { messaging_product: 'whatsapp', pin })
      registrations++
      if (url.pathname.includes('/303/')) throw new Error('lost acknowledgement')
      return { success: true }
    })
    await tenant(wid, async (c) => {
      c.uid = uid
      const begin = () => api['channels/whatsapp-signup'].run(c, {})
      const finish = api['channels/whatsapp-finish'].run
      const register = api['channels/whatsapp-register'].run
      const payload = { code, waba: '202', phone: '101', verifyToken, state: (await begin()).state }
      await assert.rejects(finish({ ...c, uid: id() }, payload), /expired/)
      const invalid = { ...payload, phone: '999' }
      assert.match((await finish(c, invalid)).error, /did not confirm/)
      await assert.rejects(finish(c, payload), /expired/)
      payload.state = (await begin()).state
      await c.q("update channel_oauth set expires_at=now()-interval '1 minute'")
      await assert.rejects(finish(c, payload), /expired/)
      for (const phone of ['101', '303']) {
        const body = { ...payload, phone, state: (await begin()).state }
        const { id: connectionId } = await finish(c, body)
        assert(connectionId)
        await assert.rejects(finish(c, body), /expired/)
        const details = async () =>
          (await actions['channels/list'].run(c, {})).find((row: any) => row.id === connectionId)
        assert.equal((await details()).lifecycle, 'configured')
        const [row] = await c.q('select * from connections where id=$1', [connectionId])
        assert.equal(credentials(row).token, token)
        assert.equal(credentials(row).waba, '202')
        await assert.rejects(register(c, { connectionId, pin }), /webhook/)
        await c.q(
          "update connections set config=config||jsonb_build_object('subscribedAt',now()) where id=$1",
          [connectionId]
        )
        await assert.rejects(register(c, { connectionId, pin: '12345' }))
        const result = await register(c, { connectionId, pin })
        if (phone === '101') {
          assert(result.ok)
          assert.equal((await details()).lifecycle, 'connected')
        } else {
          assert.match(result.error, /unknown/)
          assert((await details()).registration_uncertain)
          assert.equal((await details()).lifecycle, 'configured')
        }
        await assert.rejects(register(c, { connectionId, pin }), /pending/)
        const exposed = JSON.stringify([
          await details(),
          await c.q('select payload from jobs'),
          await c.q('select payload from events'),
        ])
        for (const value of [verifyToken, token, code, pin, body.state]) assert(!exposed.includes(value))
      }
      assert.equal(registrations, 2)
      const [number] = await c.q("select * from connections where account='101'")
      const event = (partner_app_id: string, waba_id: string, time = number.config.grantedAt) => ({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '999',
            time,
            changes: [
              {
                field: 'account_update',
                value: { event: 'PARTNER_APP_UNINSTALLED', waba_info: { partner_app_id, waba_id } },
              },
            ],
          },
        ],
      })
      for (const invalid of [event('12345', '888'), event('999', '202'), event('12345', '202', 1)])
        assert.equal(await applyWhatsAppRevocation(c, number, '202', invalid), false)
      assert.equal(await applyWhatsAppRevocation(c, number, '202', event('12345', '202')), true)
      const [revoked] = await c.q("select status,secret from connections where account='101'")
      assert.deepEqual(revoked, { status: 'revoked', secret: '' })
    })
  }))
