import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import QRCode from 'qrcode'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]+/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch)
    if (idx < 0) throw new Error('Invalid Base32 secret')
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes))
}

export function hotp(
  secret: Buffer,
  counter: bigint,
  digits = 6,
  algorithm: 'sha1' | 'sha256' = 'sha1'
): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(counter)
  const mac = createHmac(algorithm, secret).update(msg).digest()
  const offset = mac[mac.length - 1] & 0x0f
  const bin =
    ((mac[offset] & 0x7f) << 24) |
    ((mac[offset + 1] & 0xff) << 16) |
    ((mac[offset + 2] & 0xff) << 8) |
    (mac[offset + 3] & 0xff)
  const mod = 10 ** digits
  return String(bin % mod).padStart(digits, '0')
}

export function totpCode(
  secretBase32: string,
  timestampMs = Date.now(),
  stepSeconds = 30,
  digits = 6
): string {
  const secret = base32Decode(secretBase32)
  const counter = BigInt(Math.floor(timestampMs / 1000 / stepSeconds))
  return hotp(secret, counter, digits)
}

export function matchingTotpStep(
  secretBase32: string,
  code: string,
  timestampMs = Date.now(),
  window = 1,
  stepSeconds = 30
): bigint | null {
  const clean = code.replace(/[\s-]+/g, '')
  if (!/^\d{6}$/.test(clean)) return null
  const secret = base32Decode(secretBase32)
  const counter = BigInt(Math.floor(timestampMs / 1000 / stepSeconds))
  const supplied = Buffer.from(clean, 'utf8')
  for (let delta = window; delta >= -window; delta--) {
    if (counter + BigInt(delta) < 0n) continue
    const expected = Buffer.from(hotp(secret, counter + BigInt(delta), 6), 'utf8')
    if (expected.length === supplied.length && timingSafeEqual(expected, supplied))
      return counter + BigInt(delta)
  }
  return null
}

export function verifyTotp(
  secretBase32: string,
  code: string,
  timestampMs = Date.now(),
  window = 1,
  stepSeconds = 30
): boolean {
  return matchingTotpStep(secretBase32, code, timestampMs, window, stepSeconds) !== null
}

export function otpauthUri(email: string, secretBase32: string, issuer = 'Ownvero Chat'): string {
  const label = encodeURIComponent(`${issuer}:${email}`)
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

export async function qrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, { width: 220, margin: 1 })
}

export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = []
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(5).toString('hex').toUpperCase()
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`)
  }
  return codes
}

export function normalizeRecoveryCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}
