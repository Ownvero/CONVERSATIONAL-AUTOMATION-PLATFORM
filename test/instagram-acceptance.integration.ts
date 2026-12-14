import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'

Object.assign(process.env, { APP_ORIGIN: 'https://staging.example.test', PREVIEW: 'false' })
const { fixture } = await import('./support')
const { instagramFixture, appSecret, business, token, random, scopes } = await import('./instagram-fixture')
const { actions, buildAPI } = await import('../src/server/api')
const { tenant, id } = await import('../src/server/core')
const { metaTransport, instagramHook } = await import('../src/server/instagram-meta')
const { tick } = await import('../src/server/worker')
const { collectInstagramEvidence } = await import('../scripts/instagram-acceptance')

test('Pilot evidence requires a signed callback, one reservation, the same grant and independent message details', async (t) =>
  fixture(async (wid, uid) => {
    const { account, connectionId } = await instagramFixture(wid)
    const since = new Date(Date.now() - 5000)
    const user = 'pilot_private_42'
    process.env.INSTAGRAM_TEST_USERNAME = user
    const privateBody = random()
    const commentId = '21001987821'
    const sender = '763210111113'
    const mid = 'mid_' + random()
    const app = await buildAPI({ realtime: false })
    t.after(() => app.close())
    const calls: string[] = []
    let wrongRecipient = false
    let createdAt = ''
    t.mock.method(metaTransport, 'request', async (url: string, options: any) => {
      const u = new URL(url)
      assert.equal(u.origin, 'https://graph.facebook.com')
      assert.equal(options.headers.Authorization, 'Bearer ' + token)
      assert(!url.includes(token))
      const path = u.pathname.replace(/^\/v27\.0\//, '')
      const json = (obj: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(obj) })
      calls.push(options.method)
      if (path === account + '/messages') {
        assert.equal(options.method, 'POST')
        return json({ message_id: mid, recipient_id: sender })
      }
      assert.equal(options.method, 'GET')
      if (path === 'me') return json({ client_business_id: business })
      if (path === 'me/assigned_instagram_accounts')
        return json({ data: [{ id: account, username: 'fixture' }] })
      if (path === 'me/permissions')
        return json({ data: scopes.map((permission) => ({ permission, status: 'granted' })) })
      if (path === commentId) return json({ id: commentId, timestamp: createdAt })
      if (path === mid)
        return json({
          id: mid,
          created_time: createdAt,
          from: { id: account },
          to: { data: [{ id: wrongRecipient ? '203' : sender }] },
          message: privateBody,
        })
      throw Error('Unexpected provider read')
    })
    const pilot = (readMeta = false) =>
      collectInstagramEvidence({ connection: connectionId, since, readMeta })
    const run = (name: string, body: any = {}) =>
      tenant(wid, (c) => {
        c.uid = uid
        return actions[name].run(c, { connectionId, ...body })
      })
    const { id: ruleId } = await run('instagram/save', {
      keyword: 'CONSULT',
      message: privateBody,
      enabled: true,
    })
    const before = await pilot()
    assert.equal(before.pilot.signedComments, 0)
    assert.equal(before.pilot.acceptanceRecorded, false)
    assert.deepEqual(calls, [])
    const notify = async (comment: string) => {
      const payload = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: account,
            time: Date.now(),
            changes: [
              {
                field: 'comments',
                value: {
                  timestamp: Date.now(),
                  comment_id: comment,
                  from: { id: sender, username: user },
                  text: 'CONSULT',
                  media: { id: '12345' },
                },
              },
            ],
          },
        ],
      })
      const signature = 'sha256=' + createHmac('sha256', appSecret).update(payload).digest('hex')
      const res = await app.inject({
        method: 'POST',
        url: instagramHook,
        payload,
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      })
      assert.equal(res.statusCode, 200)
    }
    createdAt = new Date().toISOString()
    await Promise.all([notify(commentId), notify(commentId)])
    assert(await tick(wid))
    assert(await tick(wid))
    assert.deepEqual(calls, ['POST'])
    process.env.INSTAGRAM_LIVE_SENDS = 'false'
    const local = await pilot()
    assert.equal(local.pilot.signedComments, 1)
    assert.equal(local.pilot.privateReservation, true)
    assert.equal(local.pilot.acceptanceRecorded, true)
    assert.equal(local.pilot.outboundMessages, 1)
    assert.equal(local.pilot.publicAttempts, 0)
    assert.equal(local.pilot.readReceiptRecorded, false)
    assert.equal(local.remote.message, 'not requested')
    assert.deepEqual(calls, ['POST'])
    const checked = await pilot(true)
    assert.equal(checked.remote.assignment, 'matches')
    assert.equal(checked.remote.corePermissions, 'matches')
    assert.equal(checked.remote.comment, 'matches')
    assert.equal(checked.remote.message, 'matches')
    const output = JSON.stringify([checked, local, before])
    for (const sensitive of [
      token,
      appSecret,
      business,
      user,
      wid,
      uid,
      ruleId,
      account,
      connectionId,
      privateBody,
      commentId,
      sender,
      mid,
    ])
      assert(!output.includes(sensitive))
    wrongRecipient = true
    assert.equal((await pilot(true)).remote.message, 'mismatch')
    assert.equal((await pilot()).pilot.acceptanceRecorded, true)
    assert(calls.slice(1).every((m) => m === 'GET'))
    process.env.INSTAGRAM_TEST_USERNAME = ''
    assert.equal((await pilot()).pilot.signedComments, 0)
    await assert.rejects(pilot(true))
    process.env.INSTAGRAM_TEST_USERNAME = user
    await assert.rejects(collectInstagramEvidence({ connection: id(), since }))
    await assert.rejects(
      collectInstagramEvidence({ connection: connectionId, since: new Date(Date.now() - 8 * 86400000) })
    )
    await run('channels/disconnect')
    await assert.rejects(pilot())
  }))
