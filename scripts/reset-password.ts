import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { hash, origin, pool } from '../src/server/core'

async function main() {
  const email = (process.argv[2] || '').trim().toLowerCase()
  if (!email || !email.includes('@')) {
    console.error('Usage: npx tsx scripts/reset-password.ts <user-email>')
    process.exit(1)
  }
  const {
    rows: [user],
  } = await pool.query('select id,name,email from users where lower(email)=$1', [email])
  if (!user) {
    console.error('No user found with that email address.')
    process.exit(1)
  }
  const token = randomBytes(32).toString('base64url')
  await pool.query(
    `insert into password_resets(user_id,digest,expires_at) values($1,$2,now()+interval '1 hour')
     on conflict(user_id) where used_at is null do update set digest=excluded.digest,
     expires_at=excluded.expires_at,issued_by=null,issuer_member=null,target_member=null`,
    [user.id, hash(token)]
  )
  console.log(`Password reset link (valid 1 hour, single-use) for ${user.email}:`)
  console.log(`${origin}/#reset/${token}`)
}

main()
  .catch((err) => {
    console.error(err.message || err)
    process.exitCode = 1
  })
  .finally(() => pool.end())
