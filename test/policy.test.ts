import test from 'node:test'
import assert from 'node:assert/strict'
import { allowed } from '../src/shared/policy'
import { publicAddress, secureURL } from '../src/server/safe'
test('permission and time restrictions for every channel', () => {
  const a = { channel: 'instagram', suppressed: false, consent: 'unknown' }
  assert.ok(allowed(a))
  assert.ok(allowed({ ...a, lastInbound: new Date(Date.now() - 86400000) }))
  assert.equal(allowed({ ...a, lastInbound: new Date() }), null)
  assert.equal(allowed({ ...a, meta: { commentId: 'c', commentAt: new Date() } }), null)
  assert.ok(allowed({ ...a, meta: { commentId: 'c', commentAt: new Date(0) } }))
  for (const channel of [
    'webchat',
    'whatsapp',
    'instagram',
    'messenger',
    'sms',
    'telegram',
    'email',
    'tiktok',
    'line',
    'viber',
  ]) {
    assert.ok(allowed({ ...a, channel, suppressed: true, lastInbound: new Date() }))
    assert.ok(allowed({ ...a, channel, campaign: true, lastInbound: new Date() }))
    assert.ok(allowed({ ...a, channel, human: true, lastInbound: new Date() }))
  }
  assert.ok(allowed({ ...a, channel: 'whatsapp', consent: 'granted' }))
  assert.equal(
    allowed({
      ...a,
      channel: 'whatsapp',
      consent: 'granted',
      meta: { template: { name: 'a', language: 'en' } },
    }),
    null
  )
})
test('URL and address restrictions', () => {
  for (const addr of [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '169.254.169.254',
    '192.168.1.3',
    '10.1.2.3',
    'fd00::1',
    '100.64.0.1',
  ])
    assert.equal(publicAddress(addr), false)
  for (const url of [
    'https://127.1',
    'https://[::1]',
    'https://a:b@site.com',
    'http://site.com',
    'https://site.com:8080/',
  ])
    assert.throws(() => secureURL(url))
  assert.equal(publicAddress('8.8.8.8'), true)
})
