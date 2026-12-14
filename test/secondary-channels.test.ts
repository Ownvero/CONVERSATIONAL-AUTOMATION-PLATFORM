import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { buildRequest, callProvider, deliveryId, templateRow } from '../src/server/channels.adapters'
import { normalize } from '../src/server/channels.events'
import { supportedTemplate } from '../src/shared/whatsapp'

const transport =
  (status: number, data: unknown, headers: Record<string, string> = {}) =>
  async () => ({
    status,
    body: JSON.stringify(data),
    headers,
    bytes: Buffer.alloc(0),
  })
const uncertain = (error: any) => !error.retry && !error.permanent

test('LINE push reconciles a 409 only with the prior request and a single original provider ID', async () => {
  const request = buildRequest(
    'line',
    'bot',
    { token: 'fixture' },
    'U' + '1'.repeat(32),
    { id: randomUUID(), body: 'Welcome' },
    ''
  )
  const headers = { 'x-line-accepted-request-id': randomUUID() }
  const original = { id: '461230966842064897' }
  const data = { message: 'The retry key is already accepted', sentMessages: [original] }
  const result = await callProvider(request, true, transport(409, data, headers))
  assert.equal(deliveryId('line', result), original.id)
  await assert.rejects(callProvider(request, true, transport(409, data)), uncertain)
  for (const sentMessages of [undefined, [], [original, original], [{ id: '' }]]) {
    await assert.rejects(callProvider(request, true, transport(409, { sentMessages }, headers)), uncertain)
  }
  await assert.rejects(callProvider(request, false, transport(409, data, headers)), { permanent: true })
})

test('Resend conflict never initiates a blind resend and other webhook namespaces are ignored', async () => {
  const request = buildRequest(
    'email',
    'sender@example.org',
    {},
    'recipient@example.org',
    { id: randomUUID(), body: 'Hi' },
    ''
  )
  for (const name of ['invalid_idempotent_request', 'concurrent_idempotent_requests']) {
    await assert.rejects(callProvider(request, true, transport(409, { name })), uncertain)
  }
  const data = { from: 'sender@example.org', email_id: 'original' }
  assert.deepEqual(normalize('email', data.from, {}, { type: 'delivered', data }), [])
  assert.equal(normalize('email', data.from, {}, { type: 'email.delivered', data })[0]?.kind, 'receipt')
})

test('Provider envelopes with errors or missing confirmation never confirm a send', async () => {
  const response = transport(200, {
    result: { message_id: 1 },
    message_token: '1',
    data: { message_id: '1' },
  })
  for (const url of [
    'https://api.telegram.org/botfixture/sendMessage',
    'https://chatapi.viber.com/pa/send_message',
    'https://business-api.tiktok.com/open_api/v1.3/business/message/send/',
  ])
    await assert.rejects(callProvider({ url }, true, response), uncertain)
  const request = { url: 'https://business-api.tiktok.com/open_api/v1.3/business/message/send/' }
  const data = { message_id: '1' }
  await assert.rejects(callProvider(request, true, transport(200, { code: 42, data })), { permanent: true })
  assert.equal(
    deliveryId('tiktok', await callProvider(request, true, transport(200, { code: 0, data }))),
    '1'
  )
  for (const id of [' ', '\n', {}, 0, 123.4, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => deliveryId('email', { id }))
  }
})

test('WhatsApp approval cannot enable unsupported categories, rich components or invalid bodies', () => {
  for (const category of ['AUTHENTICATION', 'OTHER', 'UTILITY', 'MARKETING']) {
    for (const text of ['Hello', 'Hi {{1}}', 'Hi {{2}}', '  ']) {
      for (const rich of [true, false]) {
        const components = [{ type: 'BODY', text }, ...(rich ? [{ type: 'HEADER', text: 'Promo' }] : [])]
        const row = templateRow({ id: 1, category, status: 'APPROVED', components })
        const valid =
          !rich && ['UTILITY', 'MARKETING'].includes(category) && ['Hello', 'Hi {{1}}'].includes(text)
        assert.equal(row.parameterized || row.usable, valid)
        assert.equal(supportedTemplate(row), valid)
      }
    }
  }
  const body = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba',
        changes: [
          {
            field: 'smb_message_echoes',
            value: {
              metadata: { phone_number_id: 'sender' },
              messages: [
                { from: '123456789', id: 'echo', timestamp: Date.now(), type: 'text', text: { body: 'hi' } },
              ],
            },
          },
        ],
      },
    ],
  }
  assert.deepEqual(normalize('whatsapp', 'sender', { waba: 'waba' }, body), [])
})

