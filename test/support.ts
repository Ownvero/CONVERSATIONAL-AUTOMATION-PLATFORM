import 'dotenv/config'
import { pool, id } from '../src/server/core'
export async function fixture(fn: (wid: string, uid: string) => Promise<void>) {
  const wid = id(),
    uid = id()
  try {
    await pool.query("insert into users(id,name,email,password) values($1,'Test',$2,'disabled')", [
      uid,
      uid + '@example.test',
    ])
    await pool.query("insert into workspaces(id,name) values($1,'Test workspace')", [wid])
    await pool.query("insert into members(workspace_id,user_id,role) values($1,$2,'owner')", [wid, uid])
    await fn(wid, uid)
  } finally {
    await pool.query('delete from workspaces where id=$1', [wid])
    await pool.query('delete from users where id=$1', [uid])
  }
}
