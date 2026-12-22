// Run inside the API container. Never print credentials, request bodies or
// provider errors. No Instagram account is needed for these local checks.
import { createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export async function checkInstallation({
  env = process.env,
  coreOnly = false,
  request = fetch,
  write = console.log,
} = {}) {
  const base = env.APP_ORIGIN
  const local = /^http:\/\/localhost:\d+$/.test(base)
  if (!local && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,63}$/i.test(base)) {
    write('FIX  Check APP_ORIGIN. Use the HTTPS hostname or http://localhost with the web port.')
    return false
  }
  if (env.PREVIEW === 'true' || env.NEXT_PUBLIC_OWNVERO_DEMO === '1' || env.INSTAGRAM_LOGIN !== 'unified') {
    write('FIX  Use the private Instagram settings, turn preview off and select Unified Login.')
    return false
  }
  const hook = '/api/v1/instagram/webhook'
  const docker = env.API_HOST === '0.0.0.0'
  const internal = docker ? 'http://web:3000' : base
  const external = !local && !coreOnly
  let ready = true
  function result(label, ok, hint) {
    if (!ok) ready = false
    write((ok ? 'OK   ' : 'FIX  ') + label + (ok ? '' : ' — ' + hint))
  }
  function get(target, path, options = {}) {
    return request(target + path, { ...options, redirect: 'manual', signal: AbortSignal.timeout(10000) })
  }
  function post(target, path, body = '{}', headers = {}) {
    return get(target, path, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json', origin: base, 'x-ownvero': '1', ...headers },
    })
  }
  async function json(target, path) {
    const res = await get(target, path)
    if (!res.ok) return {}
    return res.json()
  }
  write('Sign in  ' + base + '/')
  const [health, auth, inbox, unsigned] = await Promise.all([
    json(internal, '/api/v1/health').catch(() => ({})),
    json(internal, '/api/v1/auth/config').catch(() => ({})),
    post(internal, '/api/v1/inbox/list').catch(() => null),
    post(internal, hook).catch(() => null),
  ])
  result(
    'Web, API and database',
    health?.ok === true && health?.database === true,
    'Check the web, api, migrate and db services with sh deploy/instagram/compose.sh ps -a.'
  )
  result(
    'Worker heartbeat',
    health?.worker === true,
    'Check the worker and its database connection. Retry after 30 seconds.'
  )
  result(
    'Demo login disabled',
    auth?.preview === false,
    'Use the Instagram launcher and check the web service.'
  )
  result(
    'Unauthenticated Inbox blocked',
    inbox?.status === 401,
    'Keep the server private until sign-in protection is working.'
  )
  result('Unsigned webhook rejected', unsigned?.status === 403, 'Check the API route and keep sending off.')
  const audience = env.INSTAGRAM_TEST_USERNAME
  const invalidAudience =
    audience && !/^(?!\.)(?!.*\.\.)[a-z0-9_.]{1,30}(?<!\.)$/i.test(audience.trim().replace(/^@/, ''))
  if (invalidAudience)
    result('Sending blocked', false, 'Correct INSTAGRAM_TEST_USERNAME. Use a single Instagram username.')
  else
    write(
      env.INSTAGRAM_LIVE_SENDS === 'true'
        ? audience
          ? 'Sending enabled for a test audience'
          : 'Sending enabled for all eligible accounts'
        : 'Sending disabled'
    )
  if (local) {
    result(
      'Local sending lock',
      env.INSTAGRAM_LIVE_SENDS !== 'true',
      'Recreate services through the local launcher.'
    )
    write('Local only. Meta cannot reach this address.')
  }
  if (external) {
    for (const [label, path] of Object.entries({
      'Redirect URI': '/api/v1/channels/oauth',
      'Webhook callback URL': hook,
      'Privacy policy URL': '/privacy',
      'Data deletion instructions URL': '/data-deletion',
    }))
      write(label + '  ' + base + path)
    const [publicStack, privacy, deletion, publicHook] = await Promise.all([
      json(base, '/api/v1/health').catch(() => ({})),
      get(base, '/privacy').catch(() => null),
      get(base, '/data-deletion').catch(() => null),
      post(base, hook).catch(() => null),
    ])
    result(
      'Public HTTPS endpoint',
      publicStack?.ok === true && publicStack?.database === true,
      'Check DNS, Caddy, ports 80 and 443, and access from outside your network.'
    )
    result(
      'Public webhook rejects unsigned requests',
      publicHook?.status === 403,
      'Route the webhook to Ownvero Chat, without an extra sign-in page.'
    )
    result(
      'Privacy page',
      privacy?.status === 200,
      'Set PRIVACY_OPERATOR and PRIVACY_EMAIL and recreate services.'
    )
    result(
      'Data deletion instructions',
      [301, 302, 303, 307, 308].includes(deletion?.status) &&
        ['/privacy#deletion', base + '/privacy#deletion'].includes(deletion.headers.get('location')),
      'Verify the public deletion instructions redirect to the privacy page.'
    )
    const fields = {
      INSTAGRAM_META_APP_ID: /^\d{1,40}$/,
      INSTAGRAM_META_CONFIG_ID: /^\d{1,40}$/,
      INSTAGRAM_META_APP_SECRET: /^.{16,}$/,
      INSTAGRAM_VERIFY_TOKEN: /^[A-Za-z0-9_-]{16,128}$/,
    }
    const missing = Object.entries(fields)
      .filter(([key, rule]) => !rule.test(env[key] || ''))
      .map(([key]) => key)
    result('Meta settings format', !missing.length, 'Check ' + missing.join(', ') + ' in .env.instagram.')
    if (docker && !missing.length) {
      // A correctly signed empty batch exercises the proxy and handler with
      // no recipients, comments, messages or raw tokens on the wire.
      const body = '{"object":"instagram","entry":[]}'
      const signature =
        'sha256=' + createHmac('sha256', env.INSTAGRAM_META_APP_SECRET).update(body).digest('hex')
      const response = await post(internal, hook, body, { 'x-hub-signature-256': signature }).catch(
        () => null
      )
      const accepted = response?.status === 200 ? await response.json().catch(() => null) : null
      result(
        'Signed empty webhook accepted internally',
        accepted?.ok === true,
        'Check the API configuration and ensure proxies preserve the raw request body.'
      )
    }
  }
  write('These checks do not contact Meta, verify App Review or deliver messages.')
  return ready
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!(await checkInstallation({ coreOnly: process.argv.includes('--core') }))) process.exitCode = 1
}
