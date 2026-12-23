import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import {
  buildRequest,
  deliveryId,
  callProvider,
  preserveToken,
  type Endpoint,
} from '../src/server/channels.adapters'
import { normalize, verifySignature } from '../src/server/channels.events'
import {
  tikTokLogin,
  tikTokGrant,
  tikTokName,
  tikTokVideos,
  revokeTikTok,
} from '../src/server/channels.tiktok'
import { allowed } from '../src/shared/policy'
import { simulate } from '../src/shared/graph'
import { templates } from '../src/shared/templates'
const secret = randomBytes(24).toString('hex'),
  k = { token: secret, appSecret: secret, senderName: 'Ownvero' },
  url = 'https://example.org/callback'
const bot = 'U' + 'a'.repeat(32),
  sender = 'U' + 'b'.repeat(32)
const at = Date.now() - 5000
const raw = Buffer.from('{"test": "yes"}')
test('Facebook Page feed handles new comments once and never opens the DM window', () => {
  const value = {
    item: 'comment',
    verb: 'add',
    created_time: Math.floor(at / 1000),
    comment_id: '700_801',
    post_id: '9_700',
    from: { id: '41', name: 'Ana' },
    message: 'QUOTE',
  }
  const parse = (changes: any = {}, id = '9') =>
    normalize('messenger', '9', k, {
      object: 'page',
      entry: [{ id, changes: [{ field: 'feed', value: { ...value, ...changes } }] }],
    })
  for (const bad of [
    { verb: 'edit' },
    { created_time: null },
    { from: { id: '9' } },
    { from: { id: '41', type: 'page' } },
    { comment_id: 'x@y' },
    { item: 'post' },
    { message: '' },
  ])
    assert.deepEqual(parse(bad), [])
  assert.deepEqual(parse({}, '4'), [])
  const event = parse()[0]
  assert(event.kind === 'in' && event.type === 'comment')
  assert.equal(event.meta.source, '9_700')
  assert.equal(event.eventId, 'comment/700_801')
  const policy = { channel: 'messenger', consent: 'unknown', suppressed: false }
  assert.ok(allowed(policy))
  assert.equal(allowed({ ...policy, meta: event.meta }), null)
  assert.ok(allowed({ ...policy, meta: { ...event.meta, commentAt: new Date(Date.now() - 7 * 86400000) } }))
  const req = buildRequest('messenger', '9', k, '41', { body: 'Hello', meta: event.meta }, url)
  assert.deepEqual(JSON.parse(req.body!), {
    recipient: { comment_id: '700_801' },
    message: { text: 'Hello' },
  })
  assert.throws(() =>
    buildRequest(
      'messenger',
      '9',
      k,
      '41',
      { body: 'Hello', meta: { ...event.meta, buttons: ['Info'] } },
      url
    )
  )
  const g = templates.find((t) => t.id === 'facebook-page')!.graph
  const run = simulate(g, { text: 'QUOTE', replies: ['A new store'], contact: { name: 'Ana' } })
  assert.equal(run.vars.fields.project, 'A new store')
})
test('TikTok Login Kit checks scopes, rotates the refresh grant and verifies the selected identity', async () => {
  const client = 'app_123',
    state = randomBytes(32).toString('base64url'),
    account = 'openid_01'
  const login = new URL(tikTokLogin(client, url, state))
  assert.equal(login.origin, 'https://www.tiktok.com')
  assert.equal(login.searchParams.get('state'), state)
  assert.equal(login.searchParams.get('scope'), 'user.info.basic,video.list')
  const response = {
    open_id: account,
    scope: 'user.info.basic,video.list',
    expires_in: 7200,
    refresh_token: secret,
    access_token: secret,
  }
  const request = async (req: Endpoint) => {
    const form = new URLSearchParams(req.body)
    assert.equal(form.get('client_key'), client)
    assert.equal(form.get('client_secret'), secret)
    assert.ok(!req.url.includes(secret))
    return { ...response, refresh_token: form.get('grant_type') === 'refresh_token' ? secret + 'a' : secret }
  }
  const grant = await tikTokGrant(client, secret, { code: 'one time', redirect: url }, request)
  assert.equal(grant.account, account)
  const next = await tikTokGrant(client, secret, { account, refresh: grant.refreshToken }, request)
  assert.equal(next.refreshToken, secret + 'a')
  await assert.rejects(tikTokGrant(client, secret, { account: 'different', refresh: secret }, request))
  await assert.rejects(
    tikTokGrant(client, secret, { account, refresh: secret }, async () => ({
      ...response,
      scope: 'user.info.basic',
    }))
  )
  assert.equal(
    await tikTokName(account, k, async () => ({ data: { user: { open_id: account, display_name: 'Ana' } } })),
    'Ana'
  )
  await assert.rejects(tikTokName(account, k, async () => ({ data: { user: { open_id: 'other' } } })))
  await revokeTikTok({ ...k, clientKey: client }, async (req) => {
    assert.match(req.url, /\/oauth\/revoke\/$/)
    return {}
  })
  assert.deepEqual(
    normalize(
      'tiktok',
      account,
      { ...k, clientKey: client },
      { client_key: client, user_openid: 'other', event: 'authorization.removed' }
    ),
    []
  )
  assert.ok(
    normalize(
      'tiktok',
      account,
      { ...k, clientKey: client },
      { client_key: client, user_openid: account, event: 'authorization.removed' }
    ).length
  )
})
test('TikTok videos preserve identifiers, validate domains and handle provider success codes', async () => {
  const id = '7234567890987654321',
    cursor = Date.now() - 1000
  const response = (host = 'www.tiktok.com') => ({
    data: {
      videos: [
        {
          id,
          title: 'Spring',
          create_time: 1710000000,
          share_url: 'https://' + host + '/@ana/video/' + id,
          view_count: 18,
        },
      ],
      cursor,
      has_more: true,
    },
    error: { code: 'ok' },
  })
  const page = await tikTokVideos(k, undefined, async (req) => {
    assert.equal(JSON.parse(req.body!).max_count, 20)
    return callProvider(req, false, async () => ({
      status: 200,
      headers: {},
      body: JSON.stringify(response()),
      bytes: Buffer.alloc(0),
    }))
  })
  assert.equal(page.videos[0].id, id)
  assert.equal(page.videos[0].like_count, null)
  assert.equal(page.next, cursor)
  await assert.rejects(tikTokVideos(k, cursor, async () => response('tiktok.com.evil.test')))
})
test('LINE verifies raw bytes, scopes private users, supports quick replies and rejects groups', () => {
  const headers = { 'x-line-signature': createHmac('sha256', secret).update(raw).digest('base64') }
  assert.ok(verifySignature('line', k, raw, headers, url, {}))
  assert.ok(!verifySignature('line', k, Buffer.from('{}'), headers, url, {}))
  const e = {
    type: 'message',
    timestamp: at,
    webhookEventId: 'A01',
    mode: 'active',
    source: { type: 'user', userId: sender },
    message: { id: '7', type: 'text', text: 'Order' },
  }
  const events = [
    e,
    { ...e, source: { ...e.source, type: 'group' } },
    { ...e, mode: 'standby' },
    { ...e, type: 'unfollow', webhookEventId: 'A02' },
  ]
  assert.equal(normalize('line', bot, k, { destination: sender, events }).length, 0)
  assert.deepEqual(
    normalize('line', bot, k, { destination: bot, events }).map((e) => e.kind),
    ['in', 'unfollow']
  )
  const id = randomUUID(),
    req = buildRequest('line', bot, k, sender, { id, body: 'Ready?', meta: { quickReplies: ['Yes'] } }, url)
  assert.equal(req.headers!['X-Line-Retry-Key'], id)
  assert.equal(JSON.parse(req.body!).messages[0].quickReply.items[0].action.text, 'Yes')
  assert.equal(deliveryId('line', { sentMessages: [{ id: '99' }] }), '99')
  assert.throws(() => buildRequest('line', bot, k, 'group', { id, body: 'No' }, url))
})
test('Viber retains 64-bit tokens, signs callbacks and reconciles receipts', async () => {
  const headers = { 'x-viber-content-signature': createHmac('sha256', secret).update(raw).digest('hex') }
  assert.ok(verifySignature('viber', k, raw, headers, url, {}))
  assert.ok(!verifySignature('viber', k, Buffer.from('no'), headers, url, {}))
  const token = '4912661846655238145',
    event = JSON.parse('{"event":"seen","message_token":' + token + '}', preserveToken)
  const parsed = normalize('viber', 'pa:123', k, { ...event, timestamp: at })
  assert.equal(parsed[0].kind, 'receipt')
  assert.equal(parsed[0].eventId, token + '/read')
  const req = buildRequest('viber', 'pa:123', k, 'recipient=', { body: 'Thanks' }, url)
  assert.equal(JSON.parse(req.body!).sender.name, 'Ownvero')
  const res = await callProvider(req, true, async () => ({
    body: '{"status":0,"message_token":' + token + '}',
    headers: {},
    bytes: Buffer.alloc(0),
    status: 200,
  }))
  assert.equal(deliveryId('viber', res), token)
  for (const channel of ['line', 'viber']) {
    const p = { channel, consent: 'granted', suppressed: false }
    assert.ok(allowed(p))
    assert.equal(allowed({ ...p, lastInbound: new Date() }), null)
    assert.ok(allowed({ ...p, campaign: true, lastInbound: new Date() }))
  }
})

