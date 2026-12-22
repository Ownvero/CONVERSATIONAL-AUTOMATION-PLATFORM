import Fastify from 'fastify'
import { preserveToken } from './channels.adapters'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { ZodError } from 'zod'
import { id, fail, type Action, PublicError, pool, seal, origin, preview } from './core'
import * as instagram from './instagram'
import { instagramHook } from './instagram-meta'
import * as auth from './auth'
import * as metrics from './metrics'
import * as engine from './engine'
import * as inbox from './inbox'
import * as crm from './crm'
import * as sales from './sales'
import * as channels from './channels'
import * as ai from './ai'
import * as integrations from './integrations'

export const actions: Record<string, Action> = {
  ...auth.actions,
  ...instagram.actions,
  ...metrics.actions,
  ...engine.actions,
  ...inbox.actions,
  ...crm.actions,
  ...sales.actions,
  ...channels.actions,
  ...ai.actions,
  ...integrations.actions,
}
export async function buildAPI({ realtime = true } = {}) {
  seal('startup test')
  const app = Fastify({
    logger: false,
    bodyLimit: 10 * 1024 * 1024,
    genReqId: () => id(),
    requestTimeout: 45000,
    routerOptions: { maxParamLength: 200 },
  })
  const rates = new Map<string, number>()
  const reset = setInterval(() => rates.clear(), 60000).unref()
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'X-Request-Id': req.id,
      'Cache-Control': 'private,no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    })
    const login = ['/api/v1/auth/login', '/api/v1/auth/accept'].includes(req.routeOptions.url || '')
    // Hosting edges name the caller differently. Only a header the edge always
    // overwrites is safe here, or callers could pick their own address.
    // Render's edge sets cf-connecting-ip and passes x-real-ip through unchecked.
    const header = (
      process.env.TRUSTED_IP_HEADER || (process.env.RENDER === 'true' ? 'cf-connecting-ip' : 'x-real-ip')
    ).toLowerCase()
    const ip = (process.env.TRUST_PROXY === '1' && req.headers[header]) || req.ip
    // Meta delivers every customer's events from a few shared addresses. Keep
    // signed callbacks out of the per-person budget so a busy post cannot
    // reject other customers' events or lock people out of the app.
    const callback = req.method === 'POST' && req.routeOptions.url === instagramHook
    const key = String(ip) + (login ? 'login' : callback ? 'callback' : '')
    const total = (rates.get(key) || 0) + 1
    rates.set(key, total)
    if (total > (login ? 15 : callback ? 12000 : 600)) fail('Slow down and retry in a minute.', 429)
  })
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser(
    ['application/json', 'application/x-www-form-urlencoded'],
    { parseAs: 'buffer' },
    (req, buf, done) => {
      ;(req as any).rawBody = buf
      try {
        const text = buf.toString()
        const body = req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')
          ? Object.fromEntries(new URLSearchParams(text))
          : JSON.parse(text || '{}', (k, v, ctx?: { source?: string }) => {
              if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw Error()
              return preserveToken(k, v, ctx)
            })
        done(null, body)
      } catch {
        done(new PublicError('Invalid request format.'))
      }
    }
  )
  app.setErrorHandler((error: any, req, reply) => {
    let code = 500,
      message = 'The operation could not be completed.'
    if (error instanceof PublicError) {
      code = error.status
      message = error.message
    } else if (error instanceof ZodError) {
      code = 400
      const first = error.issues[0]
      message = [first?.path.join('.'), first?.message].filter(Boolean).join(' · ').slice(0, 220)
    } else if (error.code === '23505') {
      code = 409
      message = 'That record already exists.'
    } else if (error.code === '22P02' || error.code === '23503') {
      code = 400
      message = 'Check the selected record and try again.'
    } else if (error.statusCode >= 400 && error.statusCode < 500) {
      code = error.statusCode
      message = code === 413 ? 'Request too large.' : 'Invalid request.'
    } else if (error.permanent || error.retry) {
      code = error.retry ? 503 : 400
      message = error.message
    }
    if (code >= 500)
      console.error(
        JSON.stringify({
          request: req.id,
          route: req.routeOptions.url,
          code,
          type: error.name,
          db: error.code,
          ...(process.env.DEBUG_LOCAL === '1' ? { detail: error.message, stack: error.stack } : {}),
        })
      )
    reply.code(code).send({
      error: message,
      requestId: req.id,
      ...(error instanceof auth.SessionChanged ? { sessionChanged: true } : {}),
    })
  })
  app.get('/api/v1/health', async () => {
    const [r] = (
      await pool.query(
        "select exists(select from heartbeats where name='worker' and last_at>now()-interval '90 seconds') worker"
      )
    ).rows
    return { ok: true, database: true, worker: r.worker }
  })
  auth.authRoutes(app)
  channels.routes(app)
  inbox.routes(app)
  crm.routes(app)
  sales.routes(app)
  app.post('/api/v1/:domain/:action', async (req) => {
    const { domain, action } = req.params as any
    const path = domain + '/' + action
    const target = actions[path]
    if (!target) fail('Unknown action.', 404)
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) fail('Provide a JSON object.')
    return auth.authenticated(
      req,
      target.role,
      async (c) => {
        const result = await target.run(c, req.body)
        if (!target.read) await c.emit('audit.' + path, { requestId: req.id })
        return result ?? { ok: true }
      },
      path
    )
  })
  const connections = new Map<string, Set<() => void>>()
  let db: pg.Client | undefined,
    closed = false
  async function listen() {
    if (closed) return
    const conn = new pg.Client({ connectionString: process.env.DATABASE_URL })
    db = conn
    conn.on('notification', (n) => connections.get(n.payload || '')?.forEach((send) => send()))
    conn.on('error', () => {})
    conn.once('end', () => {
      if (!closed) setTimeout(listen, 3000).unref()
    })
    try {
      await conn.connect()
      await conn.query('listen ownvero_events')
    } catch {
      await conn.end().catch(() => {})
    }
  }
  if (realtime) await listen()
  app.get('/api/v1/live', async (req, reply) => {
    const wid = await auth.authenticated(req, 'viewer', async (c) => c.wid)
    reply.hijack()
    const out = reply.raw
    out.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store,no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    })
    out.write('retry: 3000\n: connected\n\n')
    const clients = connections.get(wid) || new Set()
    connections.set(wid, clients)
    const send = () => out.write('data: refresh\n\n')
    clients.add(send)
    const interval = setInterval(async () => {
      try {
        if (wid !== (await auth.authenticated(req, 'viewer', async (c) => c.wid))) out.end()
        else out.write(': ping\n\n')
      } catch {
        out.end()
      }
    }, 20000)
    out.on('close', () => {
      clearInterval(interval)
      clients.delete(send)
      if (!clients.size) connections.delete(wid)
    })
  })
  app.addHook('onClose', async () => {
    closed = true
    clearInterval(reset)
    await db?.end()
  })
  return app
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!preview && !origin.startsWith('https:') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin))
    throw Error('Use HTTPS in production')
  const app = await buildAPI()
  await app.listen({ port: Number(process.env.API_PORT || 3101), host: process.env.API_HOST || '127.0.0.1' })
  console.log('Ownvero Chat API ready')
  for (const event of ['SIGTERM', 'SIGINT'])
    process.on(event, async () => {
      await app.close()
      await pool.end()
    })
}
