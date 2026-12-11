import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { Webhook } from 'svix'
import { buildRequest, deliveryId, templateRow } from '../src/server/channels.adapters'
import { normalize, verifySignature } from '../src/server/channels.events'
import { directInput } from '../src/server/channels.connect'
import { type Provider } from '../src/shared/channels'

const secret = randomBytes(24).toString('hex')
const keys = {
  token: secret,
  appSecret: secret,
  webhookSecret: secret,
  sid: 'AC' + '1'.repeat(32),
  waba: '123',
}
const callback = 'https://ownvero.example/api/v1/channels/hooks/workspace/account'
const body = Buffer.from('{"entry": [1]}')
const signature = (value: Buffer | string, algorithm = 'sha256') =>
  createHmac(algorithm, secret).update(value)
const now = Math.floor(Date.now() / 1000)
const request = (provider: Provider, meta: any = {}, text = 'Hello', media?: any) => {
  const address =
    provider === 'email' ? 'inbox@example.org' : provider === 'sms' ? '+15551113333' : '123456789'
  const account = provider === 'email' ? 'news@example.org' : provider === 'sms' ? '+15551110000' : '333'
  return buildRequest(provider, account, keys, address, { id: 'abc', body: text, media, meta }, callback)
}
const json = (...args: Parameters<typeof request>) => JSON.parse(request(...args).body!)
const picture = { url: 'https://ownvero.example/image.png', type: 'image' }
test('Meta signature authenticates exact raw bytes for all three products', () => {
  const headers = { 'x-hub-signature-256': 'sha256=' + signature(body).digest('hex') }
  for (const provider of ['instagram', 'messenger', 'whatsapp'] as const) {
    assert(verifySignature(provider, keys, body, headers, callback, {}))
    assert(!verifySignature(provider, keys, Buffer.from('{"entry":[1]}'), headers, callback, {}))
    assert(!verifySignature(provider, keys, body, {}, callback, {}))
  }
})
test('Twilio signs only the configured URL and all sorted form fields', () => {
  const params = { To: '+11111111111', From: '+12222222222', Body: 'Hello & welcome' }
  const data = callback + 'Body' + params.Body + 'From' + params.From + 'To' + params.To
  const headers = { 'x-twilio-signature': signature(data, 'sha1').digest('base64') }
  assert(verifySignature('sms', keys, body, headers, callback, params))
  assert(!verifySignature('sms', keys, body, headers, callback + '/', params))
  assert(!verifySignature('sms', keys, body, headers, callback, { ...params, Body: 'tampered' }))
  assert(!verifySignature('sms', keys, body, headers, callback, { ...params, Body: [params.Body] }))
})
test('Resend verifies Svix signatures and timestamp, Telegram checks its secret header', () => {
  const k = { webhookSecret: 'whsec_' + randomBytes(32).toString('base64') }
  const headers = {
    'svix-id': 'msg_fixture',
    'svix-timestamp': String(now),
    'svix-signature': new Webhook(k.webhookSecret).sign('msg_fixture', new Date(now * 1000), body),
  }
  assert(verifySignature('email', k, body, headers, callback, {}))
  assert(!verifySignature('email', k, Buffer.from('{}'), headers, callback, {}))
  assert(!verifySignature('email', k, body, { ...headers, 'svix-timestamp': '100' }, callback, {}))
  assert(verifySignature('telegram', keys, body, { 'x-telegram-bot-api-secret-token': secret }, callback, {}))
  assert(!verifySignature('telegram', keys, body, {}, callback, {}))
})
test('TikTok signs timestamp plus raw bytes, rejects old deliveries and cannot send DMs', () => {
  const headers = {
    'tiktok-signature': 't=' + now + ',s=' + signature(now + '.' + body.toString()).digest('hex'),
  }
  assert(verifySignature('tiktok', keys, body, headers, callback, {}))
  assert(!verifySignature('tiktok', keys, body, headers, callback, {}, (now + 301) * 1000))
  assert(!verifySignature('tiktok', keys, body, headers, callback, {}, (now - 301) * 1000))
  assert.equal(
    normalize('tiktok', 'client', keys, { client_key: 'client', event: 'authorization.removed' })[0].kind,
    'app'
  )
  assert.throws(() => request('tiktok'), /unavailable/)
})
test('Instagram private replies use comment IDs and scoped account, never general DM addresses', () => {
  const comment = {
    field: 'comments',
    value: {
      id: '700',
      from: { id: '44', username: 'tester' },
      text: 'Details',
      media: { id: '900', media_product_type: 'REELS' },
    },
  }
  const body = {
    object: 'instagram',
    entry: [
      {
        id: '333',
        time: now,
        changes: [
          comment,
          { ...comment, field: 'live_comments' },
          { ...comment, value: { ...comment.value, from: { id: '333' } } },
        ],
      },
    ],
  }
  const events = normalize('instagram', '333', keys, body)
  assert.equal(events.length, 1)
  const [event] = events
  assert(event.kind === 'in')
  assert.equal(event.type, 'comment')
  assert.equal(event.meta.source, '900')
  assert.equal(event.meta.commentAt, new Date(now * 1000).toISOString())
  assert.deepEqual(json('instagram', event.meta).recipient, { comment_id: '700' })
  assert.equal(normalize('instagram', 'wrong', keys, body).length, 0)
  assert.throws(() => json('instagram', { ...event.meta, buttons: ['Book'] }))
})
test('Instagram recognizes story replies and mentions, ignores echoes and wrong recipients', () => {
  const m = (message: any, recipient = '333') => ({
    timestamp: now * 1000,
    sender: { id: '4' },
    recipient: { id: recipient },
    message,
  })
  const events = normalize('instagram', '333', keys, {
    object: 'instagram',
    entry: [
      {
        id: '333',
        messaging: [
          m({ mid: 'a', text: 'Thanks', reply_to: { story: { id: '901' } } }),
          m({ mid: 'b', attachments: [{ type: 'story_mention', payload: { url: picture.url } }] }),
          m({ is_echo: true, text: 'Ignore' }),
          m({ text: 'Ignore' }, '999'),
        ],
      },
    ],
  })
  assert.deepEqual(
    events.map((e) => e.kind === 'in' && e.type),
    ['story', 'mention']
  )
})
test('Messenger postbacks, quick replies and receipt events carry stable identifiers', () => {
  const base = { timestamp: now * 1000, sender: { id: '1' }, recipient: { id: '333' } }
  const events = normalize('messenger', '333', keys, {
    object: 'page',
    entry: [
      {
        id: '333',
        messaging: [
          { ...base, postback: { mid: 'post', title: 'Book', payload: 'Book' } },
          { ...base, message: { mid: 'a', text: 'Yes', quick_reply: { payload: 'ok' } } },
          { ...base, delivery: { mids: ['b'] } },
          { ...base, read: { watermark: now * 1000 } },
        ],
      },
    ],
  })
  assert.deepEqual(
    events.map((e) => (e.kind === 'in' ? e.meta.payload : e.kind === 'receipt' && e.status)),
    ['Book', 'ok', 'delivered', 'read']
  )
  assert.equal(json('messenger', { buttons: ['Book'] }).message.attachment.payload.buttons[0].payload, 'Book')
  assert.equal(json('instagram', { quickReplies: ['Yes'] }).message.quick_replies[0].title, 'Yes')
  const carousel = json(
    'instagram',
    { carousel: [{ title: 'Book', image: picture.url, url: picture.url }] },
    ''
  )
  assert.equal(carousel.message.attachment.payload.elements[0].default_action.url, picture.url)
  assert.equal(json('messenger', {}, '', picture).message.attachment.type, 'image')
})
test('WhatsApp checks both account IDs, reads contacts, media and interactive replies', () => {
  const value = {
    metadata: { phone_number_id: '333' },
    contacts: [{ wa_id: '123456789', profile: { name: 'Casey' } }],
    messages: [
      {
        id: 'one',
        from: '123456789',
        timestamp: now,
        interactive: { button_reply: { id: 'buy', title: 'Order' } },
      },
      {
        id: 'two',
        from: '123456789',
        timestamp: now,
        type: 'image',
        image: { id: '500', mime_type: 'image/png' },
      },
    ],
    statuses: [{ id: 'out', status: 'delivered' }],
  }
  const body = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '123',
        changes: [
          { field: 'messages', value },
          { field: 'message_template_status_update', value: { message_template_id: 33, event: 'PAUSED' } },
        ],
      },
    ],
  }
  const events = normalize('whatsapp', '333', keys, body)
  assert.equal(events.length, 4)
  assert(events[1].kind === 'in' && events[1].text === 'Order' && events[1].name === 'Casey')
  assert(events[2].kind === 'in' && events[2].media.providerId === '500')
  assert.equal(events[3].kind, 'template')
  assert.equal(normalize('whatsapp', '444', keys, body).length, 1)
  assert.equal(normalize('whatsapp', '333', { ...keys, waba: '999' }, body).length, 0)
  assert.equal(json('whatsapp', { buttons: ['Order'] }).interactive.action.buttons[0].reply.id, 'Order')
  assert.equal(json('whatsapp', {}, 'Caption', picture).image.caption, 'Caption')
  assert.equal(
    json('whatsapp', { template: { name: 'order', language: 'en_US' } }).template.language.code,
    'en_US'
  )
})
test('WhatsApp usability excludes rich and parameterized templates', () => {
  const plain = { id: '3', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello' }] }
  assert(templateRow(plain).usable)
  assert(!templateRow({ ...plain, components: [{ type: 'BODY', text: 'Hi {{1}}' }] }).usable)
  assert(!templateRow({ ...plain, components: [...plain.components, { type: 'BUTTONS' }] }).usable)
  assert(!templateRow({ ...plain, category: 'AUTHENTICATION' }).usable)
})
test('Telegram processes private user commands and inline choices, omits groups and bots', () => {
  const m = {
    chat: { id: 42, type: 'private' },
    from: { id: 42, first_name: 'Sam' },
    text: '/start summer',
    date: now,
  }
  const event = normalize('telegram', '333', keys, { update_id: 1, message: m })[0]
  assert(event.kind === 'in' && event.meta.source === 'summer')
  assert.equal(
    normalize('telegram', '333', keys, { update_id: 1, message: { ...m, chat: { id: 42, type: 'group' } } })
      .length,
    0
  )
  assert.equal(
    normalize('telegram', '333', keys, { update_id: 1, message: { ...m, from: { id: 42, is_bot: true } } })
      .length,
    0
  )
  const choice = normalize('telegram', '333', keys, {
    update_id: 2,
    callback_query: { from: m.from, message: m, id: 'callback', data: 'Order' },
  })[0]
  assert(choice.kind === 'in' && choice.text === 'Order')
  assert.equal(
    json('telegram', { buttons: ['Order'] }).reply_markup.inline_keyboard[0][0].callback_data,
    'Order'
  )
  assert.equal(json('telegram', { quickReplies: ['Yes'] }).reply_markup.keyboard[0][0].text, 'Yes')
  assert.equal(json('telegram', {}, 'Caption', picture).photo, picture.url)
})
test('Resend inbound mail binds recipients, outbound carries a stable key and opt-out headers', () => {
  const data = { from: 'Sam <s@example.org>', to: ['news@example.org'], email_id: 'em_1' }
  const event = normalize('email', 'news@example.org', keys, { type: 'email.received', data })[0]
  assert(event.kind === 'in' && event.address === 's@example.org')
  assert.equal(normalize('email', 'other@example.org', keys, { type: 'email.received', data }).length, 0)
  const response = normalize('email', 's@example.org', keys, { type: 'email.complained', data })[0]
  assert(response.kind === 'receipt' && response.suppress)
  const req = request('email', { unsubscribeUrl: 'https://ownvero.example/unsubscribe' }, 'Hello', picture)
  assert.equal(req.headers?.['Idempotency-Key'], 'ownvero-abc')
  assert.equal(JSON.parse(req.body!).headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.equal(JSON.parse(req.body!).attachments[0].path, picture.url)
  assert.throws(() => request('email', { subject: 'Hi\r\nBcc: bad' }))
})
test('Twilio binds AccountSid and phone number and uses a signed status callback URL', () => {
  const data = {
    From: '+15551113333',
    To: '+15551110000',
    AccountSid: keys.sid,
    Body: 'Stop',
    MessageSid: 'SM123',
  }
  const event = normalize('sms', data.To, keys, data)[0]
  assert(event.kind === 'in' && event.address === data.From)
  assert.equal(normalize('sms', data.To, keys, { ...data, AccountSid: 'other' }).length, 0)
  const params = new URLSearchParams(request('sms', {}, 'Photo', picture).body)
  assert.equal(params.get('StatusCallback'), callback)
  assert.equal(params.get('MediaUrl'), picture.url)
  const r = normalize('sms', data.From, keys, { ...data, MessageStatus: 'undelivered' })[0]
  assert(r.kind === 'receipt' && r.status === 'failed')
})
test('Outbound rejects incompatible actions, unsafe media and malformed connection data', () => {
  assert.throws(() => json('whatsapp', { quickReplies: ['1', '2', '3', '4'] }))
  assert.throws(() => json('instagram', {}, 'Caption', picture))
  assert.throws(() => json('telegram', {}, 'Hello', { ...picture, url: 'file:///etc/hosts' }))
  assert.throws(() => json('sms', { buttons: ['Order'] }))
  assert.throws(() => json('instagram', { buttons: ['A'], quickReplies: ['A'] }))
  assert.throws(() =>
    directInput.parse({ channel: 'telegram', account: '1', name: 'Bot', token: 'bad', webhookSecret: 'bad' })
  )
  assert.throws(() => directInput.parse({ channel: 'whatsapp', account: '1/other', name: 'Test', ...keys }))
})
test('Delivery outcome requires an actual provider message identifier', () => {
  for (const [provider, response] of Object.entries({
    email: { id: '1' },
    telegram: { result: { message_id: 1 } },
    instagram: { message_id: '1' },
    messenger: { message_id: '1' },
    whatsapp: { messages: [{ id: '1' }] },
    sms: { sid: '1' },
  })) {
    assert.equal(deliveryId(provider as Provider, response), '1')
    assert.throws(() => deliveryId(provider as Provider, {}))
  }
})
test('Only an explicit throttle retries a send, ambiguous responses are quarantined without secrets', async () => {
  const { callProvider } = await import('../src/server/channels.adapters')
  const outgoing = request('telegram')
  const transport = (status: number) => async () => ({
    status,
    headers: {},
    bytes: Buffer.alloc(0),
    body: secret,
  })
  await assert.rejects(
    callProvider(outgoing, true, transport(429)),
    (e: any) => e.retry && !e.message.includes(secret)
  )
  await assert.rejects(
    callProvider(outgoing, true, transport(403)),
    (e: any) => e.permanent && !e.message.includes(secret)
  )
  for (const status of [200, 301, 408, 500, 502]) {
    await assert.rejects(
      callProvider(outgoing, true, transport(status)),
      (e: any) => !e.retry && !e.permanent && !e.message.includes(secret)
    )
  }
  await assert.rejects(
    callProvider(outgoing, true, async () => {
      throw new Error(secret)
    }),
    (e: any) => !e.retry && !e.permanent && !e.message.includes(secret)
  )
  await assert.rejects(callProvider(outgoing, false, transport(500)), (e: any) => !!e.retry)
  assert.throws(() => request('email', {}, 'Hi', { ...picture, url: 'https://127.0.0.1/private' }))
})
