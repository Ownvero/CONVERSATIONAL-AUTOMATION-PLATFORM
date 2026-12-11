// Run inside the live API container. Never print credentials or dump HTTP responses.
const base = new URL(process.env.APP_ORIGIN).origin
const local = base === 'http://localhost:3700'
const hook = '/api/v1/instagram/webhook'
if (
  process.env.PREVIEW === 'true' ||
  process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1' ||
  process.env.INSTAGRAM_LOGIN !== 'unified'
)
  throw Error('Select the live Instagram installation.')
for (const [label, path] of Object.entries({
  'Sign in': '/',
  'Redirect URI': '/api/v1/channels/oauth',
  'Webhook callback URL': hook,
  'Privacy policy URL': '/privacy',
  'Data deletion instructions URL': '/data-deletion',
}))
  console.log(label + '  ' + base + path)

const checks = {
  'Database and worker': async () => {
    const v = await (await get('/api/v1/health')).json()
    return v.ok && v.database && v.worker
  },
  'Demo login disabled': async () => (await (await get('/api/v1/auth/config')).json()).preview === false,
  'Unauthenticated Inbox blocked': async () => (await post('/api/v1/inbox/list')).status === 401,
  'Privacy page available': async () => (await get('/privacy')).status === 200,
  'Data deletion instructions available': async () =>
    (await get('/data-deletion')).headers.get('location') === '/privacy#deletion',
  'Unsigned webhook rejected': async () => (await post(hook)).status === 403,
  'Meta settings provided': async () =>
    [
      'INSTAGRAM_META_APP_ID',
      'INSTAGRAM_META_CONFIG_ID',
      'INSTAGRAM_META_APP_SECRET',
      'INSTAGRAM_VERIFY_TOKEN',
    ].every((k) => !!process.env[k]),
  'Public HTTPS address': async () =>
    base.startsWith('https://') && !/localhost|\.test$|\.invalid$/.test(base),
}
if (local) {
  for (const check of [
    'Public HTTPS address',
    'Meta settings provided',
    'Privacy page available',
    'Data deletion instructions available',
  ])
    delete checks[check]
  console.log('Local only. The displayed addresses cannot receive Meta events.')
}
function get(path, options = {}) {
  const target = local && process.env.API_HOST === '0.0.0.0' ? 'http://web:3000' : base
  return fetch(target + path, { ...options, redirect: 'manual', signal: AbortSignal.timeout(12000) })
}
function post(path) {
  return get(path, {
    method: 'POST',
    body: '{}',
    headers: { 'content-type': 'application/json', origin: base, 'x-ownvero': '1' },
  })
}
for (const [label, check] of Object.entries(checks)) {
  const result = await check().catch(() => false)
  console.log((result ? 'OK   ' : 'FIX  ') + label)
  if (!result) process.exitCode = 1
}
console.log(process.env.INSTAGRAM_LIVE_SENDS === 'true' ? 'Sending enabled' : 'Sending disabled')
console.log('These checks do not log in to Meta or send messages.')
