// Explicit public demonstration build only. The self-hosted application uses its
// normal internal API, PostgreSQL and long-running worker.
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import inject from 'light-my-request'
import { buildAPI, actions } from './api'
import { pool, origin, tenant, transaction, hash, id } from './core'
import { seed } from './sample'
import { tick } from './worker'

async function start() {
  if (process.env.NEXT_PUBLIC_OWNVERO_DEMO !== '1' || pool.options.port !== 1)
    throw Error('Hosted sandbox unavailable')
  const image = await readFile(join(process.cwd(), 'deploy/vercel/sample.tar.gz'))
  const db = await PGlite.create({ loadDataDir: new Blob([new Uint8Array(image)]) })
  const dir = await mkdtemp(join(tmpdir(), 'ownvero-'))
  const socket = new PGLiteSocketServer({ db, path: join(dir, '.s.PGSQL.5432') })
  await socket.start()
  pool.options.host = dir
  pool.options.port = 5432
  const app = await buildAPI({ realtime: false })
  await app.ready()
  return { app, socket }
}

let ready: ReturnType<typeof start> | undefined
const noStore = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const json = (body: object, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { ...noStore, ...headers } })
const secure = origin.startsWith('https:')
const cookieName = secure ? '__Host-ovsession' : 'ovsession'

// Each fresh browser gets its own workspace. No external database, master key,
// incoming provider events or third-party credentials are accepted in this mode.
async function workspace(token: string) {
  const digest = hash(token)
  const existing = (
    await pool.query('select workspace_id from sessions where id=$1 and expires_at>now()', [digest])
  ).rows[0]
  if (existing) return existing.workspace_id as string
  const info = await transaction(async (db) => {
    const first = (
      await db.query(
        `select w.id wid, m.user_id uid from workspaces w join members m on m.workspace_id=w.id
       where w.demo and not exists(select from sessions s where s.workspace_id=w.id)
       and not exists(select from events where workspace_id=w.id and topic='demo.claimed')
       and w.created_at>now()-interval '12 hours' limit 1`
      )
    ).rows[0]
    if (first) return { ...first, fresh: false }
    const size = Number((await db.query('select count(*) n from workspaces')).rows[0].n)
    // Rotate the oldest disposable sample instead of accumulating visitor data.
    if (size >= 24) {
      const oldest = (
        await db.query(
          'select w.id, m.user_id from workspaces w join members m on w.id=m.workspace_id where w.demo order by w.created_at limit 1'
        )
      ).rows[0]
      if (!oldest) throw Error('Expected temporary data')
      await db.query('delete from workspaces where id=$1 and demo', [oldest.id])
      await db.query("delete from users where id=$1 and email like '%@ownvero.invalid'", [oldest.user_id])
    }
    const uid = id(),
      wid = id()
    await db.query("insert into users(id,name,email,password) values($1,'Alex Morgan',$2,'disabled')", [
      uid,
      uid + '@ownvero.invalid',
    ])
    await db.query("insert into workspaces(id,name,demo) values($1,'Forma Studio',true)", [wid])
    await db.query("insert into members(user_id,workspace_id,role) values($1,$2,'owner')", [uid, wid])
    return { wid, uid, fresh: true }
  })
  await tenant(info.wid, async (c) => {
    if (!c.demo) throw Error('Expected a sample workspace')
    if (info.fresh) await seed(c, true)
    await c.emit('demo.claimed')
  })
  await pool.query(
    "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '3 hours')",
    [digest, info.uid, info.wid]
  )
  return info.wid as string
}

// A single embedded Postgres connection has one transaction context. Serialize
// dispatch and isolate user state using the normal tenant roles and session checks.
let previous = Promise.resolve()
function serial<T>(fn: () => Promise<T>) {
  const run = previous.then(fn)
  previous = run.then(
    () => {},
    () => {}
  )
  return run
}

