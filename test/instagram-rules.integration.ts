import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { fixture } from './support'
import { instagramFixture, appSecret, business, token, random, scopes } from './instagram-fixture'
import { tenant, unseal } from '../src/server/core'
import { actions, buildAPI } from '../src/server/api'
import { tick } from '../src/server/worker'
import { metaTransport, instagramHook, sendInstagram } from '../src/server/instagram-meta'
import { compileGuidedAutomation } from '../src/shared/guided'

// Use the signed callback, durable queue and delivery path. Only Graph HTTPS
// is faked. These are local contract tests, never evidence of live delivery.
async function workspace(t: TestContext, wid: string, uid: string) {
  const { account, connectionId } = await instagramFixture(wid)
  const sends: any[] = []
  const calls: any[] = []
  const state = {
    live: 'STARTED',
    token: random(),
    business,
    scopes,
    unreachable: false,
    evidence: {},
    sendStatus: 200,
  }
  const app = await buildAPI({ realtime: false })
  t.after(() => app.close())
  t.mock.method(metaTransport, 'request', async (url: string, opts: any) => {
    const u = new URL(url)
    const path = u.pathname.slice('/v27.0'.length)
    assert.equal(u.hostname, 'graph.facebook.com')
    assert.equal(u.pathname, '/v27.0' + path)
    assert(!url.includes(token) && !url.includes(state.token))
    const body = opts.body ? JSON.parse(opts.body) : undefined
    calls.push({ path, body, method: opts.method })
    const json = (data: any) => ({ status: 200, headers: {}, body: JSON.stringify(data) })
    if (path === '/' + account + '/messages') {
      sends.push(body)
      if (state.sendStatus !== 200)
        return {
          status: state.sendStatus,
          headers: {},
          body: JSON.stringify({ error: { message: 'Provider error' } }),
        }
      return json({ message_id: 'sent' + sends.length })
    }
    if (path === '/' + account + '/live_media') return json({ data: [{ id: '44', live_status: state.live }] })
    if (path === '/' + account + '/subscribed_apps' || path === '/' + account + '/messenger_profile')
      return json({ success: true })
    if (path === '/' + business + '/system_user_access_tokens') {
      if (state.unreachable) throw new Error('timeout')
      return json({ access_token: state.token, expires_in: 3600 })
    }
    if (path === '/syntheticMid123') return json(state.evidence)
    if (path === '/me') return json({ client_business_id: state.business })
    if (path === '/' + account) return json({ id: account, username: 'fixture' })
    if (path === '/me/permissions')
      return json({ data: state.scopes.map((permission) => ({ permission, status: 'granted' })) })
    throw Error('Unexpected Graph request')
  })
  const sql = (query: string, values: any[] = []) => tenant(wid, (c) => c.q(query, values))
  const run = (path: string, input: any = {}) =>
    tenant(wid, (c) => {
      c.uid = uid
      return actions[path].run(c, path.startsWith('flows/') ? input : { connectionId, ...input })
    })
  const rule = (triggerType: string, message: string, extra: any = {}) =>
    run('instagram/save', {
      triggerType,
      name: message,
      keyword: 'GUIDE',
      enabled: true,
      message,
      createNew: true,
      ...extra,
    })
  const hook = async (entry: any) => {
    const payload = JSON.stringify({
      object: 'instagram',
      entry: [{ id: account, time: Date.now(), ...entry }],
    })
    const sig = 'sha256=' + createHmac('sha256', appSecret).update(payload).digest('hex')
    const result = await app.inject({
      method: 'POST',
      url: instagramHook,
      payload,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig },
    })
    assert.equal(result.statusCode, 200)
  }
  const messages = (events: any[]) =>
    hook({
      messaging: events.map((m) => ({
        sender: { id: '551' },
        recipient: { id: account },
        timestamp: Date.now(),
        ...m,
      })),
    })
  const comment = (id: string, text = 'GUIDE', live = false) =>
    hook({
      changes: [
        {
          field: live ? 'live_comments' : 'comments',
          value: {
            comment_id: id,
            from: { id: '551', username: 'guest' },
            timestamp: Date.now(),
            text,
            media: {
              id: live ? '44' : '111',
              media_product_type: live ? 'LIVE' : 'REELS',
              ad_id: '873',
              original_media_id: '987',
            },
          },
        },
      ],
    })
  const drain = async () => {
    for (let i = 0; i < 40; i++) {
      await sql("update rate_slots set next_at=now()-interval '1 second'")
      if (!(await tick(wid))) return
    }
    assert.fail('Queue did not drain')
  }
  return { account, connectionId, sql, run, rule, messages, comment, drain, sends, calls, state }
}

