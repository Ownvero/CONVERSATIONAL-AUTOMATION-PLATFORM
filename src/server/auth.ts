import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
  PublicError,
  type Role,
  type Ctx,
  type Action,
  roles,
  pool,
  tenant,
  transaction,
  hash,
  password,
  checkPassword,
  fail,
  origin,
  preview,
} from './core'
const secure = origin.startsWith('https:')
const cookieName = secure ? '__Host-ovsession' : 'ovsession'
function cookie(req: FastifyRequest) {
  return hash(
    (req.headers.cookie || '')
      .split(/;\s*/)
      .find((s) => s.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1) || ''
  )
}
function setCookie(reply: FastifyReply, token: string) {
  reply.header(
    'Set-Cookie',
    cookieName +
      '=' +
      token +
      '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' +
      (token ? 43200 : 0) +
      (secure ? '; Secure' : '')
  )
}
export function checkOrigin(req: FastifyRequest) {
  if (req.headers.authorization?.startsWith('Bearer ')) return
  if (
    req.headers['x-ownvero'] !== '1' ||
    req.headers['sec-fetch-site'] === 'cross-site' ||
    (req.headers.origin !== origin &&
      !(preview && /^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(req.headers.origin || '')))
  )
    fail('Invalid request origin.', 403)
}
export class SessionChanged extends PublicError {
  constructor() {
    super('The active account or workspace changed. Reload to continue.', 409)
  }
}

