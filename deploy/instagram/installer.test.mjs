// Run with node --test deploy/instagram/installer.test.mjs. The real Compose
// CLI is only invoked to render config. No daemon, image builds or live traffic.
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync, mkdtempSync, cpSync, statSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { randomBytes, createHmac } from 'node:crypto'
import { checkInstallation } from '../../scripts/check-instagram.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ownvero-install-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const file of [
    'compose.yaml',
    'install.sh',
    'deploy/instagram',
    'deploy/backup.sh',
    'deploy/restore.sh',
  ])
    cpSync(new URL('../../' + file, import.meta.url), join(dir, file), { recursive: true })
  const settings = join(dir, '.env.instagram')
  const run = (args, env = {}) =>
    spawnSync(args[0].startsWith('deploy/') && !args[0].includes('instagram') ? 'bash' : 'sh', args, {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, ...env },
    })
  return { dir, settings, run }
}
test('Invalid owner email or hostname leaves a clean directory', (t) => {
  const { run, settings } = fixture(t)
  for (const [email, host] of [
    ['a..b@example.com', 'localhost'],
    ['test@@example.com', 'localhost'],
    ['owner@example.com', 'bad host'],
    ['owner@example.com', 'https://chat.example.com'],
  ]) {
    assert.notEqual(run(['deploy/instagram/init.sh', email, host]).status, 0)
    assert(!existsSync(settings))
  }
})

test('Interrupted build resumes without regenerating credentials or rebuilding on a health check', (t) => {
  const { dir, settings, run } = fixture(t)
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh
case "$*" in
  "compose up --help") echo --wait-timeout;;
  "volume inspect "*) test -n "$EXISTING";;
  *"build migrate") echo build >> steps; test -z "$INTERRUPT";;
  *"up -d "*) echo up >> steps;;
  *"exec -T api node scripts/check-instagram.mjs"*) echo check >> steps;;
