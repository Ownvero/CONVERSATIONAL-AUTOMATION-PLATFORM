import test from 'node:test'
import assert from 'node:assert/strict'
import { checkAttachment, defaultHours } from '../src/shared/inbox'
import {
  allowedSite,
  isOpen,
  messageTime,
  normalizeAddress,
  schedule,
  stopped,
  validateUpload,
} from '../src/server/inbox-rules'

test('hours respect closing boundary, daylight saving, overnight and full days', () => {
  const during = (date: string, hours = defaultHours) => isOpen(hours, new Date(date))
  assert.ok(during('2026-09-07T09:00:00Z'))
  assert.ok(!during('2026-09-07T17:00:00Z'))
  const night = { ...defaultHours, days: [1], start: '22:30', end: '05:30' }
  assert.ok(during('2026-09-08T05:29:00Z', night))
  assert.ok(!during('2026-09-08T22:30:00Z', night))
  assert.ok(during('2026-09-07T04:00:00Z', { ...night, end: '22:30' }))
  const east = { ...defaultHours, timezone: 'America/New_York' }
  assert.ok(during('2026-09-07T13:00:00Z', east))
  assert.ok(!during('2026-12-07T13:00:00Z', east))
  assert.throws(() => schedule.parse({ ...defaultHours, timezone: 'Bad/Zone' }))
})
test('opt out keywords match entire inbound messages only', () => {
  for (const value of [
    'STOP',
    'stopall',
    'STOP ALL !!',
    'Opt-Out',
    'Unsubscribe',
    'quit',
    'END',
    'cancel',
    'revoke',
    'ＳＴＯＰ',
  ])
    assert.ok(stopped(value))
  for (const value of ['Can you stop by today?', 'opt in', 'end date?', 'weekend']) assert.ok(!stopped(value))
})
test('provider identifiers and message windows', () => {
  assert.equal(normalizeAddress('email', ' A@EXAMPLE.COM '), 'a@example.com')
  assert.equal(normalizeAddress('sms', '4420 555 1100'), '+44205551100')
  assert.equal(normalizeAddress('whatsapp', '+1 (209) 500-0000'), '12095000000')
  assert.throws(() => normalizeAddress('sms', '123slug'))
  const now = new Date('2026-03-01T09:00:00Z')
  assert.equal(messageTime('comment', undefined, now), null)
  assert.equal(messageTime('referral', undefined, now), null)
  assert.equal(messageTime('message', '2027-01-01T09:00:00Z', now), null)
  assert.deepEqual(messageTime('story', undefined, now), now)
})
test('widget embedding origins are exact HTTPS origins or loopback', () => {
  for (const url of ['https://example.org', 'https://site.example.org:8443/', 'http://localhost:3000'])
    assert.ok(allowedSite(url))
  for (const url of [
    'https://*',
    'https://site.example/path',
    'http://localhost.example',
    'http://site.example',
    'https://me@site.example',
    'data:',
    'https://site.example/?x=y',
  ])
    assert.ok(!allowedSite(url), url)
})
test('attachments check size, extension, signature and channel restrictions', () => {
  const as = (name: string, value: string) =>
    validateUpload({ name, base64: Buffer.from(value).toString('base64') })
  assert.equal(as('valid.txt', 'hello')?.type, 'file')
  assert.ok(!as('not.pdf', 'hello'))
  assert.ok(!as('active.html', '<script>'))
  assert.ok(!as('x.txt', 'x'.repeat(2097153)))
  assert.throws(() => as('../test.txt', 'hello'))
  assert.ok(checkAttachment('instagram', 'file', ''))
  assert.ok(checkAttachment('whatsapp', 'audio', 'caption'))
  assert.ok(!checkAttachment('webchat', 'image', 'caption'))
})