test('Unified Login comment_id, media and ad attribution, DM, story, referral, receipt, STOP and replay', async (t) =>
  fixture(async (wid, uid) => {
    const { sql, run, rule, messages, comment, drain, sends } = await workspace(t, wid, uid)
    await rule('comment', 'Fallback')
    const scoped = await rule('comment', 'Reel', { mediaId: '987' })
    await rule('dm_keyword', 'DM')
    await rule('story_mention', 'Mention', { keyword: '', matchMode: 'any' })
    await rule('story_reply', 'Story', { mediaId: '663' })
    await rule('ad_referral', 'Offer', { matchMode: 'exact', keyword: 'coupon, 7782' })
    await sql("update instagram_rules set enabled_at=clock_timestamp()-interval '1 second'")
    await Promise.all([comment('1'), comment('1')])
    await drain()
    assert.deepEqual([...sends], [{ recipient: { comment_id: '1' }, message: { text: 'Reel' } }])
    assert.equal((await sql('select last_inbound from identities'))[0].last_inbound, null)
    const [out] = await sql("select meta from messages where direction='out'")
    assert.equal(out.meta.adId, '873')
    assert.equal(out.meta.mediaId, '111')
    assert.equal(out.meta.instagramRuleId, scoped.id)
    await messages([{ read: { mid: 'sent1' } }])
    await drain()
    const summary = await run('instagram/summary')
    assert.equal(summary.activity[0].delivery_status, 'delivered')
    assert.ok(summary.activity[0].read_at)
    assert.equal(summary.activity[0].rule_name, 'Reel')
    // A bare ad impression must not even open a conversation window.
    await messages([{ referral: { type: 'OPEN_THREAD', source: 'ADS', ad_id: '7782' } }])
    await drain()
    assert.equal((await sql('select last_inbound from identities'))[0].last_inbound, null)
    assert.equal(sends.length, 1)
    const batch = [
      {
        message: {
          mid: 'mention',
          attachments: [{ type: 'story_mention', payload: { url: 'https://example.com/post' } }],
        },
      },
      { message: { mid: 'story', text: 'GUIDE', reply_to: { story: { id: '663' } } } },
      {
        message: {
          mid: 'ad',
          text: 'I want this',
          referral: { ad_id: '7782', source: 'ADS', type: 'OPEN_THREAD' },
        },
      },
      {
        postback: {
          mid: 'starter',
          title: 'See offer',
          referral: { ref: 'coupon', source: 'SHORTLINKS', type: 'OPEN_THREAD' },
        },
      },
      { referral: { ref: 'coupon', source: 'SHORTLINKS', type: 'OPEN_THREAD' }, timestamp: Date.now() },
      { message: { mid: 'dm1', text: 'GUIDE' } },
      { message: { mid: 'dm2', text: 'GUIDE' } },
      { message: { mid: 'old', text: 'GUIDE' }, timestamp: Date.now() - 50000 },
      { message: { mid: 'self', text: 'GUIDE', is_self: true } },
      { message: { mid: 'wrong', text: 'GUIDE', reply_to: { story: { id: '661' } } } },
    ]
    await Promise.all([messages(batch), messages(batch)])
    await drain()
    assert.deepEqual(
      sends
        .slice(1)
        .map((x) => x.message.text)
        .sort(),
      ['DM', 'DM', 'Mention', 'Offer', 'Offer', 'Offer', 'Story']
    )
    assert(sends.slice(1).every((s) => s.recipient.id === '551'))
    await messages([{ message: { mid: 'stop', text: 'STOP', referral: { source: 'ADS', ad_id: '7782' } } }])
    await drain()
    await messages([{ message: { mid: 'suppressed', text: 'GUIDE' } }])
    await drain()
    assert.equal(sends.length, 8)
    assert.equal((await sql('select suppressed from contacts'))[0].suppressed, true)
  }))