import { publicProfile, readPublicFeed } from '../src/server/channels.public'
import { ownveroSignTemplates } from '../src/server/integrations'
test('YouTube keeps channel ownership separate from public read access and strips foreign threads', async () => {
  const id = 'UC' + 'z'.repeat(22)
  const request = async (req: Endpoint) => {
    assert.equal(req.headers?.['X-Goog-Api-Key'], secret)
    assert.ok(!req.url.includes(secret))
    const video = (channelId: string) => ({
      snippet: {
        topLevelComment: {
          id: 'c_17',
          snippet: { videoId: '123456789ab', channelId, textDisplay: 'What time?', likeCount: 3 },
        },
      },
    })
    return req.url.includes('commentThreads')
      ? { nextPageToken: 'p_2', items: [video(id), video('other')] }
      : { items: [{ id }] }
  }
  assert.equal(await publicProfile('youtube', id, k, request), id)
  const page = await readPublicFeed('youtube', id, k, undefined, request)
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0].link, 'https://www.youtube.com/watch?v=123456789ab&lc=c_17')
  assert.equal(page.next, 'p_2')
  assert.throws(() => buildRequest('youtube', id, k, 'any', { body: 'text' }, url))
})
test('Bluesky pins the verified DID, rejects reassigned handles and filters third-party posts', async () => {
  const actor = 'bsky.app',
    did = 'did:plc:' + 'z'.repeat(24)
  const credentials = { did }
  assert.equal(
    await publicProfile('bluesky', actor, credentials, async () => ({ handle: actor, did })),
    actor
  )
  await assert.rejects(
    publicProfile('bluesky', actor, credentials, async () => ({
      handle: actor,
      did: 'did:plc:' + 'b'.repeat(24),
    }))
  )
  const post = {
    uri: 'at://' + did + '/app.bsky.feed.post/a41',
    record: { text: 'Launch' },
    author: { handle: actor, did },
    likeCount: 0,
  }
  const page = await readPublicFeed('bluesky', actor, credentials, undefined, async () => ({
    feed: [
      { post },
      { post, reason: { type: 'repost' } },
      { post: { ...post, author: { did: 'different' } } },
      { post: { ...post, labels: [{}] } },
    ],
  }))
  assert.deepEqual(
    page.items.map((v) => v.link),
    ['https://bsky.app/profile/' + did + '/post/a41']
  )
  assert.throws(() => buildRequest('bluesky', actor, k, 'any', { body: 'text' }, url))
})
test('Ownvero Sign response accepts only template names and role labels', () => {
  const valid = { name: 'Client terms', roles: ['Vendor', 'Buyer'] }
  assert.deepEqual(ownveroSignTemplates({ object: 'list', data: [{ ...valid, privateFields: true }] }), [valid])
  assert.throws(() => ownveroSignTemplates({ object: 'list', data: [{ name: 'Terms', roles: ['Buyer', true] }] }))
})
