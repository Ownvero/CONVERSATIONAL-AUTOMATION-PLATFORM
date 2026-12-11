import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { verifySignature } from '../src/server/channels.events'
import { currentComment, matches } from '../src/server/instagram'
import { classify } from '../src/server/instagram-meta'
import { allowed } from '../src/shared/policy'

test('Meta signs exact bytes, including Unicode and whitespace', () => {
  const appSecret = randomBytes(24).toString('hex')
  const raw = Buffer.from('{"x": "GUIDE 🙏"}')
  const signature = 'sha256=' + createHmac('sha256', appSecret).update(raw).digest('hex')
  const valid = (data: Buffer, sig?: string) =>
    verifySignature('instagram', { appSecret }, data, { 'x-hub-signature-256': sig }, '', {})
  assert(valid(raw, signature))
  assert(!valid(raw))
  assert(!valid(raw, signature.slice(1)))
  assert(!valid(Buffer.from(JSON.stringify(JSON.parse(raw.toString()))), signature))
})
test('Whole-word matching accepts hashtags, punctuation and case, not embedded terms', () => {
  for (const text of ['guide', 'Please send #Guide!', 'ＧＵＩＤＥ ✅', 'Guide, thanks'])
    assert(matches(text, 'GUIDE'))
  for (const text of ['misguided', 'guides', 'guidebook', 'guide_2', 'myguide', ''])
    assert(!matches(text, 'GUIDE'))
})
test('Activation and seven-day windows are independent of the DM window', () => {
  const now = Date.now()
  const start = new Date(now - 8 * 86400000)
  assert(!currentComment(new Date(now - 7 * 86400000).toISOString(), start, now))
  assert(currentComment(new Date(now - 7 * 86400000 + 1).toISOString(), start, now))
  assert(!currentComment(new Date(now - 1000).toISOString(), new Date(now), now))
  assert(!currentComment(undefined, start, now))
  assert(!currentComment(new Date(now + 1).toISOString(), start, now))
  const base = { channel: 'instagram', consent: 'unknown', suppressed: false }
  assert(allowed(base))
  assert(allowed({ ...base, lastInbound: new Date(now - 86400000) }))
  assert.equal(allowed({ ...base, lastInbound: new Date(now - 500) }), null)
})
test('An ambiguous response is not retried and revoked permissions do not trigger fallback', () => {
  const token = randomBytes(32).toString('hex')
  for (const error of [
    { code: 10, error_subcode: 2018278 },
    { code: 100, error_subcode: 2534029 },
  ]) {
    assert.equal(classify(400, { error }, '', token).outcome, 'failed')
  }
  assert.equal(classify(400, { error: { code: 551 } }, '', token).outcome, 'blocked')
  assert.equal(classify(502, null, '', token).outcome, 'uncertain')
  assert.equal(classify(400, { error: { code: 190 } }, '', token).outcome, 'reconnect')
  assert.equal(
    classify(400, { error: { code: 10, message: 'Permission denied' } }, '', token).outcome,
    'reconnect'
  )
  const e = classify(
    400,
    { error: { code: 613, message: 'Too many calls ' + token, error_subcode: 133 } },
    '180',
    token
  )
  assert.equal(e.outcome, 'rate_limited')
  assert(e.wait >= 180000)
  assert(!e.message.includes(token))
  assert.match(e.message, /613\/133.*Too many calls/)
})