test('Only an entitled, currently started Live broadcast may receive a reply, paused rules cannot send', async (t) =>
  fixture(async (wid, uid) => {
    const { rule, sql, run, comment, drain, sends, state } = await workspace(t, wid, uid)
    await rule('comment', 'Normal')
    const live = await rule('live_comment', 'Broadcast')
    await sql("update instagram_rules set enabled_at=clock_timestamp()-interval '1 second'")
    await comment('1', 'GUIDE', true)
    await drain()
    assert.deepEqual(sends, [{ recipient: { comment_id: '1' }, message: { text: 'Broadcast' } }])
    state.live = 'STOPPED'
    await comment('2', 'GUIDE', true)
    await drain()
    assert.match((await run('instagram/summary')).activity[0].detail, /no longer live/)
    state.live = 'STARTED'
    await comment('3', 'GUIDE', true)
    assert(await tick(wid))
    await run('instagram/pause', { ruleId: live.id, revision: live.revision })
    await assert.rejects(
      run('instagram/delete', { ruleId: live.id, revision: live.revision }),
      /administrator/
    )
    await drain()
    process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED = 'false'
    await assert.rejects(rule('live_comment', 'Denied'), /Register Live/)
    await comment('4', 'GUIDE', true)
    await drain()
    assert.equal(sends.length, 1)
  }))

test('Account rules own matches, opt-in Studio handles other comments and its waiting reply has priority', async (t) =>
  fixture(async (wid, uid) => {
    const { sql, run, rule, messages, comment, drain, sends } = await workspace(t, wid, uid)
    await run('instagram/studio-comments', { enabled: true })
    await rule('comment', 'Guide')
    await rule('dm_keyword', 'New conversation')
    const { name, graph } = compileGuidedAutomation({
      goal: 'instagram_comment_dm',
      name: 'Creator guide',
      keywords: 'guide, quote',
      openingMessage: 'What do you need?',
      askFollowUp: true,
      followUpMessage: 'Received',
      tag: 'qualified',
    })
    const flow = await run('flows/save', { name, draft: graph })
    await run('flows/publish', { id: flow.id, revision: flow.revision })
    await comment('1')
    await drain()
    assert.equal(sends[0].message.text, 'Guide')
    assert.equal((await sql('select * from flow_runs')).length, 0)
    await comment('2', 'QUOTE')
    await drain()
    assert.equal((await sql('select status from flow_runs'))[0].status, 'waiting')
    await messages([{ message: { mid: 'answer', text: 'GUIDE' } }])
    await drain()
    assert.deepEqual(
      sends.map((x) => x.message.text),
      ['Guide', 'What do you need?', 'Received']
    )
    assert((await sql('select tags from contacts'))[0].tags.includes('qualified'))
    await run('instagram/studio-comments', { enabled: false })
    await comment('3', 'QUOTE')
    await drain()
    assert.equal(sends.length, 3)
  }))

test('Account subscriptions, starters, rich sends and verified token rotation are scoped to the selected account', async (t) =>
  fixture(async (wid, uid) => {
    const { account, sql, run, calls, state, sends } = await workspace(t, wid, uid)
    await run('channels/subscribe')
    assert.equal(
      calls[0].body.subscribed_fields,
      'comments,messages,messaging_postbacks,messaging_referral,messaging_seen,live_comments'
    )
    await run('channels/starters', { questions: ['Pricing?'] })
    assert.equal(calls[1].body.platform, 'instagram')
    assert.equal(calls[1].path, '/' + account + '/messenger_profile')
    await run('channels/starters', { questions: [] })
    assert.equal(calls[2].method, 'DELETE')
    const [row] = await sql('select * from connections')
    const send = (meta: any, body = 'Choose', media?: object) =>
      sendInstagram(row, { address: '333' }, { meta, body, media })
    await send({ buttons: ['Book'] })
    await send({ quickReplies: ['Yes'] })
    await send({ carousel: [{ title: 'Service', subtitle: 'Details' }] }, '')
    await send({}, '', { type: 'image', url: 'https://example.com/image.jpg' })
    assert.equal(sends[0].message.attachment.payload.template_type, 'button')
    assert.equal(sends[1].message.quick_replies[0].payload, 'Yes')
    assert.equal(sends[2].message.attachment.payload.template_type, 'generic')
    assert.equal(sends[3].message.attachment.type, 'image')
    await assert.rejects(send({ commentId: '5', buttons: ['No'] }), /Private replies/)
    await assert.rejects(send({}, '🕐'.repeat(251)), /1,000 bytes/)
    assert.equal(sends.length, 4)
    const result = await run('channels/refresh')
    const issuance = calls.find((c) => c.path === '/' + business + '/system_user_access_tokens')
    assert.equal(issuance.body.appsecret_proof, createHmac('sha256', appSecret).update(token).digest('hex'))
    assert.equal(issuance.body.asset, account)
    assert.equal(issuance.body.set_token_expires_in_60_days, true)
    assert.equal(result.ok, true)
    const [refreshed] = await sql('select * from connections')
    assert.equal(JSON.parse(unseal(refreshed.secret)).token, state.token)
    assert(!JSON.stringify([result, refreshed, await run('channels/list')]).includes(state.token))
    await assert.rejects(run('channels/refresh'), /just refreshed/)
    state.scopes = ['instagram_basic']
    assert.equal((await run('channels/check')).ok, false)
    const [revoked] = await sql('select * from connections')
    assert.equal(revoked.status, 'revoked')
    assert.equal(revoked.secret, '')
  }))

