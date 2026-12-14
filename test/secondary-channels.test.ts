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
