import 'dotenv/config'
import pg from 'pg'
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto'
export const roles = ['viewer', 'agent', 'editor', 'admin', 'owner'] as const
export type Role = (typeof roles)[number]
export type Ctx = {
  wid: string
  uid: string
  apiKey?: boolean
  role: Role
  demo: boolean
  q: <T = any>(sql: string, params?: any[]) => Promise<T[]>
  emit: (topic: string, payload?: any) => Promise<void>
  job: (kind: string, payload: any, key: string, at?: Date) => Promise<void>
}
export type Action = { role: Role; read?: boolean; run: (c: Ctx, b: any) => Promise<any> }
const hosted = process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1'
// The Vercel demonstration runs with an isolated, in-memory Postgres server.
// Block access to external databases even if the hosting project has shared variables.
export const pool = new pg.Pool({
  connectionString: hosted ? undefined : process.env.DATABASE_URL,
  ...(hosted ? { host: '127.0.0.1', port: 1, user: 'postgres', database: 'postgres', ssl: false } : {}),
  max: hosted ? 1 : 24,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 3000,
  allowExitOnIdle: true,
})
pool.on('error', () => console.error('Database connection interrupted'))
export const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:3000').origin
export const preview = hosted || process.env.PREVIEW === 'true'
const demoKey = hosted ? randomBytes(32) : undefined
export const id = () => randomUUID()
export class PublicError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
  }
}
export function fail(message: string, status = 400): never {
  throw new PublicError(message, status)
}
export const hash = (v: string) => createHash('sha256').update(v).digest('hex')
function key() {
  if (demoKey) return demoKey
  if (!/^[0-9a-f]{64}$/i.test(process.env.MASTER_KEY || '')) throw new Error('Require 32-byte hex MASTER_KEY')
  return Buffer.from(process.env.MASTER_KEY!, 'hex')
}
function previousKey(): Buffer | null {
  if (demoKey) return null
  const prev = process.env.MASTER_KEY_PREVIOUS || ''
  if (!prev) return null
  if (!/^[0-9a-f]{64}$/i.test(prev)) throw new Error('Require 32-byte hex MASTER_KEY_PREVIOUS')
  return Buffer.from(prev, 'hex')
}
function decryptWith(v: string, k: Buffer) {
  const b = Buffer.from(v, 'base64url'),
    cipher = createDecipheriv('aes-256-gcm', k, b.subarray(0, 12), { authTagLength: 16 })
  cipher.setAuthTag(b.subarray(-16))
  return Buffer.concat([cipher.update(b.subarray(12, -16)), cipher.final()]).toString()
}
export function seal(v: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key(), iv)
  return Buffer.concat([iv, cipher.update(v, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString(
    'base64url'
  )
}
export function unseal(v: string) {
  try {
    return decryptWith(v, key())
  } catch (err) {
    const prev = previousKey()
    if (!prev) throw err
    return decryptWith(v, prev)
  }
}
export async function password(v: string, salt = randomBytes(16).toString('hex')) {
  const buf = await new Promise<Buffer>((resolve, reject) =>
    scrypt(v, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 ** 2 }, (err, buf) =>
      err ? reject(err) : resolve(buf)
    )
  )
  return salt + '.' + buf.toString('hex')
}
export async function checkPassword(v: string, saved: string) {
  const computed = await password(v, saved?.split('.')[0] || undefined)
  return (
    !!saved && saved.length === computed.length && timingSafeEqual(Buffer.from(computed), Buffer.from(saved))
  )
}
export async function transaction<T>(fn: (db: pg.PoolClient) => Promise<T>) {
  const db = await pool.connect()
  // pg-pool handles idle socket errors only. A database restart while a
  // checked-out client awaits another service can emit an unhandled error
  // between queries. Wait for the callback to settle before destroying the
  // client. Never repeat a callback or infer whether a commit reached WAL.
  let interrupted = false
  const disconnect = () => {
    interrupted = true
  }
  db.on('error', disconnect)
  try {
    await db.query(
      "begin; set local statement_timeout='30s'; set local idle_in_transaction_session_timeout='90s'; set local lock_timeout='8s'"
    )
    const result = await fn(db)
    if (!interrupted) await db.query('commit')
    if (interrupted) throw new Error('Database connection interrupted')
    return result
  } catch (e) {
    if (!interrupted) await db.query('rollback').catch(() => {})
    if (interrupted)
      throw Object.assign(new Error('Database connection interrupted during transaction'), { code: '08006' })
    throw e
  } finally {
    db.off('error', disconnect)
    db.release(interrupted)
  }
}
export async function tenant<T>(wid: string, fn: (c: Ctx) => Promise<T>): Promise<T> {
  if (!/^[a-f0-9-]{36}$/i.test(wid)) fail('Unknown workspace', 404)
  return transaction(async (db) => {
    await db.query("select set_config('app.wid',$1,true)", [wid])
    await db.query('set local role ownvero_tenant')
    const q = async <T = any>(sql: string, params?: any[]): Promise<T[]> => (await db.query(sql, params)).rows
    const [workspace] = await q('select demo from workspaces where id=$1', [wid])
    if (!workspace) fail('Unknown workspace', 404)
    const c: Ctx = {
      wid,
      uid: '',
      role: 'owner',
      demo: workspace.demo,
      q,
      async job(kind, payload, key, at = new Date()) {
        await q(
          'insert into jobs(kind,payload,key,due_at) values($1,$2,$3,$4) on conflict(workspace_id,key) do nothing',
          [kind, JSON.stringify(payload), key, at]
        )
      },
      async emit(topic, payload = {}) {
        const [event] = await q('insert into events(topic,payload,user_id) values($1,$2,$3) returning id', [
          topic,
          JSON.stringify(payload),
          c.uid || null,
        ])
        await q("select pg_notify('ownvero_events',$1)", [wid])
        if (!c.demo && !topic.startsWith('audit.') && !topic.startsWith('outbox.')) {
          await q(
            `insert into jobs(kind,payload,key)
      select 'integration',jsonb_build_object('eventId',$1::uuid,'integrationId',id),concat('export:',id,':',$1::uuid)
      from integrations where kind='webhook'
        or (kind='ownvero-crm-suppression' and $2::text='email.unsubscribed')
        or (kind='ownvero_rank' and $2::text in ('contact.created','conversion.created'))
        or (kind='ownvero-crm-hook' and $2::text in ('contact.created','contact.changed')) or (kind='ownvero_crm' and $2::text in ('conversion.created','contact.created','campaign.sent','message.received','flow.completed'))
      on conflict do nothing`,
            [event.id, topic]
          )
        }
      },
    }
    return fn(c)
  })
}