esac
`,
    { mode: 0o700 }
  )
  const env = { PATH: dir + ':' + process.env.PATH }
  const start = ['install.sh', 'local', 'operator@example.org']
  assert.notEqual(run(['install.sh', 'resume'], env).status, 0)
  assert.notEqual(run(start, { ...env, EXISTING: '1' }).status, 0)
  assert(!existsSync(settings))
  const failed = run(start, { ...env, INTERRUPT: '1' })
  assert.notEqual(failed.status, 0)
  assert.match(failed.stderr, /install.sh resume/)
  assert.equal(statSync(settings).mode & 0o777, 0o600)
  const first = readFileSync(settings, 'utf8')
  assert.notEqual(run(start, env).status, 0)
  const resumed = run(['install.sh', 'resume'], env)
  assert.equal(resumed.status, 0)
  assert.equal(run(['install.sh', 'check'], env).status, 0)
  assert.deepEqual(readFileSync(join(dir, 'steps'), 'utf8').trim().split('\n'), [
    'build',
    'build',
    'up',
    'check',
    'check',
  ])
  assert(first === readFileSync(settings, 'utf8'))
  for (const secret of first.match(/[a-f0-9]{64}/g))
    assert(!(failed.stdout + failed.stderr + resumed.stdout + resumed.stderr).includes(secret))
})

const composeAvailable = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0
for (const local of [true, false])
  test(
    (local ? 'Laptop' : 'HTTPS') + ' uses the right project and excludes unrelated credentials',
    { skip: !composeAvailable },
    (t) => {
      const { run, settings } = fixture(t)
      assert.equal(
        run(['deploy/instagram/init.sh', 'owner@example.org', local ? 'localhost' : 'chat.example.com'])
          .status,
        0
      )
      const initial = readFileSync(settings, 'utf8')
      writeFileSync(
        settings,
        initial
          .replace('INSTAGRAM_LIVE_SENDS=false', local ? 'INSTAGRAM_LIVE_SENDS=true' : '')
          .replaceAll('\n', '\r\n')
      )
      const render = () =>
        run(['deploy/instagram/compose.sh', 'config', '--format', 'json'], {
          INSTAGRAM_LIVE_SENDS: 'true',
          PREVIEW: 'true',
          META_APP_SECRET: 'unrelated',
          APP_ORIGIN: 'http://other.invalid',
        })
      const cfg = render()
      assert.equal(cfg.status, 0)
      const { services: s, name, volumes } = JSON.parse(cfg.stdout)
      assert.equal(name, local ? 'ownvero-instagram-local' : 'ownvero-instagram')
      assert.equal(volumes.records.name, name + '_records')
      assert.equal(Boolean(s.edge), !local)
      assert.equal(s.web.ports[0].host_ip, '127.0.0.1')
      assert(!s.db.ports && s.db.healthcheck.test.includes('127.0.0.1'))
      assert(!Object.keys(s.migrate.environment).some((k) => k.startsWith('INSTAGRAM_')))
      for (const svc of [s.api, s.worker]) {
        const env = svc.environment
        assert.equal(env.PREVIEW, 'false')
        assert(!env.META_APP_SECRET)
        assert(env.INSTAGRAM_LIVE_SENDS !== 'true')
        assert(env.DATABASE_URL.endsWith('/' + s.db.environment.POSTGRES_DB))
        assert.equal(env.APP_ORIGIN, local ? 'http://localhost:3700' : 'https://chat.example.com')
      }
      writeFileSync(settings, initial.replace(/^SITE_HOST=.*$/m, 'SITE_HOST=wrong.example.com'))
      assert.notEqual(render().status, 0)
    }
  )

test('Diagnostics separate server health, worker failure, app configuration and unapproved sends', async () => {
  const appSecret = randomBytes(24).toString('hex'),
    verify = randomBytes(24).toString('hex')
  const env = {
    APP_ORIGIN: 'https://chat.example.com',
    API_HOST: '0.0.0.0',
    INSTAGRAM_LOGIN: 'unified',
    INSTAGRAM_META_APP_ID: '123456',
    INSTAGRAM_META_CONFIG_ID: '890',
    INSTAGRAM_META_APP_SECRET: appSecret,
    INSTAGRAM_VERIFY_TOKEN: verify,
  }
  const log = []
  let worker = true,
    signed = 0,
    publicCalls = 0,
    unexpected = false
  const request = async (url, opts) => {
    const { origin, pathname } = new URL(url)
    if (origin === env.APP_ORIGIN) publicCalls++
    else if (origin !== 'http://web:3000') unexpected = true
    const wire = url + JSON.stringify(opts)
    if (wire.includes(appSecret) || wire.includes(verify)) unexpected = true
    if (pathname === '/api/v1/health') return Response.json({ ok: true, database: true, worker })
    if (pathname === '/api/v1/auth/config') return Response.json({ preview: false })
    if (pathname === '/api/v1/inbox/list') return new Response('', { status: 401 })
    if (pathname === '/privacy') return new Response('policy')
    if (pathname === '/data-deletion')
      return new Response(null, { status: 307, headers: { location: '/privacy#deletion' } })
    if (pathname === '/api/v1/instagram/webhook') {
      const sig = opts.headers['x-hub-signature-256']
      if (!sig) return new Response(null, { status: 403 })
      signed++
      if (
        origin !== 'http://web:3000' ||
        JSON.parse(opts.body).entry.length ||
        sig !== 'sha256=' + createHmac('sha256', appSecret).update(opts.body).digest('hex')
      )
        unexpected = true
      return Response.json({ ok: true })
    }
    unexpected = true
  }
  const run = (coreOnly = false) =>
    checkInstallation({ env, coreOnly, request, write: (line) => log.push(line) })
  assert(await run(true))
  assert.equal(publicCalls, 0)
  assert(await run())
  assert.equal(signed, 1)
  worker = false
  assert(!(await run()))
  assert(log.some((line) => line.startsWith('FIX  Worker heartbeat')))
  worker = true
  env.INSTAGRAM_TEST_USERNAME = 'invalid tester'
  assert(!(await run()))
  env.INSTAGRAM_TEST_USERNAME = ''
  env.INSTAGRAM_META_APP_ID = ''
  assert(!(await run()))
  assert(log.some((line) => line.includes('INSTAGRAM_META_APP_ID')))
  assert(!unexpected && !log.some((line) => line.includes(verify) || line.includes(appSecret)))
})

test('Backup follows the recovered database and restore verifies the selected dump before creating a database', (t) => {
  const { dir, run, settings } = fixture(t)
  assert.equal(run(['deploy/instagram/init.sh', 'admin@example.com', 'localhost']).status, 0)
  writeFileSync(settings, readFileSync(settings, 'utf8').replace('DB_NAME=ownvero', 'DB_NAME=restore_active'))
  const key = join(dir, 'passphrase')
  writeFileSync(key, randomBytes(24).toString('hex'))
  // Use harmless fixtures in place of pg_dump, pg_restore and encryption.
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh
case "$*" in
  *"pg_dump -U ownvero -Fc restore_active") echo fixture;;
  *"createdb -U ownvero restore_new") echo created >> trace;;
  *"pg_restore "*" -d restore_new") grep -qx fixture;;
  *"psql "*) echo inspected >> trace;;
  *) exit 1;;
esac
`,
    { mode: 0o700 }
  )
  writeFileSync(
    join(dir, 'gpg'),
    `#!/bin/sh
for last do :; done
case "$*" in
  *" --symmetric "*) cat > "$last";;
  *" --decrypt "*) cat "$last";;
  *) exit 1;;
esac
`,
    { mode: 0o700 }
  )
  const env = { PATH: dir + ':' + process.env.PATH, OWNVERO_BACKUP_KEY_FILE: key, OWNVERO_INSTAGRAM: '1' }
  const backup = run(['deploy/backup.sh'], env)
  assert.equal(backup.status, 0)
  const path = join(dir, backup.stdout.trim())
  assert.equal(statSync(path).mode & 0o777, 0o600)
  const moved = join(dir, 'moved.dump.gpg')
  cpSync(path + '.sha256', moved + '.sha256')
  writeFileSync(moved, 'tampered')
  const restore = (db = 'restore_new') => run(['deploy/restore.sh', moved, db], env)
  assert.notEqual(restore().status, 0)
  assert(!existsSync(join(dir, 'trace')))
  cpSync(path, moved)
  assert.notEqual(restore('ownvero').status, 0)
  assert.equal(restore().status, 0)
  assert.equal(readFileSync(join(dir, 'trace'), 'utf8'), 'created\ninspected\n')
})