async function identity(req: FastifyRequest) {
  const bearer = req.headers.authorization?.startsWith('Bearer ')
  const result = await pool.query(
    bearer
      ? `select k.user_id,k.workspace_id,k.scopes,m.role from api_keys k join members m using(workspace_id,user_id) where digest=$1`
      : `select s.user_id,s.workspace_id,null as scopes,m.role from sessions s join members m using(workspace_id,user_id) where s.id=$1 and expires_at>now()`,
    [bearer ? hash(req.headers.authorization!.slice(7)) : cookie(req)]
  )
  if (!result.rowCount) fail('Sign in to continue.', 401)
  const identity = result.rows[0]
  // Cookies are shared across tabs. Never apply an action from an old screen
  // to the new workspace, even when the user owns both.
  const workspace = req.headers['x-ownvero-workspace']
  const user = req.headers['x-ownvero-user']
  if (
    (workspace !== undefined && workspace !== identity.workspace_id) ||
    (user !== undefined && user !== identity.user_id)
  )
    throw new SessionChanged()
  return identity
}
export async function authenticated<T>(
  req: FastifyRequest,
  min: Role,
  fn: (c: Ctx) => Promise<T>,
  path?: string
): Promise<T> {
  if (req.method !== 'GET') checkOrigin(req)
  const auth = await identity(req)
  if (!roles.includes(auth.role) || roles.indexOf(auth.role) < roles.indexOf(min))
    fail('Your role does not allow that action.', 403)
  if (auth.scopes && (!path || !auth.scopes.includes(path))) fail('This key does not cover that action.', 403)
  return tenant(auth.workspace_id, async (c) => {
    c.uid = auth.user_id
    c.role = auth.role
    return fn(c)
  })
}
const email = z.string().trim().toLowerCase().email().max(254)
const strong = z.string().min(12).max(256)
const name = z.string().trim().min(1).max(80)
export const actions: Record<string, Action> = {
  'account/me': {
    role: 'viewer',
    read: true,
    run: async (c) => {
      const [user] = await c.q('select id,name,email from users where id=$1', [c.uid])
      const [workspace] = await c.q('select id,name,settings,demo from workspaces where id=$1', [c.wid])
      const { rows: workspaces } = c.demo
        ? { rows: [{ ...workspace, role: c.role }] }
        : await pool.query(
            'select w.id,w.name,w.demo,m.role from members m join workspaces w on w.id=m.workspace_id where user_id=$1 order by w.name',
            [c.uid]
          )
      return { user: { ...user, role: c.role }, workspace, workspaces, preview, origin }
    },
  },
  'team/list': {
    role: 'viewer',
    read: true,
    run: (c) =>
      c.q(
        'select u.name,u.id,m.role,m.team,m.available from members m join users u on u.id=m.user_id where m.workspace_id=$1 order by u.name',
        [c.wid]
      ),
  },
  'team/invite': {
    role: 'owner',
    run: async (c, b) => {
      if (c.demo || preview) fail('Invitations are available on live installations only.', 403)
      const p = z
        .object({
          email,
          name,
          role: z.enum(['admin', 'editor', 'agent', 'viewer']),
          team: z.string().max(50).default(''),
        })
        .parse(b)
      const invite = randomBytes(32).toString('base64url')
      if ((await pool.query('select id from users where email=$1', [p.email])).rowCount)
        fail('This user already has a login. Choose Add member and leave the password blank.')
      await c.q(
        `insert into workspace_invites(invited_by,digest,email,name,role,team) values($1,$2,$3,$4,$5,$6)
        on conflict(workspace_id,email) do update set digest=excluded.digest,invited_by=excluded.invited_by,role=excluded.role,
        name=excluded.name,team=excluded.team,expires_at=excluded.expires_at`,
        [c.uid, hash(invite), p.email, p.name, p.role, p.team]
      )
      return { url: origin + '/#invite/' + invite }
    },
  },
  'team/add': {
    role: 'admin',
    run: async (c, b) => {
      if (c.demo) fail('Member invitations are available in a live workspace.')
      const s = z
        .object({
          email,
          name,
          password: strong.optional(),
          role: z.enum(['viewer', 'agent', 'editor', 'admin']),
          team: z.string().max(50).default(''),
        })
        .parse(b)
      if (c.role !== 'owner' && s.role === 'admin') fail('Only owners can appoint administrators.', 403)
      let [person] = (await pool.query('select id from users where email=$1', [s.email])).rows
      if (!person) {
        if (!s.password) fail('Set an initial password of at least 12 characters for this new user.')
        ;[person] = (
          await pool.query('insert into users(name,email,password) values($1,$2,$3) returning id', [
            s.name,
            s.email,
            await password(s.password),
          ])
        ).rows
      }
      await c.q('insert into members(user_id,role,team) values($1,$2,$3)', [person.id, s.role, s.team])
      return { id: person.id }
    },
  },
  'team/change': {
    role: 'admin',
    run: async (c, b) => {
      const s = z
        .object({
          id: z.uuid(),
          role: z.enum(['admin', 'viewer', 'agent', 'editor', 'remove']),
          team: z.string().max(50).default(''),
        })
        .parse(b)
      const [m] = await c.q('select role from members where workspace_id=$1 and user_id=$2 for update', [
        c.wid,
        s.id,
      ])
      if (
        !m ||
        m.role === 'owner' ||
        s.id === c.uid ||
        (c.role !== 'owner' && [m.role, s.role].includes('admin'))
      )
        fail('Cannot change this membership.', 403)
      if (s.role === 'remove') {
        await c.q('delete from api_keys where user_id=$1', [s.id])
        await c.q('delete from members where user_id=$1', [s.id])
        await c.q('update conversations set assignee_id=null where assignee_id=$1', [s.id])
      } else await c.q('update members set role=$2,team=$3 where user_id=$1', [s.id, s.role, s.team])
      return { ok: true }
    },
  },
  'account/settings': {
    role: 'admin',
    run: async (c, b) => {
      const s = z.object({ name, retention: z.int().min(0).max(3650) }).parse(b)
      await c.q('update workspaces set name=$1,settings=settings||$2::jsonb where id=$3', [
        s.name,
        { retention: s.retention },
        c.wid,
      ])
      return { ok: true }
    },
  },
  'account/audit': {
    role: 'admin',
    read: true,
    run: (c) =>
      c.q(
        "select e.id,e.topic,e.created_at,u.name from events e left join users u on u.id=e.user_id where e.topic like 'audit.%' order by e.created_at desc limit 80"
      ),
  },
}
export function authRoutes(app: FastifyInstance) {
  app.post('/api/v1/auth/accept', async (req, reply) => {
    checkOrigin(req)
    if (preview || req.headers.authorization) fail('Open this invitation in a live workspace.', 403)
    const p = z
      .object({ email, password: strong, invite: z.string().regex(/^[a-zA-Z0-9_-]{43}$/) })
      .parse(req.body)
    const session = randomBytes(32).toString('base64url')
    await transaction(async (db) => {
      const digest = hash(p.invite)
      await db.query("select set_config('app.invite',$1,true)", [digest])
      const [invitation] = (
        await db.query(
          `delete from workspace_invites i using workspaces w,members m
        where i.digest=$1 and i.email=$2 and i.expires_at>now() and w.id=i.workspace_id and not w.demo
        and m.workspace_id=w.id and m.user_id=i.invited_by and m.role='owner' returning i.*`,
          [digest, p.email]
        )
      ).rows
      if (!invitation) fail('This invitation has expired, was used or is for another email address.', 403)
      const [newUser] = (
        await db.query('insert into users(name,email,password) values($1,$2,$3) returning id', [
          invitation.name,
          p.email,
          await password(p.password),
        ])
      ).rows
      await db.query('insert into members(workspace_id,user_id,role,team) values($1,$2,$3,$4)', [
        invitation.workspace_id,
        newUser.id,
        invitation.role,
        invitation.team,
      ])
      await db.query(
        "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '12 hours')",
        [hash(session), newUser.id, invitation.workspace_id]
      )
    })
    setCookie(reply, session)
    return { ok: true }
  })
  app.post('/api/v1/auth/login', async (req, reply) => {
    checkOrigin(req)
    const input = z
      .object({
        email: email.optional(),
        password: z.string().max(256).optional(),
        demo: z.boolean().optional(),
      })
      .parse(req.body)
    const demo = preview && input.demo === true
    const result = await pool.query(
      `select u.id,u.password,m.workspace_id from users u join members m on m.user_id=u.id join workspaces w on w.id=m.workspace_id where u.email=$1 and (not $2 or w.demo) order by w.demo,w.created_at limit 1`,
      [demo ? 'preview@ownvero.invalid' : input.email || '', demo]
    )
    const account = result.rows[0]
    if (!demo && !(await checkPassword(input.password || '', account?.password)))
      fail('Check your email and password.', 401)
    if (!account) fail('No sample workspace is available.', 404)
    const token = randomBytes(32).toString('base64url')
    await pool.query(
      "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '12 hours')",
      [hash(token), account.id, account.workspace_id]
    )
    await tenant(account.workspace_id, async (c) => {
      c.uid = account.id
      await c.emit('audit.login')
    })
    setCookie(reply, token)
    return { ok: true }
  })
  app.get('/api/v1/auth/config', async () => ({ preview }))
  app.post('/api/v1/auth/logout', async (req, reply) => {
    checkOrigin(req)
    if (req.headers['x-ownvero-user'] || req.headers['x-ownvero-workspace']) await identity(req)
    await pool.query('delete from sessions where id=$1', [cookie(req)])
    setCookie(reply, '')
    return { ok: true }
  })
  app.post('/api/v1/auth/switch', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes) fail('Switch workspaces with a browser session.', 403)
    const { id } = z.object({ id: z.uuid() }).parse(req.body)
    const r = await pool.query(
      'update sessions set workspace_id=$2 where id=$1 and workspace_id=$3 and expires_at>now() and exists(select from members m where m.workspace_id=$2 and m.user_id=sessions.user_id)',
      [cookie(req), id, auth.workspace_id]
    )
    if (!r.rowCount) fail('No access to this workspace.', 403)
    return { ok: true }
  })
  app.post('/api/v1/auth/workspace', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes || auth.role !== 'owner' || preview) fail('A live workspace owner is required.', 403)
    const s = z.object({ name }).parse(req.body)
    return transaction(async (db) => {
      const [w] = (await db.query('insert into workspaces(name) values($1) returning id', [s.name])).rows
      await db.query("insert into members(workspace_id,user_id,role) values($1,$2,'owner')", [
        w.id,
        auth.user_id,
      ])
      const switched = await db.query(
        'update sessions set workspace_id=$2 where id=$1 and workspace_id=$3 and expires_at>now()',
        [cookie(req), w.id, auth.workspace_id]
      )
      if (!switched.rowCount) throw new SessionChanged()
      return w
    })
  })
  app.post('/api/v1/auth/password', async (req, reply) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes || preview) fail('Password changes require a live user session.', 403)
    const data = z.object({ existing: z.string().max(256), next: strong }).parse(req.body)
    const [user] = (await pool.query('select password from users where id=$1', [auth.user_id])).rows
    if (!(await checkPassword(data.existing, user.password))) fail('Current password is incorrect.', 403)
    await transaction(async (db) => {
      await db.query('update users set password=$1 where id=$2', [await password(data.next), auth.user_id])
      await db.query('delete from sessions where user_id=$1', [auth.user_id])
    })
    setCookie(reply, '')
    return { ok: true }
  })
}
