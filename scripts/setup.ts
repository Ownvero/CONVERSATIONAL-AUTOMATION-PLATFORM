import { pool, id, preview, tenant, password, transaction } from '../src/server/core'
import { seed } from '../src/server/sample'
import { z } from 'zod'

const email = preview ? 'preview@ownvero.invalid' : z.email().parse(process.env.ADMIN_EMAIL).toLowerCase()
const pass = preview
  ? await password(id() + id())
  : await password(z.string().min(12).max(256).parse(process.env.ADMIN_PASSWORD))
const owner = await transaction(async (db) => {
  await db.query('select pg_advisory_xact_lock(4643381)')
  if ((await db.query('select from workspaces where demo <> $1 limit 1', [preview])).rowCount)
    throw Error('Use a separate empty database for preview and live installations.')
  const [existing] = (
    await db.query(
      'select u.id,m.workspace_id from users u join members m on m.user_id=u.id where u.email=$1 limit 1',
      [email]
    )
  ).rows
  if (existing) return null
  if (!preview && (await db.query('select from workspaces where not demo limit 1')).rowCount)
    throw Error('Installation already initialized')
  const [u] = (
    await db.query('insert into users(name,email,password) values($1,$2,$3) returning id', [
      preview ? 'Alex Morgan' : process.env.ADMIN_NAME || 'Workspace owner',
      email,
      pass,
    ])
  ).rows
  const [w] = (
    await db.query('insert into workspaces(name,demo) values($1,$2) returning id', [
      preview ? 'Forma Studio' : process.env.WORKSPACE_NAME || 'My workspace',
      preview,
    ])
  ).rows
  await db.query("insert into members(user_id,workspace_id,role) values($1,$2,'owner')", [u.id, w.id])
  return { uid: u.id, wid: w.id }
})
if (preview) {
  const [w] = (
    await pool.query(
      'select w.id from workspaces w join members m on m.workspace_id=w.id join users u on u.id=m.user_id where u.email=$1 and w.demo limit 1',
      [email]
    )
  ).rows
  if (!w) throw Error('Sample installation missing')
  await tenant(w.id, async (c) => {
    await c.q('select pg_advisory_xact_lock(4643382)')
    if (!(await c.q("select id from events where topic='demo.seeded'")).length) {
      await seed(c)
      await c.emit('demo.seeded')
    }
  })
}
console.log(owner ? 'Workspace initialized' : 'Workspace already initialized')
await pool.end()
