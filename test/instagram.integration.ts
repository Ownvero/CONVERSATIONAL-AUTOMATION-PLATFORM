import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHmac } from 'node:crypto'

const random = () => randomBytes(24).toString('hex')
const secret = random(),
  verify = random(),
  token = random()
Object.assign(process.env, {
  APP_ORIGIN: 'https://workspace.example.com',
  PREVIEW: 'false',
  INSTAGRAM_LOGIN: 'unified',
  INSTAGRAM_META_APP_SECRET: secret,
  INSTAGRAM_META_APP_ID: '41413',
  INSTAGRAM_META_CONFIG_ID: '123123',
  INSTAGRAM_VERIFY_TOKEN: verify,
  INSTAGRAM_LIVE_SENDS: 'true',
  INSTAGRAM_TEST_USERNAME: 'guest',
})
const { tenant, hash, pool, origin } = await import('../src/server/core')
const { fixture } = await import('./support')
const { buildAPI } = await import('../src/server/api')
const { tick } = await import('../src/server/worker')
const { metaTransport, instagramHook } = await import('../src/server/instagram-meta')
const { fallback } = await import('../src/server/instagram')
const { dispatch } = await import('../src/server/deliveries')

test('Unified Login, signed events, private and public delivery, durable reservations and tenant isolation', async (t) => {
  const account = '178' + String(Date.now())
  const app = await buildAPI({ realtime: false })
  const second = await buildAPI({ realtime: false })
  const sends: any[] = [],
    publicPosts: any[] = [],
    requests: string[] = []
  let result: any = { message_id: 'mid1' },
    status = 200,
    at = new Date()
  let authOK = true
  t.mock.method(metaTransport, 'request', async (url: string, opt: any = {}) => {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname !== 'graph.facebook.com' || !pathname.startsWith('/v27.0/')) authOK = false
    requests.push(pathname)
    const body = opt.body ? JSON.parse(opt.body) : undefined
    const json = (r: any, s = 200) => ({
      status: s,
      body: JSON.stringify(r),
      headers: { 'retry-after': '125' },
    })
    if (pathname.endsWith('/oauth/access_token')) {
      if (searchParams.get('client_secret') !== secret || searchParams.get('client_id') !== '41413')
        authOK = false
      return json({ access_token: token, expires_in: 3600 })
    }
    if (opt.headers?.Authorization !== 'Bearer ' + token || url.includes(token)) authOK = false
    if (pathname.endsWith('/me')) return json({ client_business_id: '12345' })
    if (pathname.endsWith('/me/assigned_instagram_accounts'))
      return json({ data: [{ id: account, username: 'fixture' }] })
    if (pathname.endsWith('/' + account + '/subscribed_apps'))
      return json({ success: body.subscribed_fields === 'comments,messages' })
    if (pathname.endsWith('/' + account + '/messages')) {
      sends.push(body)
      if (result === null) throw Error('Network interrupted')
      return json(result, status)
    }
    if (pathname.endsWith('/replies')) {
      publicPosts.push({ path: pathname, body })
      return json({ id: 'public-' + publicPosts.length })
    }
    return json({ id: pathname.split('/').at(-1), timestamp: at.toISOString() })
  })
  try {
    await fixture(async (wid, uid) =>
      fixture(async (other, otherUid) => {
        const setup = async (w: string, u: string) => {
          const key = random()
          await pool.query(
            "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '10 minutes')",
            [hash(key), u, w]
          )
          return { cookie: '__Host-ovsession=' + key, origin, 'x-ownvero': '1' }
        }
        const headers = await setup(wid, uid),
          otherHeaders = await setup(other, otherUid)
        const post = (path: string, payload: any = {}, h = headers, api = app) =>
          api.inject({ method: 'POST', url: '/api/v1/' + path, headers: h, payload })
        const ok = async (path: string, payload: any = {}, api = app) => {
          const r = await post(path, payload, headers, api)
          assert.equal(r.statusCode, 200, r.statusCode === 200 ? '' : path + ' ' + r.json().error)
          return r.json()
        }
        const first = await ok('channels/oauth', { channel: 'instagram' })
        const url = new URL(first.url)
        assert.equal(url.hostname, 'www.facebook.com')
        assert.equal(url.searchParams.get('config_id'), '123123')
        assert(!url.searchParams.has('scope') && !url.href.includes(secret))
        const cb = '/api/v1/channels/oauth?code=mock&state=' + url.searchParams.get('state')
        assert.equal((await app.inject({ url: cb, headers: otherHeaders })).statusCode, 403)
        assert.equal((await app.inject({ url: cb, headers })).statusCode, 302)
        assert.equal((await app.inject({ url: cb, headers })).statusCode, 403)
        const pending = await ok('channels/setup')
        assert(!JSON.stringify(pending).includes(token))
        assert.deepEqual(pending.instagramRequirements, [])
        assert(!JSON.stringify(pending).includes(verify))
        assert(!JSON.stringify(pending).includes(secret))
        const requestId = pending.pending[0].id
        assert.equal((await post('channels/select', { requestId, account }, otherHeaders)).statusCode, 410)
        const { id: connectionId } = await ok('channels/select', { requestId, account })
        const rows = (sql: string, params: any[] = []) => tenant(wid, (c) => c.q(sql, params))
        assert(!(await rows('select secret from connections'))[0].secret.includes(token))
        const rule = {
          connectionId,
          keyword: 'GUIDE',
          link: 'https://example.com/guide',
          message: 'Here is the guide',
          publicReply: 'Please check your requests.',
          enabled: true,
        }
        const summary = () => ok('instagram/summary', { connectionId })
        assert.equal((await post('instagram/save', rule, otherHeaders)).statusCode, 404)
        assert.equal((await post('instagram/summary', { connectionId }, otherHeaders)).statusCode, 404)
        process.env.INSTAGRAM_LIVE_SENDS = 'false'
        assert.equal((await post('instagram/save', rule)).statusCode, 403)
        process.env.INSTAGRAM_LIVE_SENDS = 'true'
        const before = await summary()
        assert(before.registered && !before.reconnect && !before.invalidAudience)
        const saves = await Promise.all(
          [app, second].map((server) => post('instagram/save', { ...rule, revision: null }, headers, server))
        )
        assert.deepEqual(saves.map((response) => response.statusCode).sort(), [200, 409])
        assert.equal((await post('instagram/pause', { connectionId, revision: null })).statusCode, 409)
        assert((await summary()).rule.enabled_at)
        const verifyURL = instagramHook + '?hub.mode=subscribe&hub.challenge=ok&hub.verify_token='
        assert.equal((await app.inject(verifyURL + 'wrong')).statusCode, 403)
        assert.equal((await app.inject(verifyURL + verify)).body, 'ok')
        function hook(payload: string) {
          const sig = 'sha256=' + createHmac('sha256', secret).update(payload).digest('hex')
          return (suffix = '') =>
            app.inject({
              url: instagramHook,
              method: 'POST',
              payload: payload + suffix,
              headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
            })
        }
        const comment = (id: string, text = 'Please send GUIDE!', from = '9876', username = 'guest') =>
          hook(
            JSON.stringify({
              object: 'instagram',
              entry: [
                {
                  id: account,
                  time: Date.now(),
                  changes: [
                    {
                      field: 'comments',
                      value: {
                        id,
                        from: { id: from, username },
                        text,
                        media: { id: '888', media_product_type: 'FEED' },
                      },
                    },
                  ],
                },
              ],
            })
          )
        const run = async () => assert(await tick(wid))
        const resume = async () => {
          await rows("update rate_slots set next_at=now()-interval '1 second'")
          await rows(
            "update jobs set due_at=now()-interval '1 second' where status='pending' and kind in ('send','instagram.public','channels.ingest')"
          )
        }
        const deliver = async (id: string) => {
          at = new Date()
          assert.equal((await comment(id)()).statusCode, 200)
          await resume()
          await run()
          await run()
        }
        assert.equal((await comment('50')(' ')).statusCode, 403)
        await comment('51', 'GUIDE', account)()
        await comment('52', 'GUIDE', '188', 'Fixture')()
        const dm = (echo: boolean) =>
          hook(
            JSON.stringify({
              object: 'instagram',
              entry: [
                {
                  id: account,
                  messaging: [
                    {
                      sender: { id: '9876' },
                      recipient: { id: account },
                      timestamp: Date.now(),
                      message: { mid: 'dm' + echo, text: 'hello', is_echo: echo },
                    },
                  ],
                },
              ],
            })
          )()
        await dm(true)
        const malformed = hook(
          JSON.stringify({
            object: 'instagram',
            entry: [
              null,
              {
                id: account,
                time: Date.now(),
                changes: [
                  null,
                  {
                    field: 'comments',
                    value: { id: '33', from: { id: '888', username: {} }, text: 'GUIDE' },
                  },
                ],
                messaging: [null],
              },
            ],
          })
        )
        assert.equal((await malformed()).statusCode, 200)
        assert.equal((await rows('select * from channel_events')).length, 0)
        await comment('502', 'GUIDE', '888', 'bystander')()
        await run()
        assert.equal((await rows('select * from conversations')).length, 0)
        at = new Date(Date.now() - 100000)
        await comment('53')()
        await run()
        assert.equal((await rows('select * from conversations')).length, 0)
        at = new Date()
        const repeated = comment('54')
        const requestsBefore = requests.length
        const response = await Promise.all(Array.from({ length: 6 }, () => repeated()))
        assert(response.every((r) => r.statusCode === 200))
        assert.equal(requests.length, requestsBefore)
        const pendingEvents = await rows('select * from channel_events where processed_at is null')
        assert.equal(pendingEvents.length, 1)
        assert(!pendingEvents[0].payload.includes('GUIDE'))
        assert.equal((await tenant(other, (c) => c.q('select * from channel_events'))).length, 0)
        await run()
        await run()
        assert.deepEqual(sends, [
          { recipient: { comment_id: '54' }, message: { text: rule.message + '\n' + rule.link } },
        ])
        assert.equal(publicPosts.length, 0)
        await resume()
        await run()
        assert.deepEqual(publicPosts[0], { path: '/v27.0/54/replies', body: { message: rule.publicReply } })
        await repeated()
        assert.equal((await rows("select * from messages where direction='out'")).length, 1)
        const activity = (await summary()).activity
        assert(
          activity.some((a: any) => a.kind === 'private' && a.status === 'sent' && a.provider_id === 'mid1')
        )
        const { id } = (await ok('inbox/list', { queue: 'unread' })).conversations[0]
        const opened = await ok('inbox/thread', { id })
        assert.equal(opened.detail.last_inbound, null)
        await ok('inbox/update', { id, read: true, seen: opened.messages.at(-1).id })
        assert.equal((await ok('inbox/thread', { id }, second)).detail.unread, 0)
        assert.equal((await post('inbox/thread', { id }, otherHeaders)).statusCode, 404)
        assert.equal((await tenant(other, (c) => c.q('select * from instagram_activity'))).length, 0)
        status = 429
        result = { error: { code: 4, message: 'Slow down ' + token } }
        await deliver('55')
        assert.equal(sends.length, 2)
        const [job] = await rows("select * from jobs where status='pending' and kind='send'")
        assert(job.due_at.getTime() - Date.now() > 120000)
        const limited = (await summary()).activity[0]
        assert.equal(limited.status, 'rate_limited')
        assert(Date.parse((await summary()).retryAt) > Date.now())
        assert(limited.detail.includes('Slow down') && !limited.detail.includes(token))
        await rows("update jobs set due_at=now() where status='pending' and kind='send'")
        await run()
        assert.equal(sends.length, 2)
        status = 503
        result = { error: { code: 2, is_transient: true, message: 'Temporarily unavailable' } }
        await resume()
        await run()
        assert.equal((await summary()).activity[0].status, 'temporary')
        status = 400
        result = { error: { code: 551, message: 'User cannot receive messages' } }
        await resume()
        await run()
        assert.equal((await summary()).activity[0].status, 'blocked')
        await resume()
        await run()
        assert.deepEqual(publicPosts[1], { path: '/v27.0/55/replies', body: { message: fallback } })
        assert(
          !(await summary()).activity.some(
            (a: any) => a.comment_id === '55' && a.kind === 'private' && a.status === 'sent'
          )
        )
        result = null
        await deliver('56')
        const uncertain = (await summary()).activity[0]
        assert.equal(uncertain.status, 'uncertain')
        assert.equal(
          (
            await post('ops/reconcile', {
              id: uncertain.message_id,
              status: 'sent',
              reference: 'unsupported',
            })
          ).statusCode,
          409
        )
        const count = sends.length
        await dispatch(wid, uncertain.message_id, 5)
        await comment('56')()
        assert.equal(sends.length, count)
        await dm(false)
        await run()
        assert((await ok('inbox/thread', { id })).detail.last_inbound)
        await resume()
        at = new Date()
        await comment('57')()
        await run()
        await ok('instagram/pause', { connectionId })
        await run()
        assert.equal(sends.length, count)
        await ok('instagram/save', rule)
        status = 400
        result = { error: { code: 190, error_subcode: 463, message: 'Access was revoked' } }
        await deliver('58')
        const expired = await summary()
        assert(expired.reconnect)
        assert.equal(expired.rule.enabled_at, null)
        const resubscribe = await ok('channels/subscribe', { connectionId })
        assert.equal(resubscribe.ok, false)
        assert.match(resubscribe.error, /Reconnect Instagram/)
        assert.match(expired.activity[0].detail, /Reconnect.*190\/463.*Access was revoked/)
        assert.equal(publicPosts.length, 2)
        assert(authOK)
      })
    )
  } finally {
    await second.close()
    await app.close()
  }
})

