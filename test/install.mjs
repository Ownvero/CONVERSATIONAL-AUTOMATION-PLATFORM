import pg from 'pg'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
const origin = 'http://localhost:3000',
  password = randomBytes(24).toString('hex')
const database = new URL(process.env.TEST_SETUP_URL)
if (!/^\/verify_[a-z0-9_]+$/.test(database.pathname))
  throw Error('Use a disposable verify_ database in a test cluster')
if (!/^[0-9a-f]{64}$/.test(process.env.RUNTIME_PASSWORD || ''))
  throw Error('Set RUNTIME_PASSWORD to the test cluster credential')
const check = new pg.Client({ connectionString: database.href })
await check.connect()
const objects = (
  await check.query("select 1 from information_schema.tables where table_schema='public' limit 1")
).rowCount
await check.end()
if (objects) throw Error('Choose a new empty test database')
Object.assign(process.env, {
  APP_ORIGIN: origin,
  PREVIEW: 'false',
  DATABASE_URL: database.href,
  ADMIN_PASSWORD: password,
  ADMIN_EMAIL: 'qa@example.test',
})
for (const task of ['migrate', 'setup', 'migrate', 'setup']) {
  const result = spawnSync('npm', ['run', task], { encoding: 'utf8' })
  console.log(result.stdout.trim().split('\n').at(-1))
  if (result.status) throw Error(result.stderr.slice(-200))
}
database.username = 'ownvero_server'
database.password = process.env.RUNTIME_PASSWORD
process.env.DATABASE_URL = database.href
const { buildAPI } = await import('../src/server/api.ts')
const { pool, tenant } = await import('../src/server/core.ts')
const { tick } = await import('../src/server/worker.ts')
const app = await buildAPI()
let cookie = ''
async function post(path, payload = {}, status = 200) {
  const result = await app.inject({
    method: 'POST',
    url: '/api/v1/' + path,
    headers: { 'x-ownvero': '1', origin, cookie },
    payload,
  })
  assert.equal(result.statusCode, status, path + ' ' + result.statusCode + ' ' + (result.json()?.error || ''))
  if (result.cookies.length) cookie = result.cookies[0].name + '=' + result.cookies[0].value
  return result.json()
}
try {
  await assert.rejects(pool.query('select * from contacts'))
  await post('auth/login', { demo: true }, 401)
  await post('auth/login', { email: 'qa@example.test', password })
  const first = await post('account/me')
  assert.equal(first.workspace.demo, false)
  assert.equal((await post('contacts/list')).count, 0)
  await post('contacts/add', { name: 'Casey', email: 'casey@example.test' })
  await post('team/add', {
    name: 'Agent',
    role: 'agent',
    email: 'agent@example.test',
    password: randomBytes(20).toString('hex'),
  })
  const other = await post('auth/workspace', { name: 'Second' })
  assert.notEqual(other.id, first.workspace.id)
  assert.equal((await post('contacts/list')).count, 0)
  await post('auth/switch', { id: first.workspace.id })
  assert.equal((await post('contacts/list')).count, 1)
  await post('dashboard/overview')
  const wid = first.workspace.id
  await tenant(wid, (c) => c.job('maintenance', {}, 'verify'))
  assert.equal(await tick(wid), true)
  const state = (await pool.query("select status from jobs where key='verify'")).rows[0]
  assert.equal(state.status, 'done')
  await post('auth/logout')
  console.log(
    'Passed blank production workspace, session, team provisioning, separation, runtime RLS, restricted worker claim and maintenance'
  )
} finally {
  await app.close()
  await pool.end()
}