test('Messenger response cards, quick replies and starter postbacks stay bound to the selected Page', () => {
  const page = '111'
  const psid = '222'
  const send = (body: string, meta: object) =>
    JSON.parse(buildRequest('messenger', page, {}, psid, { body, meta }, '').body!)
  const cards = Array.from({ length: 10 }, (_, i) => ({
    title: 'Service ' + (i + 1),
    subtitle: 'See availability',
    url: 'https://example.org/service/' + i,
  }))
  const response = send('', { carousel: cards })
  assert.equal(response.recipient.id, psid)
  assert.equal(response.messaging_type, 'RESPONSE')
  assert.equal(response.message.attachment.payload.template_type, 'generic')
  assert.equal(response.message.attachment.payload.elements[9].default_action.url, cards[9].url)
  assert.throws(() => send('', { carousel: [...cards, cards[0]] }))
  assert.equal(send('Help?', { quickReplies: ['Book'] }).message.quick_replies[0].payload, 'Book')
  const incoming = {
    object: 'page',
    entry: [
      {
        id: page,
        messaging: [
          {
            sender: { id: psid },
            recipient: { id: page },
            timestamp: Date.now(),
            postback: { mid: 'starter', title: 'Pricing?', payload: 'Pricing?' },
          },
        ],
      },
    ],
  }
  const result = normalize('messenger', page, {}, incoming)[0]
  assert.ok(result.kind === 'in')
  assert.equal(result.meta.action, 'postback')
  assert.equal(result.meta.payload, 'Pricing?')
  assert.deepEqual(normalize('messenger', '999', {}, incoming), [])
})

test('Telegram media routes, LINE file and postback events, and WhatsApp list replies preserve identifiers', () => {
  const url = 'https://example.org/media'
  for (const [type, field] of [
    ['image', 'photo'],
    ['audio', 'audio'],
    ['video', 'video'],
    ['file', 'document'],
  ]) {
    const message = { body: 'Caption', media: { type, url } }
    const req = buildRequest('telegram', '123', { token: 'fixture' }, '321', message, '')
    assert(req.url.endsWith('/send' + field[0].toUpperCase() + field.slice(1)))
    assert.equal(JSON.parse(req.body!)[field], url)
  }
  const base = {
    source: { type: 'user', userId: 'U' + '1'.repeat(32) },
    mode: 'active',
    timestamp: Date.now(),
  }
  const [file, postback] = normalize(
    'line',
    'bot',
    {},
    {
      destination: 'bot',
      events: [
        {
          ...base,
          type: 'message',
          webhookEventId: 'one',
          message: { type: 'file', fileName: 'file.pdf', id: 'attachment' },
        },
        { ...base, type: 'postback', webhookEventId: 'two', postback: { data: 'track' } },
      ],
    }
  )
  assert.ok(file.kind === 'in' && file.media.providerId === 'attachment')
  assert.ok(postback.kind === 'in' && postback.text === 'track' && postback.meta.action === 'postback')
  const [choice] = normalize(
    'whatsapp',
    'number',
    { waba: 'business' },
    {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'business',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'number' },
                messages: [
                  {
                    from: '123456789',
                    id: 'wamid.fixture',
                    timestamp: Date.now(),
                    type: 'interactive',
                    interactive: { list_reply: { id: 'option-2', title: 'Return' } },
                  },
                ],
              },
            },
          ],
        },
      ],
    }
  )
  assert.ok(choice.kind === 'in' && choice.text === 'Return' && choice.meta.payload === 'option-2')
})