test('A live owner issues an email-bound, expiring, one-use administrator invitation', async () => {
  const app = await buildAPI({ realtime: false })
  const email = random() + '@example.test'
  const pass = random()
  try {
    await fixture(async (wid, uid) => {
      const key = random()
      await pool.query(
        "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '1 minute')",
        [hash(key), uid, wid]
      )
      const post = (path: string, payload: any, cookie = '') =>
        app.inject({
          method: 'POST',
          url: '/api/v1/' + path,
          headers: { cookie, origin, 'x-ownvero': '1' },
          payload,
        })
      const request = async () => {
        const r = await post(
          'team/invite',
          { name: 'Partner', email, role: 'admin' },
          '__Host-ovsession=' + key
        )
        assert.equal(r.statusCode, 200)
        return r.json().url.split('#invite/')[1]
      }
      const accept = (invite: string, addr = email) =>
        post('auth/accept', { email: addr, invite, password: pass })
      const stale = await request()
      await tenant(wid, (c) => c.q('update workspace_invites set expires_at=now()'))
      assert.equal((await accept(stale)).statusCode, 403)
      const previous = await request(),
        invite = await request()
      assert.equal((await accept(previous)).statusCode, 403)
      assert.equal((await accept(invite, 'other@example.test')).statusCode, 403)
      const r = await accept(invite)
      assert.equal(r.statusCode, 200)
      const me = (await post('account/me', {}, String(r.headers['set-cookie']).split(';')[0])).json()
      assert.equal(me.user.role, 'admin')
      assert.equal(me.workspace.id, wid)
      assert.equal(me.workspace.demo, false)
      assert.equal((await accept(invite)).statusCode, 403)
      assert.equal((await post('auth/login', { email, password: pass })).statusCode, 200)
      assert.equal((await post('auth/login', { demo: true })).statusCode, 401)
    })
  } finally {
    await pool.query('delete from users where email=$1', [email])
    await app.close()
  }
})
