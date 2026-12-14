import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { buildAPI } from '../src/server/api'
import { id, origin, password, pool, seal, tenant, unseal } from '../src/server/core'
import { totpCode } from '../src/server/totp'

function headers(cookie?: string, extra: Record<string, string> = {}) {
  return {
    origin,
    'x-ownvero': '1',
    'content-type': 'application/json',
    ...(cookie ? { cookie } : {}),
    ...extra,
  }
}

function cookieFrom(res: any): string {
  const raw = res.headers['set-cookie']
  const first = Array.isArray(raw) ? raw[0] : raw || ''
  return first.split(';')[0]
}

test('v1 security: MFA enrollment, login enforcement, single-use recovery code, session revocation, password reset and expiring/rotatable API keys', async () =>
  fixture(async (wid, uid) => {
    const app = await buildAPI()
    try {
      const userEmail = `sec.${id().slice(0, 8)}@example.com`
      const initialPass = 'InitialStrongPass123!'
      await pool.query('update users set email=$1, password=$2 where id=$3', [
        userEmail,
        await password(initialPass),
        uid,
      ])

      // 1. Login creates session 1 and session 2 with metadata
      const login1 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(undefined, { 'user-agent': 'OwnveroTestBrowser/1.0' }),
        payload: { email: userEmail, password: initialPass },
      })
      assert.equal(login1.statusCode, 200)
      const c1 = cookieFrom(login1)
      assert.ok(c1.includes('='))

      const login2 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(undefined, { 'user-agent': 'OwnveroMobile/2.0' }),
        payload: { email: userEmail, password: initialPass },
      })
      assert.equal(login2.statusCode, 200)
      const c2 = cookieFrom(login2)

      // 2. List sessions and revoke session 2 from session 1
      const sessRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/sessions',
        headers: headers(c1),
        payload: {},
      })
      assert.equal(sessRes.statusCode, 200)
      const sessions = sessRes.json().sessions as any[]
      assert.equal(sessions.length, 2)
      const other = sessions.find((s) => !s.current)
      assert.ok(other && other.ref.length === 16)

      const revRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/revoke-session',
        headers: headers(c1),
        payload: { ref: other.ref },
      })
      assert.equal(revRes.statusCode, 200)

      // Revoked session 2 must now be rejected with 401
      const check2 = await app.inject({
        method: 'POST',
        url: '/api/v1/account/me',
        headers: headers(c2),
        payload: {},
      })
      assert.equal(check2.statusCode, 401)

      // 3. MFA setup & enable
      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/setup',
        headers: headers(c1),
        payload: {},
      })
      assert.equal(setupRes.statusCode, 200)
      const { secret, qr } = setupRes.json()
      assert.ok(secret.length >= 16)
      assert.match(qr, /^data:image\/png;base64,/)

      const enableRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/enable',
        headers: headers(c1),
        payload: { code: totpCode(secret) },
      })
      assert.equal(enableRes.statusCode, 200)
      const recoveryCodes: string[] = enableRes.json().recoveryCodes
      assert.equal(recoveryCodes.length, 10)

      // Login without TOTP must return 401 with mfaRequired: true
      const noMfa = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(),
        payload: { email: userEmail, password: initialPass },
      })
      assert.equal(noMfa.statusCode, 401)
      assert.equal(noMfa.json().mfaRequired, true)

      // Login with valid TOTP succeeds
      const withTotp = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(),
        payload: { email: userEmail, password: initialPass, totp: totpCode(secret) },
      })
      assert.equal(withTotp.statusCode, 200)

      // Login with single-use recovery code succeeds ONCE and fails on reuse
      const withRecovery = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(),
        payload: { email: userEmail, password: initialPass, recoveryCode: recoveryCodes[0] },
      })
      assert.equal(withRecovery.statusCode, 200)

      const reuseRecovery = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(),
        payload: { email: userEmail, password: initialPass, recoveryCode: recoveryCodes[0] },
      })
      assert.equal(reuseRecovery.statusCode, 401)

      // Disable MFA with password + TOTP
      const disableRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/mfa/disable',
        headers: headers(c1),
        payload: { password: initialPass, code: totpCode(secret) },
      })
      assert.equal(disableRes.statusCode, 200)
      assert.equal(disableRes.json().enabled, false)

      // 4. Expiring & rotatable API keys
      const keyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/integrations/key',
        headers: headers(c1),
        payload: { name: 'CI Integration', scopes: ['contacts/list'], expiresInDays: 30 },
      })
      assert.equal(keyRes.statusCode, 200)
      const { id: keyId, key: apiKey, expiresAt } = keyRes.json()
      assert.ok(apiKey.startsWith('ov_') && expiresAt)

      // Active API key works and records last_used_at
      const bearerOk = await app.inject({
        method: 'POST',
        url: '/api/v1/contacts/list',
        headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
        payload: {},
      })
      assert.equal(bearerOk.statusCode, 200)

      // Rotate key: old key immediately rejected, new key works
      const rotRes = await app.inject({
        method: 'POST',
        url: '/api/v1/integrations/rotate-key',
        headers: headers(c1),
        payload: { id: keyId, expiresInDays: 14 },
      })
      assert.equal(rotRes.statusCode, 200)
      const rotatedKey: string = rotRes.json().key
      const rotatedId: string = rotRes.json().id

      const oldKeyRejected = await app.inject({
        method: 'POST',
        url: '/api/v1/contacts/list',
        headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
        payload: {},
      })
      assert.equal(oldKeyRejected.statusCode, 401)

      const newKeyOk = await app.inject({
        method: 'POST',
        url: '/api/v1/contacts/list',
        headers: { authorization: 'Bearer ' + rotatedKey, 'content-type': 'application/json' },
        payload: {},
      })
      assert.equal(newKeyOk.statusCode, 200)

      // Expired key is rejected with 401
      await tenant(wid, (c) =>
        c.q(`update api_keys set expires_at=now() - interval '1 minute' where id=$1`, [rotatedId])
      )
      const expiredRejected = await app.inject({
        method: 'POST',
        url: '/api/v1/contacts/list',
        headers: { authorization: 'Bearer ' + rotatedKey, 'content-type': 'application/json' },
        payload: {},
      })
      assert.equal(expiredRejected.statusCode, 401)

      // 5. Secure password recovery link & session invalidation
      const resetLinkRes = await app.inject({
        method: 'POST',
        url: '/api/v1/team/reset-password',
        headers: headers(c1),
        payload: { id: uid },
      })
      assert.equal(resetLinkRes.statusCode, 200)
      const resetToken = String(resetLinkRes.json().url).split('#reset/')[1]
      assert.ok(resetToken && resetToken.length === 43)

      const nextPass = 'RotatedStrongPass456!'
      const resetDo = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/reset',
        headers: headers(),
        payload: { email: userEmail, token: resetToken, next: nextPass },
      })
      assert.equal(resetDo.statusCode, 200)

      // Reusing token fails, old session c1 is invalidated, new password logs in cleanly
      const resetReuse = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/reset',
        headers: headers(),
        payload: { email: userEmail, token: resetToken, next: 'AnotherStrongPass789!' },
      })
      assert.equal(resetReuse.statusCode, 403)

      const c1Invalid = await app.inject({
        method: 'POST',
        url: '/api/v1/account/me',
        headers: headers(c1),
        payload: {},
      })
      assert.equal(c1Invalid.statusCode, 401)

      const loginNew = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: headers(),
        payload: { email: userEmail, password: nextPass },
      })
      assert.equal(loginNew.statusCode, 200)
    } finally {
      await app.close()
    }
  }))