export async function hostedRequest(req: Request) {
  const url = new URL(req.url)
  const path = url.pathname.slice('/api/v1/'.length)
  const post = req.method === 'POST'
  const form = /^(forms|widget|files)\/([a-f0-9-]{36})\//.exec(path)
  if (
    req.headers.has('authorization') ||
    !url.pathname.startsWith('/api/v1/') ||
    !['GET', 'POST'].includes(req.method)
  )
    return json({ error: 'Unavailable in the demo.' }, 403)
  if (
    !form &&
    post &&
    (req.headers.get('origin') !== origin ||
      req.headers.get('x-ownvero') !== '1' ||
      req.headers.get('sec-fetch-site') === 'cross-site')
  )
    return json({ error: 'Invalid request origin.' }, 403)
  if (path === 'auth/config' && !post) return json({ preview: true })
  if (path === 'auth/login' && post) {
    if ((await req.json().catch(() => null))?.demo !== true) return json({ error: 'Demo login only.' }, 403)
    const key = randomBytes(32).toString('base64url')
    return json({ ok: true }, 200, {
      'Set-Cookie':
        cookieName +
        '=' +
        key +
        '; HttpOnly; Path=/; SameSite=Lax; Max-Age=10800' +
        (secure ? '; Secure' : ''),
    })
  }
  const token = (req.headers.get('cookie') || '')
    .split(/;\s*/)
    .find((s) => s.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1)
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
    return json({ error: 'Open the sample workspace in this browser first.' }, 401)
  if (
    (!form && (!post || (!Object.hasOwn(actions, path) && path !== 'auth/logout'))) ||
    [
      'integrations/key',
      'integrations/add',
      'team/add',
      'channels/connect',
      'channels/oauth',
      'ai/configure',
    ].includes(path)
  )
    return json({ error: 'Live accounts and credentials are disabled in this temporary demo.' }, 403)
  const data = post ? Buffer.from(await req.arrayBuffer()) : undefined
  if (data && data.byteLength > 1_500_000) return json({ error: 'Please use a smaller sample.' }, 413)
  try {
    return await serial(async () => {
      const { app } = await (ready ??= start())
      const wid = await workspace(token)
      if (form && form[2] !== wid) return json({ error: 'Form unavailable in this demo session.' }, 404)
      const headers: Record<string, string> = {}
      for (const name of ['content-type', 'origin', 'referer', 'cookie', 'x-ownvero', 'sec-fetch-site']) {
        const value = req.headers.get(name)
        if (value) headers[name] = value
      }
      // Bundle the request adapter so the Node runtime never requires an ESM-only cookie module.
      const response = await inject(app.routing, {
        method: post ? 'POST' : 'GET',
        url: url.pathname + url.search,
        headers,
        remoteAddress: hash(token).slice(0, 24),
        payload: data,
      })
      const outgoing = new Headers(noStore)
      for (const [key, val] of Object.entries(response.headers)) {
        if (
          val === undefined ||
          ['content-length', 'connection', 'transfer-encoding', 'date', 'keep-alive'].includes(key)
        )
          continue
        for (const v of Array.isArray(val) ? val : [val]) outgoing.append(key, String(v))
      }
      if (
        response.statusCode < 400 &&
        (path === 'dashboard/feed' || (post && !actions[path]?.read && path !== 'auth/logout'))
      ) {
        const limit = Date.now() + 1200
        for (let i = 0; i < 8 && Date.now() < limit; i++) if (!(await tick(wid))) break
      }
      return new Response(response.statusCode === 204 ? null : new Uint8Array(response.rawPayload), {
        status: response.statusCode,
        headers: outgoing,
      })
    })
  } catch (err: any) {
    console.error(
      'Sample workspace startup or request failure',
      err?.name,
      err?.code,
      err?.stack?.split('\n')[1]
    )
    return json({ error: 'The sample workspace could not load. Retry in a moment.' }, 503)
  }
}
