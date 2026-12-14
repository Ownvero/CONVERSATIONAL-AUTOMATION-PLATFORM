import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hotp,
  normalizeRecoveryCode,
  otpauthUri,
  qrDataUrl,
  totpCode,
  verifyTotp,
} from '../src/server/totp'
import { seal, unseal } from '../src/server/core'

test('TOTP RFC 6238 / RFC 4226 test vectors and window verification', async () => {
  // RFC 4226 Appendix D SHA-1 secret "12345678901234567890"
  const secretBuf = Buffer.from('12345678901234567890', 'ascii')
  const secretB32 = base32Encode(secretBuf)
  assert.deepEqual(base32Decode(secretB32), secretBuf)
  assert.equal(hotp(secretBuf, 0n, 6), '755224')
  assert.equal(hotp(secretBuf, 1n, 6), '287082')
  assert.equal(hotp(secretBuf, 2n, 6), '359152')

  // RFC 6238 Table 1 SHA-1 at T=59s (counter 1) -> 287082 (6-digit suffix of 94287082)
  assert.equal(totpCode(secretB32, 59_000), '287082')

  const generated = generateTotpSecret()
  const now = 1_765_000_000_000
  const code = totpCode(generated, now)
  assert.equal(verifyTotp(generated, code, now), true)
  assert.equal(verifyTotp(generated, code, now + 30_000, 1), true) // ±1 step tolerance
  assert.equal(verifyTotp(generated, code, now + 120_000, 1), false) // outside window
  assert.equal(verifyTotp(generated, '000000', now, 0), code === '000000')

  const uri = otpauthUri('owner@example.com', generated, 'Ownvero')
  assert.match(uri, /^otpauth:\/\/totp\/Ownvero%3Aowner%40example\.com\?/)
  const qr = await qrDataUrl(uri)
  assert.match(qr, /^data:image\/png;base64,/)

  const codes = generateRecoveryCodes(10)
  assert.equal(codes.length, 10)
  assert.equal(new Set(codes).size, 10)
  assert.equal(normalizeRecoveryCode(codes[0]).length, 10)
})

test('seal/unseal supports zero-downtime key-ring fallback via MASTER_KEY_PREVIOUS', () => {
  const origKey = process.env.MASTER_KEY
  const origPrev = process.env.MASTER_KEY_PREVIOUS
  const oldKey = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const newKey = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  try {
    process.env.MASTER_KEY = oldKey
    delete process.env.MASTER_KEY_PREVIOUS
    const cipherOld = seal('sensitive-oauth-token')

    // Rotate MASTER_KEY while keeping oldKey in MASTER_KEY_PREVIOUS
    process.env.MASTER_KEY = newKey
    process.env.MASTER_KEY_PREVIOUS = oldKey
    assert.equal(unseal(cipherOld), 'sensitive-oauth-token')

    // Re-seal with newKey and drop MASTER_KEY_PREVIOUS
    const cipherNew = seal(unseal(cipherOld))
    delete process.env.MASTER_KEY_PREVIOUS
    assert.equal(unseal(cipherNew), 'sensitive-oauth-token')
    assert.throws(() => unseal(cipherOld))
  } finally {
    if (origKey !== undefined) process.env.MASTER_KEY = origKey
    else delete process.env.MASTER_KEY
    if (origPrev !== undefined) process.env.MASTER_KEY_PREVIOUS = origPrev
    else delete process.env.MASTER_KEY_PREVIOUS
  }
})

test('self-hosted operations scripts pass bash syntax validation and enforce uninstall confirmation', () => {
  for (const script of [
    'deploy/backup.sh',
    'deploy/restore.sh',
    'deploy/verify-backup.sh',
    'deploy/upgrade.sh',
    'deploy/diagnostics.sh',
    'deploy/uninstall.sh',
  ]) {
    execFileSync('bash', ['-n', script])
  }
  assert.throws(
    () => execFileSync('bash', ['deploy/uninstall.sh'], { stdio: 'pipe' }),
    (err: any) => /Refusing to uninstall without --confirm/.test(String(err.stderr || ''))
  )
})