test('Ambiguous issuance or a changed portfolio preserves the sealed token and prevents repeated renewal', async (t) =>
  fixture(async (wid, uid) => {
    const { state, run, sql, calls } = await workspace(t, wid, uid)
    state.business = '999999'
    const result = await run('channels/refresh')
    assert.equal(result.ok, false)
    await assert.rejects(run('channels/refresh'), /Review the last token/)
    assert.equal(calls.filter((c) => c.path.endsWith('system_user_access_tokens')).length, 1)
    const [row] = await sql('select * from connections')
    assert.equal(JSON.parse(unseal(row.secret)).token, token)
    assert(!JSON.stringify(result).includes(state.token))
  }))

test('Ambiguous writes need positive Meta evidence, and verification triggers no resend or public post', async (t) =>
  fixture(async (wid, uid) => {
    const { account, rule, sql, comment, drain, state, run, sends, calls } = await workspace(t, wid, uid)
    await rule('comment', 'Guide', { publicReply: 'Check your inbox' })
    state.sendStatus = 502
    await comment('606')
    await drain()
    const [a] = await sql("select * from instagram_activity where status='uncertain'")
    const providerId = 'syntheticMid123'
    const verify = () => run('instagram/reconcile', { activityId: a.id, providerId })
    const evidence = {
      id: providerId,
      from: { id: account },
      to: { data: [{ id: '551' }] },
      created_time: a.created_at.toISOString(),
      message: 'Guide',
    }
    for (const mismatch of [
      { from: { id: '0000' } },
      { to: { data: [{ id: '222' }] } },
      { created_time: new Date(Date.now() - 180000).toISOString() },
      { message: 'Different text' },
    ]) {
      state.evidence = { ...evidence, ...mismatch }
      await assert.rejects(verify(), /did not match/)
    }
    state.evidence = evidence
    const checks = await Promise.allSettled([verify(), verify()])
    assert.equal(checks.filter((c) => c.status === 'fulfilled').length, 1)
    const [message] = await sql("select * from messages where direction='out'")
    assert.equal(message.status, 'sent')
    assert.equal(message.provider_id, providerId)
    await drain()
    assert.equal(sends.length, 1)
    assert.equal(calls.filter((c) => c.method === 'POST').length, 1)
  }))

test('Repeated rate limits exhaust the per-attempt retry budget and retain provider backoff', async (t) =>
  fixture(async (wid, uid) => {
    const { rule, sql, comment, drain, state, sends } = await workspace(t, wid, uid)
    await rule('comment', 'Guide')
    state.sendStatus = 429
    await comment('888')
    for (let i = 0; i < 7; i++) {
      await sql("update jobs set due_at=now() where kind='send' and status='pending'")
      await drain()
    }
    const [message] = await sql("select * from messages where direction='out'")
    assert.equal(sends.length, 5)
    assert.equal(message.status, 'failed')
    assert.match(message.meta.reason, /Retry limit reached/)
    assert.equal((await sql("select 1 from jobs where status='pending' and kind='send'")).length, 0)
  }))

test('Reconnect discards older inbound events and contact deletion removes linked Instagram activity', async (t) =>
  fixture(async (wid, uid) => {
    const { sql, rule, comment, drain, sends, run } = await workspace(t, wid, uid)
    await rule('comment', 'Guide')
    await comment('701')
    await sql(`update connections set config=config||'{"generation":"second"}'::jsonb`)
    await drain()
    assert.equal(sends.length, 0)
    await comment('702')
    await drain()
    assert.equal(sends.length, 1)
    assert.equal((await sql('select * from instagram_activity')).length, 1)
    const [person] = await sql('select id,name from contacts')
    await run('contacts/delete', { id: person.id, confirm: person.name })
    assert.equal((await sql('select * from instagram_activity')).length, 0)
  }))
