import { createHmac } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { fixture } from './support'
import { instagramFixture, appSecret, business, token, random, scopes } from './instagram-fixture'
import { id, tenant, unseal } from '../src/server/core'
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
    assigned: true,
    grantsAvailable: true,
    renewalBusiness: business,
    evidence: {},
    recipientOverride: '' as string,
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
      return json({
        message_id: 'sent' + sends.length,
        recipient_id: state.recipientOverride || body.recipient.id || '551',
      })
    }
    if (path === '/' + account + '/live_media') return json({ data: [{ id: '44', live_status: state.live }] })
    if (path === '/' + account + '/subscribed_apps' || path === '/' + account + '/messenger_profile')
      return json({ success: true })
    if (path === '/' + business + '/system_user_access_tokens') {
      if (state.unreachable) throw new Error('timeout')
      return json({ access_token: state.token, expires_in: 3600 })
    }
    if (path === '/syntheticMid123') return json(state.evidence)
    if (path === '/me/assigned_instagram_accounts')
      return json({ data: state.assigned ? [{ id: account, username: 'fixture' }] : [] })
    if (path === '/me')
      return json({
        client_business_id:
          opts.headers.Authorization === 'Bearer ' + state.token ? state.renewalBusiness : state.business,
      })
    if (path === '/' + account) return json({ id: account, username: 'fixture' })
    if (path === '/me/permissions' && state.grantsAvailable)
      return json({ data: state.scopes.map((permission) => ({ permission, status: 'granted' })) })
    throw Error('Unexpected Graph request')
  })
  const sql = (query: string, values: any[] = []) => tenant(wid, (c) => c.q(query, values))
  const run = (path: string, input: any = {}) =>
    tenant(wid, (c) => {
      c.uid = uid
      return actions[path].run(c, /^(channels|instagram)\//.test(path) ? { connectionId, ...input } : input)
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
  const comment = (id: string, text = 'GUIDE', live = false, organic = false) =>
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
              ...(organic ? {} : { ad_id: '873', original_media_id: '987' }),
            },
          },
        },
      ],
    })
  const drain = async () => {
    // A multi-event envelope can defer several sends into the same channel slot.
    for (let i = 0; i < 160; i++) {
      if (await tick(wid)) continue
      // Let the real channel throttle elapse. Leave delayed replies, long
      // provider backoff and workflow timeouts untouched for their own tests.
      const [send] = await sql(
        `select ceil(extract(epoch from due_at-clock_timestamp())*1000)::int as ms
         from jobs where status='pending' and kind='send' and due_at<=now()+interval '250 milliseconds'
         order by due_at limit 1`
      )
      if (!send) return
      await wait(Math.max(1, send.ms))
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
    state.renewalBusiness = '999999'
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
    await drain()
    assert.equal(sends.length, 1)
    // A prematurely scheduled worker must still respect the provider's hold.
    await sql("update jobs set due_at=now() where kind='send' and status='pending'")
    await drain()
    assert.equal(sends.length, 1)
    for (let i = 1; i < 5; i++) {
      assert.equal((await sql("select 1 from rate_slots where next_at>now()+interval '1 minute'")).length, 1)
      // Advance both clocks for this fixture only, avoiding a multi-minute sleep.
      await sql("update rate_slots set next_at=now()-interval '1 second'")
      await sql("update jobs set due_at=now() where kind='send' and status='pending'")
      await drain()
    }
    assert.equal((await sql("select 1 from rate_slots where next_at>now()+interval '1 minute'")).length, 1)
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

test('Creator journey from a signed reel comment through private reply and qualification to a verified local booking', async (t) =>
  fixture(async (wid, uid) => {
    const { connectionId, sql, run, messages, comment, drain, sends } = await workspace(t, wid, uid)
    const report = () => run('dashboard/funnel', { channel: 'instagram', outcome: 'calendar' })
    const service = await run('sales/create', {
      name: 'Creator consultation',
      kind: 'service',
      currency: 'GBP',
      price: 0,
      minutes: 30,
    })
    const start = new Date(Date.now() + 86400000).toISOString()
    const [slot] = await run('sales/availability', { itemId: service.id, resource: 'Creator studio', start })
    const question = 'Reply BOOK to request a free consultation at ' + start
    await run('instagram/studio-comments', { enabled: true })
    const { name, graph } = compileGuidedAutomation({
      goal: 'instagram_comment_dm',
      name: 'Book a creator consultation',
      mediaId: '111',
      keywords: 'CONSULT',
      openingMessage: question,
      askFollowUp: true,
      followUpField: 'appointment_request',
      followUpMessage: 'We will review your request and confirm availability.',
      scoreDelta: 60,
      tag: 'consultation-requested',
    })
    // Only a specific affirmative answer meets the qualification threshold.
    graph.nodes.push({
      id: 'affirmative',
      type: 'condition',
      data: { field: 'appointment_request', op: 'eq', value: 'BOOK' },
      position: { x: -330, y: 600 },
    })
    graph.edges.find((e) => e.source === 'save_field')!.target = 'affirmative'
    graph.edges.push(
      { id: 'requested', source: 'affirmative', sourceHandle: 'yes', target: 'add_tag' },
      { id: 'declined', source: 'affirmative', sourceHandle: 'no', target: 'no_reply' }
    )
    const flow = await run('flows/save', { name, draft: graph })
    await run('flows/publish', { id: flow.id, revision: flow.revision })
    const startConsultation = () => comment('654', 'CONSULT', false, true)
    await Promise.all([startConsultation(), startConsultation()])
    await drain()
    assert.deepEqual([...sends], [{ recipient: { comment_id: '654' }, message: { text: question } }])
    const [identity] = await sql('select contact_id,last_inbound from identities where connection_id=$1', [
      connectionId,
    ])
    assert.equal(identity.last_inbound, null)
    const contactId = identity.contact_id
    const profile = () => run('contacts/portable', { id: contactId })
    const pending = await report()
    assert.deepEqual([pending.entered, pending.answered, pending.qualified, pending.verified], [1, 1, 0, 0])
    const confirmInterest = () => messages([{ message: { mid: 'ig-affirmative', text: 'BOOK' } }])
    await Promise.all([confirmInterest(), confirmInterest()])
    await drain()
    assert.equal(sends.length, 2)
    assert.deepEqual(sends[1].recipient, { id: '551' })
    const qualified = await profile()
    assert.equal(qualified.person.fields.appointment_request, 'BOOK')
    assert.equal(qualified.person.score, 60)
    assert(qualified.person.tags.includes('consultation-requested'))
    assert.equal(qualified.conversions.length, 0)
    assert.equal(qualified.appointments.length, 0)
    assert.equal((await report()).qualified, 1)

    // An operator reviews the captured answer and books the original slot via Sales.
    const pipeline = await run('sales/pipeline', {
      name: 'Consultations',
      stages: ['Requested', 'Scheduled'],
      criteria: ['Requested consultation', 'Selected time'],
    })
    const opportunity = await run('sales/opportunity', {
      name: service.name,
      contactId,
      pipelineId: pipeline.id,
      requestId: id(),
      confirmed: [0, 1],
      stage: 0,
      estimate: 0,
      currency: 'GBP',
      request: '',
    })
    assert.equal((await run('sales/opportunities', { pipelineId: pipeline.id })).rows[0].score, 100)
    const request = { requestId: id(), contactId, slotId: slot.id }
    const [booking, retry] = await Promise.all([run('sales/book', request), run('sales/book', request)])
    assert.equal(retry.id, booking.id)
    await startConsultation()
    await confirmInterest()
    await drain()
    const result = await profile()
    assert.equal(result.messages.length, 4)
    assert.equal(sends.length, 2)
    assert.equal(result.opportunities[0].id, opportunity.id)
    assert.equal(result.appointments.length, 1)
    assert.equal(result.appointments[0].id, booking.id)
    assert.equal(result.appointments[0].starts_at.toISOString(), start)
    assert.equal(result.conversions.length, 1)
    const conversion = result.conversions[0]
    assert.equal(conversion.id, booking.id)
    assert.equal(conversion.source, 'instagram')
    assert.equal(conversion.evidence, 'calendar')
    assert.equal(conversion.name, 'Appointment booked')
    assert.equal(conversion.value, '0.00')
    const booked = await report()
    assert.deepEqual(
      [booked.entered, booked.answered, booked.qualified, booked.converted, booked.verified],
      [1, 1, 1, 1, 1]
    )
    assert.equal(booked.sources[0].connection_id, connectionId)
    assert.equal(booked.sources[0].content, 'Post 111')
    assert.equal(booked.sources[0].converted, 1)
    assert.deepEqual(booked.revenue, [])
    assert.equal((await sql("select id from events where topic='conversion.created'")).length, 1)

    await run('sales/change', { id: booking.id, revision: booking.revision, action: 'cancel' })
    assert.equal((await report()).verified, 0)
    const cancelled = await profile()
    assert.equal(cancelled.appointments[0].cancelled, true)
    assert.equal(cancelled.conversions.length, 0)
    assert.equal(sends.length, 2)
  }))

test('A previously granted business scope cannot issue a new token when permissions become unreadable', async (t) =>
  fixture(async (wid, uid) => {
    const { state, run, calls, sql } = await workspace(t, wid, uid)
    state.grantsAvailable = false
    assert.equal((await run('channels/refresh')).ok, false)
    assert.equal((await run('instagram/summary')).grantedScopes, null)
    state.grantsAvailable = true
    assert.equal((await run('channels/check')).ok, true)
    assert.deepEqual((await run('instagram/summary')).grantedScopes, scopes)
    state.grantsAvailable = false
    assert.equal((await run('channels/check')).ok, true)
    assert.equal((await run('instagram/summary')).grantedScopes, null)
    await assert.rejects(run('channels/refresh'), /business_management/)
    assert(!calls.some((c) => c.path.endsWith('/system_user_access_tokens')))
    assert.equal(JSON.parse(unseal((await sql('select secret from connections'))[0].secret)).token, token)
  }))

test('Removed account assignment revokes the saved grant and blocks a queued comment before any write', async (t) =>
  fixture(async (wid, uid) => {
    const { state, run, calls, sql, comment, rule, drain, sends } = await workspace(t, wid, uid)
    await rule('comment', 'Guide')
    await comment('419')
    assert(await tick(wid))
    state.assigned = false
    assert.equal((await run('channels/refresh')).ok, false)
    await drain()
    assert.equal(sends.length, 0)
    assert(!calls.some((c) => c.method === 'POST'))
    const [row] = await sql('select * from connections')
    assert.equal(row.secret, '')
    assert.equal(row.status, 'revoked')
    assert(!row.config.grantedScopes)
    assert.equal((await run('instagram/summary')).rules[0].enabled_at, null)
  }))

test('A paused or restricted pilot cannot leak queued replies when the audience expands', async (t) =>
  fixture(async (wid, uid) => {
    const { rule, comment, drain, sends } = await workspace(t, wid, uid)
    await rule('comment', 'Pilot')
    process.env.INSTAGRAM_TEST_USERNAME = 'other'
    await comment('700')
    process.env.INSTAGRAM_TEST_USERNAME = 'guest'
    await drain()
    assert.equal(sends.length, 0)
    await comment('701')
    assert(await tick(wid))
    await comment('702')
    process.env.INSTAGRAM_TEST_USERNAME = ''
    process.env.INSTAGRAM_LIVE_SENDS = 'false'
    await comment('703')
    process.env.INSTAGRAM_LIVE_SENDS = 'true'
    await drain()
    assert.equal(sends.length, 0)
    await comment('704')
    await drain()
    assert.deepEqual(
      sends.map((s) => s.recipient.comment_id),
      ['704']
    )
  }))

test('Live subscription removal blocks a pending reply even when the operator entitlement remains set', async (t) =>
  fixture(async (wid, uid) => {
    const { rule, comment, sql, drain, sends } = await workspace(t, wid, uid)
    await rule('live_comment', 'Live')
    await comment('744', 'GUIDE', true)
    assert(await tick(wid))
    await sql(`update connections set config=config||'{"subscribedFields":["comments","messages"]}'::jsonb`)
    await drain()
    assert.equal(sends.length, 0)
    assert.equal((await sql("select status from messages where direction='out'"))[0].status, 'blocked')
  }))

test('An unexpected provider recipient cannot confirm a private send or post a public acknowledgement', async (t) =>
  fixture(async (wid, uid) => {
    const { rule, comment, state, sql, drain, sends, calls } = await workspace(t, wid, uid)
    state.recipientOverride = '993'
    await rule('comment', 'Guide', { publicReply: 'Check requests' })
    await comment('562')
    await drain()
    await comment('562')
    await drain()
    assert.equal(sends.length, 1)
    assert.equal(calls.length, 1)
    assert.equal((await sql("select status from messages where direction='out'"))[0].status, 'uncertain')
  }))

test('A local configuration mismatch cannot erase a recoverable grant or consume a private reply reservation', async (t) =>
  fixture(async (wid, uid) => {
    const { rule, comment, sql, drain, run, calls } = await workspace(t, wid, uid)
    const [original] = await sql('select secret from connections')
    await rule('comment', 'Guide')
    await comment('607')
    assert(await tick(wid))
    const prior = process.env.INSTAGRAM_META_CONFIG_ID
    try {
      process.env.INSTAGRAM_META_CONFIG_ID = '999'
      assert.equal((await run('channels/check')).ok, false)
      await drain()
      assert.equal(calls.length, 0)
      assert.equal((await sql('select * from private_replies')).length, 0)
      assert.equal((await sql('select secret from connections'))[0].secret, original.secret)
    } finally {
      process.env.INSTAGRAM_META_CONFIG_ID = prior
    }
    assert.equal((await run('channels/check')).ok, true)
  }))