test('v1 security: encrypted secret re-encryption with MASTER_KEY rotation', async () =>
  fixture(async (wid) => {
    const origKey = process.env.MASTER_KEY
    const origPrev = process.env.MASTER_KEY_PREVIOUS
    const keyA = '1111111111111111111111111111111111111111111111111111111111111111'
    const keyB = '2222222222222222222222222222222222222222222222222222222222222222'
    try {
      process.env.MASTER_KEY = keyA
      delete process.env.MASTER_KEY_PREVIOUS
      const secretVal = JSON.stringify({ token: 'live-provider-secret-xyz' })
      const connId = await tenant(wid, async (c) => {
        const [r] = await c.q(
          `insert into connections(channel,name,account,status,secret) values('telegram','Bot','bot-1','connected',$1) returning id`,
          [seal(secretVal)]
        )
        return r.id as string
      })

      process.env.MASTER_KEY = keyB
      process.env.MASTER_KEY_PREVIOUS = keyA
      await tenant(wid, async (c) => {
        const [r] = await c.q('select secret from connections where id=$1', [connId])
        const plain = unseal(r.secret)
        assert.equal(plain, secretVal)
        await c.q('update connections set secret=$1 where id=$2', [seal(plain), connId])
      })

      delete process.env.MASTER_KEY_PREVIOUS
      await tenant(wid, async (c) => {
        const [r] = await c.q('select secret from connections where id=$1', [connId])
        assert.equal(unseal(r.secret), secretVal)
      })
    } finally {
      if (origKey !== undefined) process.env.MASTER_KEY = origKey
      else delete process.env.MASTER_KEY
      if (origPrev !== undefined) process.env.MASTER_KEY_PREVIOUS = origPrev
      else delete process.env.MASTER_KEY_PREVIOUS
    }
  }))
