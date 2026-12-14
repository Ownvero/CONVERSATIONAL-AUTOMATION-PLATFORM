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
  seal,
  unseal,
  password,
  checkPassword,
  fail,
  origin,
  preview,
} from './core'
import {
  generateRecoveryCodes,
  matchingTotpStep,
  generateTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  qrDataUrl,
  verifyTotp,
} from './totp'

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
function clientMeta(req: FastifyRequest) {
  return {
    ua: String(req.headers['user-agent'] || '').slice(0, 240),
    ip: String(req.ip || '').slice(0, 64),
  }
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
  const digest = bearer ? hash(req.headers.authorization!.slice(7)) : cookie(req)
  const result = await pool.query(
    bearer
      ? `select k.id as key_id,k.user_id,k.workspace_id,k.scopes,m.role,m.id membership_id from api_keys k
         join members m using(workspace_id,user_id) join workspaces w on w.id=k.workspace_id and w.demo=$2
         where k.digest=$1 and k.expires_at>now()`
      : `select s.id as session_id,s.user_id,s.workspace_id,null as scopes,m.role,m.id membership_id from sessions s
         join members m using(workspace_id,user_id) join workspaces w on w.id=s.workspace_id and w.demo=$2
         where s.id=$1 and expires_at>now()`,
    [digest, preview]
  )
  if (!result.rowCount) fail('Sign in to continue.', 401)
  const ident = result.rows[0]
  if (bearer && ident.key_id) {
    await pool.query('update api_keys set last_used_at=now() where id=$1', [ident.key_id]).catch(() => {})
  }
  // Cookies are shared across tabs. Never apply an action from an old screen
  // to the new workspace, even when the user owns both.
  const workspace = req.headers['x-ownvero-workspace']
  const user = req.headers['x-ownvero-user']
  if (
    (workspace !== undefined && workspace !== ident.workspace_id) ||
    (user !== undefined && user !== ident.user_id)
  )
    throw new SessionChanged()
  return ident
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
    // Bind authorization to the same membership for the entire transaction.
    // A removed and re-added user has a new membership even at the same role.
    const [current] = await c.q(
      'select role from members where workspace_id=$1 and user_id=$2 and id=$3 for share',
      [c.wid, auth.user_id, auth.membership_id]
    )
    if (current?.role !== auth.role) throw new SessionChanged()
    if (auth.key_id) {
      const [active] = await c.q(
        'select id from api_keys where id=$1 and user_id=$2 and expires_at>clock_timestamp() and $3=any(scopes) for share',
        [auth.key_id, auth.user_id, path]
      )
      if (!active) fail('This credential has expired or been revoked.', 401)
      c.apiKey = true
    }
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
      const {
        rows: [mfa],
      } = c.demo
        ? { rows: [] }
        : await pool.query('select mfa_enabled,mfa_enrolled_at from users where id=$1', [c.uid])
      const [workspace] = await c.q('select id,name,settings,demo from workspaces where id=$1', [c.wid])
      // The hosted demo has one isolated visitor workspace and one database connection.
      const { rows: workspaces } =
        process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1'
          ? { rows: [{ ...workspace, role: c.role }] }
          : await pool.query(
              'select w.id,w.name,w.demo,m.role from members m join workspaces w on w.id=m.workspace_id where user_id=$1 and w.demo=$2 order by w.name',
              [c.uid, c.demo]
            )
      return {
        user: {
          ...user,
          mfa_enabled: !!mfa?.mfa_enabled,
          mfa_enrolled_at: mfa?.mfa_enrolled_at || null,
          role: c.role,
        },
        workspace,
        workspaces,
        preview,
        origin,
      }
    },
  },
  'team/list': {
    role: 'viewer',
    read: true,
    run: (c) =>
      c.q(
        'select u.name,u.id,u.email,m.role,m.team,m.available from members m join users u on u.id=m.user_id where m.workspace_id=$1 order by u.name',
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
  'team/reset-password': {
    role: 'admin',
    run: async (c, b) => {
      if (c.demo || preview) fail('Password recovery links are available on live installations only.', 403)
      const targetId = z.uuid().parse(b.id)
      const [member] = await c.q(
        'select m.role,u.email from members m join users u on u.id=m.user_id where m.workspace_id=$1 and m.user_id=$2',
        [c.wid, targetId]
      )
      if (!member) fail('Member not found in this workspace.', 404)
      if (c.role !== 'owner' && ['owner', 'admin'].includes(member.role))
        fail('Only a workspace owner can issue password resets for administrators.', 403)
      const token = randomBytes(32).toString('base64url')
      const expiresAt = new Date(Date.now() + 3600 * 1000)
      const issued = await pool.query(
        `insert into password_resets(user_id,digest,issued_by,expires_at,issuer_member,target_member)
         select t.user_id,$2,a.user_id,$4,a.id,t.id from members t join members a using(workspace_id)
         where t.workspace_id=$5 and t.user_id=$1 and a.user_id=$3
           and (a.role='owner' or (a.role='admin' and t.role not in ('owner','admin')))
           and not exists (select from members x where x.user_id=t.user_id and x.workspace_id<>t.workspace_id)
         on conflict(user_id) where used_at is null do update set digest=excluded.digest,
           issued_by=excluded.issued_by,expires_at=excluded.expires_at,created_at=excluded.created_at,
           issuer_member=excluded.issuer_member,target_member=excluded.target_member`,
        [targetId, hash(token), c.uid, expiresAt, c.wid]
      )
      if (!issued.rowCount) fail('Ask the installation operator to recover this account.', 403)
      await c.emit('audit.password_reset_issued', { targetUserId: targetId })
      return { url: origin + '/#reset/' + token, expiresAt: expiresAt.toISOString() }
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
      if (m.role !== s.role) {
        // A later promotion must never reactivate credentials or queued approvals.
        await c.q('delete from api_keys where user_id=$1', [s.id])
        await c.q(
          `update integration_handoffs set status='cancelled',ciphertext='',checked_at=clock_timestamp()
          where approved_by=$1 and status='queued'`,
          [s.id]
        )
        const stopped = await c.q(
          `update campaigns set status='cancelled',updated_at=now()
          where approved_by=$1 and status in ('scheduled','running') returning id`,
          [s.id]
        )
        if (stopped.length)
          await c.q(
            `update campaign_targets set status='cancelled'
          where campaign_id=any($1::uuid[]) and status='waiting'`,
            [stopped.map((a) => a.id)]
          )
        await c.emit('audit.membership_authority_changed', {
          userId: s.id,
          role: s.role,
          stopped: stopped.length,
        })
      }
      if (s.role === 'remove') {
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

async function consumeRecoveryCode(
  db: import('pg').PoolClient,
  userId: string,
  supplied: string
): Promise<boolean> {
  const norm = normalizeRecoveryCode(supplied)
  if (norm.length < 8) return false
  const res = await db.query(
    `update user_recovery_codes set used_at=now()
     where user_id=$1 and digest=$2 and used_at is null returning id`,
    [userId, hash(norm)]
  )
  return (res.rowCount || 0) > 0
}

export function authRoutes(app: FastifyInstance) {
  app.post('/api/v1/auth/accept', async (req, reply) => {
    checkOrigin(req)
    if (preview || req.headers.authorization) fail('Open this invitation in a live workspace.', 403)
    const p = z
      .object({ email, password: strong, invite: z.string().regex(/^[a-zA-Z0-9_-]{43}$/) })
      .parse(req.body)
    const session = randomBytes(32).toString('base64url')
    const meta = clientMeta(req)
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
        "insert into sessions(id,user_id,workspace_id,expires_at,user_agent,ip_hint) values($1,$2,$3,now()+interval '12 hours',$4,$5)",
        [hash(session), newUser.id, invitation.workspace_id, meta.ua, meta.ip]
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
        totp: z.string().max(32).optional(),
        recoveryCode: z.string().max(32).optional(),
        demo: z.boolean().optional(),
      })
      .parse(req.body)
    const demo = preview && input.demo === true
    if (preview && !demo) fail('Use the sample workspace in preview mode.', 403)
    const result = await pool.query(
      `select u.id,u.password,u.mfa_enabled,u.mfa_secret,m.workspace_id
       from users u join members m on m.user_id=u.id join workspaces w on w.id=m.workspace_id
       where u.email=$1 and w.demo=$2 order by w.created_at,w.id limit 1`,
      [demo ? 'preview@ownvero.invalid' : input.email || '', demo]
    )
    const account = result.rows[0]
    if (!demo && !(await checkPassword(input.password || '', account?.password)))
      fail('Check your email and password.', 401)
    if (!account) fail('No sample workspace is available.', 404)
    let loginStep: bigint | null = null
    if (!demo && account.mfa_enabled) {
      const code = input.totp?.trim() || ''
      const recovery = input.recoveryCode?.trim() || ''
      if (!code && !recovery) {
        return reply.code(401).send({
          error: 'Enter your authenticator code or a recovery code.',
          mfaRequired: true,
        })
      }
      if (code && account.mfa_secret) {
        try {
          loginStep = matchingTotpStep(unseal(account.mfa_secret), code)
        } catch {
          loginStep = null
        }
      }
    }
    const token = randomBytes(32).toString('base64url')
    const meta = clientMeta(req)
    const signedIn = await transaction(async (db) => {
      const current = await db.query(
        'select id from users where id=$1 and password=$2 and mfa_enabled=$3 and mfa_secret=$4 for update',
        [account.id, account.password, account.mfa_enabled, account.mfa_secret]
      )
      if (!current.rowCount) fail('Credentials changed. Sign in again.', 401)
      if (!demo && account.mfa_enabled) {
        if (loginStep !== null) {
          const used = await db.query(
            `update users set mfa_login_step=$2
            where id=$1 and (mfa_login_step is null or mfa_login_step<$2)`,
            [account.id, loginStep]
          )
          if (!used.rowCount) return false
        } else if (!(await consumeRecoveryCode(db, account.id, input.recoveryCode || input.totp || '')))
          return false
      }
      await db.query(
        "insert into sessions(id,user_id,workspace_id,expires_at,user_agent,ip_hint) values($1,$2,$3,now()+interval '12 hours',$4,$5)",
        [hash(token), account.id, account.workspace_id, meta.ua, meta.ip]
      )
      return true
    })
    if (!signedIn)
      return reply.code(401).send({
        error: 'Invalid or previously used code. Use the next authenticator code or an unused recovery code.',
        mfaRequired: true,
      })
    await tenant(account.workspace_id, async (c) => {
      c.uid = account.id
      await c.emit('audit.login')
    })
    setCookie(reply, token)
    return { ok: true }
  })
  app.post('/api/v1/auth/reset', async (req, reply) => {
    checkOrigin(req)
    if (preview) fail('Password recovery is available on live installations only.', 403)
    const data = z
      .object({
        email,
        token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
        next: strong,
      })
      .parse(req.body)
    await transaction(async (db) => {
      const [reset] = (
        await db.query(
          `update password_resets r set used_at=now()
           from users u
           where r.user_id=u.id and lower(u.email)=$1 and r.digest=$2 and r.used_at is null and r.expires_at>now()
             and ((r.issuer_member is null and r.issued_by is null) or exists (
               select from members a join members t using(workspace_id)
               where a.id=r.issuer_member and t.id=r.target_member and a.user_id=r.issued_by and t.user_id=r.user_id
               and (a.role_changed_at is null or a.role_changed_at<=r.created_at)
               and (t.role_changed_at is null or t.role_changed_at<=r.created_at)
               and (a.role='owner' or (a.role='admin' and t.role not in ('owner','admin')))
               and not exists (select from members x where x.user_id=t.user_id and x.workspace_id<>t.workspace_id)
             ))
           returning r.user_id`,
          [data.email, hash(data.token)]
        )
      ).rows
      if (!reset) fail('This password reset link is invalid or expired.', 403)
      await db.query('update users set password=$1 where id=$2', [await password(data.next), reset.user_id])
      await db.query('delete from sessions where user_id=$1', [reset.user_id])
    })
    setCookie(reply, '')
    return { ok: true }
  })
  app.post('/api/v1/auth/mfa/setup', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes || preview) fail('MFA management requires a live browser session.', 403)
    const [u] = (await pool.query('select email,mfa_enabled from users where id=$1', [auth.user_id])).rows
    if (!u) fail('Account not found.', 404)
    if (u.mfa_enabled) fail('Two-factor authentication is already enabled.', 409)
    const secret = generateTotpSecret()
    const prepared = await pool.query('update users set mfa_secret=$1 where id=$2 and not mfa_enabled', [
      seal(secret),
      auth.user_id,
    ])
    if (!prepared.rowCount) fail('Two-factor authentication is already enabled.', 409)
    const uri = otpauthUri(u.email, secret)
    return { secret, otpauthUrl: uri, qr: await qrDataUrl(uri) }
  })
  app.post('/api/v1/auth/mfa/enable', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes || preview) fail('MFA management requires a live browser session.', 403)
    const { code } = z.object({ code: z.string().trim().min(6).max(16) }).parse(req.body)
    const [u] = (await pool.query('select mfa_secret,mfa_enabled from users where id=$1', [auth.user_id]))
      .rows
    if (!u?.mfa_secret) fail('Start MFA setup first.')
    if (u.mfa_enabled) fail('Two-factor authentication is already enabled.', 409)
    if (!verifyTotp(unseal(u.mfa_secret), code))
      fail('Check the 6-digit code from your authenticator app.', 400)
    const recoveryCodes = generateRecoveryCodes(10)
    await transaction(async (db) => {
      const changed = await db.query(
        'update users set mfa_enabled=true,mfa_enrolled_at=now(),mfa_login_step=null,mfa_recovery_step=null where id=$1 and not mfa_enabled and mfa_secret=$2',
        [auth.user_id, u.mfa_secret]
      )
      if (!changed.rowCount) fail('MFA setup changed. Start again.', 409)
      await db.query('delete from sessions where user_id=$1 and id<>$2', [auth.user_id, auth.session_id])
      await db.query('delete from user_recovery_codes where user_id=$1', [auth.user_id])
      for (const rc of recoveryCodes) {
        await db.query('insert into user_recovery_codes(user_id,digest) values($1,$2)', [
          auth.user_id,
          hash(normalizeRecoveryCode(rc)),
        ])
      }
    })
    await tenant(auth.workspace_id, async (c) => {
      c.uid = auth.user_id
      await c.emit('audit.mfa_enabled')
    })
    return { enabled: true, recoveryCodes }
  })
  app.post('/api/v1/auth/mfa/disable', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes || preview) fail('MFA management requires a live browser session.', 403)
    const p = z
      .object({
        password: z.string().max(256),
        code: z.string().max(32).optional(),
        recoveryCode: z.string().max(32).optional(),
      })
      .parse(req.body)
    const [u] = (
      await pool.query('select password,mfa_enabled,mfa_secret from users where id=$1', [auth.user_id])
    ).rows
    if (!u?.mfa_enabled) fail('Two-factor authentication is not enabled.')
    if (!(await checkPassword(p.password, u.password))) fail('Current password is incorrect.', 403)
    const valid = !!(p.code && u.mfa_secret && verifyTotp(unseal(u.mfa_secret), p.code))
    await transaction(async (db) => {
      const changed = await db.query(
        `update users set mfa_enabled=false,mfa_secret='',mfa_enrolled_at=null,
        mfa_login_step=null,mfa_recovery_step=null where id=$1 and password=$2 and mfa_enabled and mfa_secret=$3`,
        [auth.user_id, u.password, u.mfa_secret]
      )
      if (!changed.rowCount) fail('Credentials changed. Sign in again.', 409)
      if (!valid && !(await consumeRecoveryCode(db, auth.user_id, p.recoveryCode || p.code || '')))
        fail('Enter a valid authenticator or recovery code.', 403)
      await db.query('delete from sessions where user_id=$1 and id<>$2', [auth.user_id, auth.session_id])
      await db.query('delete from user_recovery_codes where user_id=$1', [auth.user_id])
    })
    await tenant(auth.workspace_id, async (c) => {
      c.uid = auth.user_id
      await c.emit('audit.mfa_disabled')
    })
    return { enabled: false }
  })
  app.post('/api/v1/auth/mfa/recovery', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes || preview) fail('MFA management requires a live browser session.', 403)
    const { code } = z.object({ code: z.string().trim().min(6).max(16) }).parse(req.body)
    const [u] = (await pool.query('select mfa_enabled,mfa_secret from users where id=$1', [auth.user_id]))
      .rows
    if (!u?.mfa_enabled || !u.mfa_secret) fail('Enable two-factor authentication first.')
    const step = matchingTotpStep(unseal(u.mfa_secret), code)
    if (step === null) fail('Enter a current 6-digit authenticator code.', 403)
    const recoveryCodes = generateRecoveryCodes(10)
    await transaction(async (db) => {
      const changed = await db.query(
        `update users set mfa_recovery_step=$3
        where id=$1 and mfa_enabled and mfa_secret=$2 and (mfa_recovery_step is null or mfa_recovery_step<$3)`,
        [auth.user_id, u.mfa_secret, step]
      )
      if (!changed.rowCount) fail('Use the next authenticator code to replace recovery codes.', 409)
      await db.query('delete from user_recovery_codes where user_id=$1', [auth.user_id])
      for (const rc of recoveryCodes) {
        await db.query('insert into user_recovery_codes(user_id,digest) values($1,$2)', [
          auth.user_id,
          hash(normalizeRecoveryCode(rc)),
        ])
      }
    })
    return { recoveryCodes }
  })
  app.post('/api/v1/auth/sessions', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes) fail('Session management requires a browser session.', 403)
    const current = cookie(req)
    const { rows } = await pool.query(
      `select left(s.id,16) as ref, s.id=$2 as current, s.workspace_id, w.name as workspace_name,
              s.created_at, s.last_seen_at, s.expires_at, s.user_agent, s.ip_hint
       from sessions s join workspaces w on w.id=s.workspace_id
       where s.user_id=$1 and s.expires_at>now() and w.demo=$3
       order by s.created_at desc`,
      [auth.user_id, current, preview]
    )
    return { sessions: rows }
  })
  app.post('/api/v1/auth/revoke-session', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes) fail('Session management requires a browser session.', 403)
    const { ref } = z.object({ ref: z.string().regex(/^[0-9a-f]{16}$/i) }).parse(req.body)
    const res = await pool.query(
      'delete from sessions where user_id=$1 and left(id,16)=$2 and workspace_id in (select id from workspaces where demo=$3)',
      [auth.user_id, ref.toLowerCase(), preview]
    )
    if (!res.rowCount) fail('Session not found.', 404)
    return { ok: true }
  })
  app.post('/api/v1/auth/revoke-others', async (req) => {
    checkOrigin(req)
    const auth = await identity(req)
    if (auth.scopes) fail('Session management requires a browser session.', 403)
    const res = await pool.query(
      'delete from sessions where user_id=$1 and id<>$2 and workspace_id in (select id from workspaces where demo=$3)',
      [auth.user_id, cookie(req), preview]
    )
    return { revoked: res.rowCount || 0 }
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
      'update sessions set workspace_id=$2 where id=$1 and workspace_id=$3 and expires_at>now() and exists(select from members m join workspaces w on w.id=m.workspace_id where m.workspace_id=$2 and m.user_id=sessions.user_id and w.demo=$4)',
      [cookie(req), id, auth.workspace_id, preview]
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
      const changed = await db.query('update users set password=$1 where id=$2 and password=$3', [
        await password(data.next),
        auth.user_id,
        user.password,
      ])
      if (!changed.rowCount) fail('Password changed. Sign in again.', 409)
      await db.query('delete from password_resets where user_id=$1 and used_at is null', [auth.user_id])
      await db.query('delete from sessions where user_id=$1', [auth.user_id])
    })
    setCookie(reply, '')
    return { ok: true }
  })
}
