import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { type Action, type Ctx, fail, hash, id, origin, seal, unseal } from './core'
import { bearer, callProvider, fb, jsonPost } from './channels.adapters'

const numeric = z.string().regex(/^\d{1,32}$/)
const secret = z
  .string()
  .min(8)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/)
const signup = z.strictObject({
  state: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  code: secret,
  phone: numeric,
  waba: numeric,
  verifyToken: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
})

function settings() {
  const config = z.object({ appId: numeric, appSecret: secret, configId: numeric }).safeParse({
    appId: process.env.META_APP_ID,
    appSecret: process.env.META_APP_SECRET,
    configId: process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID,
  })
  return config.success && origin.startsWith('https://') ? config.data : null
}

export const embeddedSignupEnabled = (c: Ctx) => !c.demo && !!settings()

// The SDK runs only in a sandboxed, user-initiated frame. It never receives
// local credentials, the verification token or the server's one-use state.
export function whatsAppFrame(c: Ctx) {
  const config = settings()
  if (!config || c.demo) fail('WhatsApp Embedded Signup is unavailable', 403)
  const nonce = randomBytes(24).toString('base64')
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms',
    "script-src 'nonce-" + nonce + "' https://connect.facebook.net",
    "style-src 'unsafe-inline'",
    'frame-src https://*.facebook.com',
    'connect-src https://*.facebook.com https://connect.facebook.net',
    'img-src https://*.facebook.com',
    'form-action https://*.facebook.com',
  ].join('; ')
  // Both the SDK callback and the FINISH event must arrive, in either order.
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
    <title>Connect WhatsApp</title>
    <style>body{margin:0;font:14px system-ui;color-scheme:light dark}button{padding:10px 16px;border:0;border-radius:8px;background:#1877f2;color:white;font:inherit;cursor:pointer}button:disabled{opacity:.65}</style>
    <button id="start" disabled>Loading Facebook login…</button>
    <script nonce="${nonce}">
      const start = document.getElementById('start')
      let active = false, code, phone, waba
      function finish(error) {
        if (!active || (!error && !(code && phone && waba))) return
        active = false
        parent.postMessage({type:'ownvero.whatsapp', ...(error ? {error:true} : {code,phone,waba})},location.origin)
      }
      window.addEventListener('message', event => {
        if (!active || !['https://www.facebook.com','https://web.facebook.com','https://business.facebook.com'].includes(event.origin)) return
        let payload
        try { payload = JSON.parse(event.data) } catch { return }
        if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return
        if (payload.event !== 'FINISH') return finish(true)
        phone = payload.data?.phone_number_id
        waba = payload.data?.waba_id
        finish(!phone || !waba)
      })
      window.fbAsyncInit = () => {
        FB.init({appId:'${config.appId}',autoLogAppEvents:false,xfbml:false,version:'${fb.split('/').at(-1)}'})
        start.textContent = 'Continue with Facebook'
        start.disabled = false
        start.onclick = () => {
          active = true
          start.disabled = true
          start.textContent = 'Complete signup on Meta…'
          FB.login(result => {
            code = result?.authResponse?.code
            finish(!code)
          }, {config_id:'${config.configId}',response_type:'code',override_default_response_type:true,extras:{setup:{}}})
        }
      }
    </script>
    <script async defer crossorigin="anonymous" src="https://connect.facebook.net/en_US/sdk.js"></script></html>`
  return { html, policy }
}

export function whatsAppActions(request = callProvider): Record<string, Action> {
  return {
    'channels/whatsapp-signup': {
      role: 'admin',
      run: async (c) => {
        if (c.demo) fail('External connections are disabled in the demo workspace', 403)
        const config = settings()
        if (!config)
          return {
            eligible: false,
            reason:
              'WhatsApp Embedded Signup requires HTTPS APP_ORIGIN, META_APP_ID, META_APP_SECRET and an approved WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID.',
          }
        const state = randomBytes(32).toString('base64url')
        const [row] = await c.q(
          "insert into channel_oauth(user_id,channel,state_hash,payload) values($1,'whatsapp',$2,$3) returning id,expires_at",
          [c.uid, hash(state), seal(hash(JSON.stringify(config)))]
        )
        await c.job(
          'channels.expire',
          { oauthId: row.id },
          'channels.expire/' + row.id,
          new Date(row.expires_at)
        )
        return { eligible: true, state }
      },
    },
    'channels/whatsapp-finish': {
      role: 'admin',
      run: async (c, body) => {
        const config = settings()
        if (!config || c.demo) fail('WhatsApp Embedded Signup is unavailable', 403)
        const { state, code, phone, waba, verifyToken } = signup.parse(body)
        const [pending] = await c.q(
          `delete from channel_oauth where workspace_id=$1 and user_id=$2 and channel='whatsapp'
           and state_hash=$3 and not consumed and expires_at>clock_timestamp() returning payload`,
          [c.wid, c.uid, hash(state)]
        )
        if (!pending || unseal(pending.payload) !== hash(JSON.stringify(config)))
          fail('This signup expired or changed. Start again.', 403)
        let token, label, expiresAt
        try {
          const exchange = new URLSearchParams({
            client_id: config.appId,
            client_secret: config.appSecret,
            code,
          })
          const data = await request({ url: fb + '/oauth/access_token?' + exchange })
          token = secret.parse(data.access_token)
          if (data.expires_in !== undefined && data.expires_in !== 0)
            expiresAt = new Date(
              Date.now() + 1000 * z.int().positive().max(315360000).parse(data.expires_in)
            ).toISOString()
          const numbers = await request({
            url: fb + '/' + waba + '/phone_numbers?fields=id,display_phone_number,verified_name&limit=100',
            headers: bearer(token),
          })
          const match = numbers.data.find((item: any) => String(item.id) === phone)
          if (!match)
            return { error: 'Meta did not confirm this phone belongs to the selected account. Start again.' }
          label = String(match.verified_name || match.display_phone_number || phone).slice(0, 100)
        } catch {
          // Commit state consumption even if Meta did not return a usable grant.
          return {
            error: 'Meta could not verify this business account. Check permissions and restart signup.',
          }
        }
        const keys = seal(JSON.stringify({ appSecret: config.appSecret, token, verifyToken, waba }))
        const [row] = await c.q(
          `insert into connections(channel,name,account,secret,status,config)
           values ('whatsapp',$1,$2,$3,'connected',$4)
           on conflict(workspace_id,channel,account) do update set name=excluded.name, secret=excluded.secret,
             status=excluded.status, config=excluded.config, updated_at=now()
           where connections.status in ('disconnected','revoked','error') returning id`,
          [
            label,
            phone,
            keys,
            {
              verifiedName: label,
              checkedAt: new Date().toISOString(),
              generation: id(),
              embeddedSignup: true,
              partnerAppId: config.appId,
              grantedAt: Math.floor(Date.now() / 1000),
              configuredOnly: true,
              expiresAt,
            },
          ]
        )
        if (!row) return { error: 'This number already has a connection. Open it to continue setup.' }
        await c.emit('channel.configured', { connectionId: row.id, channel: 'whatsapp' })
        return { id: row.id }
      },
    },
    'channels/whatsapp-register': {
      role: 'admin',
      run: async (c, body) => {
        if (!embeddedSignupEnabled(c)) fail('WhatsApp Embedded Signup is unavailable', 403)
        const { connectionId, pin } = z
          .strictObject({ connectionId: z.uuid(), pin: z.string().regex(/^\d{6}$/) })
          .parse(body)
        const [row] = await c.q(
          "select * from connections where workspace_id=$1 and id=$2 and channel='whatsapp' and status='connected' for update",
          [c.wid, connectionId]
        )
        if (
          !row?.config?.embeddedSignup ||
          !row.config.configuredOnly ||
          !row.config.subscribedAt ||
          row.config.registrationUncertain ||
          !row.secret ||
          (row.config.expiresAt && !(Date.parse(row.config.expiresAt) > Date.now()))
        )
          fail('Choose a pending number with a registered webhook and valid credentials.')
        const keys = JSON.parse(unseal(row.secret))
        let registered = false
        try {
          const result = await request(
            jsonPost(
              fb + '/' + numeric.parse(row.account) + '/register',
              { messaging_product: 'whatsapp', pin },
              bearer(keys.token)
            ),
            true
          )
          registered = result?.success === true
        } catch (error: any) {
          if (error.permanent || error.retry)
            return { error: 'Meta declined registration. Check the number and PIN before trying again.' }
        }
        const patch = registered
          ? { configuredOnly: false, registeredAt: new Date().toISOString() }
          : { registrationUncertain: true }
        await c.q(
          'update connections set config=config||$3::jsonb,updated_at=now() where workspace_id=$1 and id=$2',
          [c.wid, connectionId, patch]
        )
        await c.emit(registered ? 'channel.connected' : 'channel.registration_uncertain', {
          connectionId,
          channel: 'whatsapp',
        })
        return registered
          ? { ok: true }
          : {
              error:
                'Registration outcome unknown. Check the number in WhatsApp Manager before reconnecting.',
            }
      },
    },
  }
}

// Meta delivers partner updates on the partner account. The nested waba_id
// identifies the customer and can differ from entry.id. Apply before ACK,
// guarded by the grant generation so a stale callback cannot erase a reconnect.
export async function applyWhatsAppRevocation(c: Ctx, row: any, waba: string | undefined, body: any) {
  if (!waba || body?.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return false
  for (const entry of body.entry) {
    if (!Array.isArray(entry?.changes)) continue
    for (const change of entry.changes) {
      if (change?.field !== 'account_update') continue
      const v = change.value
      const removed = v?.event === 'ACCOUNT_DELETED' && String(entry.id) === waba
      const uninstalled =
        v?.event === 'PARTNER_APP_UNINSTALLED' &&
        row.config?.embeddedSignup &&
        row.config?.partnerAppId &&
        String(v.waba_info?.partner_app_id) === row.config.partnerAppId &&
        String(v.waba_info?.waba_id) === waba
      if (!removed && !uninstalled) continue
      const ts = Number(entry.time)
      if (!Number.isSafeInteger(ts) || ts < (row.config?.grantedAt || 0) || ts > Date.now() / 1000 + 300)
        continue
      const updated = await c.q(
        `update connections set secret='',config='{}',status='revoked',updated_at=now()
        where workspace_id=$1 and id=$2 and channel='whatsapp' and status='connected'
        and config->>'generation' is not distinct from $3 returning id`,
        [c.wid, row.id, row.config?.generation || null]
      )
      if (updated.length) await c.emit('channel.webhook', { connectionId: row.id, revoked: true })
      return true
    }
  }
  return false
}
