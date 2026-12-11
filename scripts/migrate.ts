import 'dotenv/config'
import pg from 'pg'
import { readdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
await db.connect()
try {
  await db.query("set lock_timeout='5s'")
  await db.query('select pg_advisory_lock(4165764)')
  await db.query(
    'create table if not exists migrations(name text primary key, checksum text not null, installed_at timestamptz default now())'
  )
  await db.query(
    `do $$begin if not exists(select 1 from pg_roles where rolname='ownvero_tenant') then create role ownvero_tenant nologin noinherit; end if; end$$; grant ownvero_tenant to current_user; grant usage on schema public to ownvero_tenant;`
  )
  for (const f of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = await readFile('migrations/' + f, 'utf8'),
      checksum = createHash('sha256').update(sql).digest('hex')
    const prior = (await db.query('select checksum from migrations where name=$1', [f])).rows[0]
    if (prior) {
      if (prior.checksum !== checksum) throw new Error('Installed migration was modified: ' + f)
      continue
    }
    await db.query('begin')
    await db.query(sql)
    await db.query(`do $$declare t record; begin
   for t in select table_name n from information_schema.columns where table_schema='public' and column_name='workspace_id' and table_name not in ('sessions') loop
    execute format('alter table %I enable row level security',t.n);
    if not exists(select 1 from pg_policies where schemaname='public' and tablename=t.n and policyname='tenant_guard') then
     execute format('create policy tenant_guard on %I to ownvero_tenant using (workspace_id=nullif(current_setting(''app.wid'',true),'''')::uuid) with check (workspace_id=nullif(current_setting(''app.wid'',true),'''')::uuid)',t.n);
    end if;
    execute format('grant select, insert, update, delete on %I to ownvero_tenant',t.n);
    if t.n='flow_versions' then revoke delete on flow_versions from ownvero_tenant; end if;
   end loop;
   end$$;
   grant select(id,name,email,created_at) on users to ownvero_tenant;
   grant select,update(name,settings) on workspaces to ownvero_tenant;
   alter table workspaces enable row level security;
   drop policy if exists current_workspace on workspaces;
   create policy current_workspace on workspaces to ownvero_tenant using(id=nullif(current_setting('app.wid',true),'')::uuid);
   alter table users enable row level security;
   drop policy if exists workspace_users on users;
   create policy workspace_users on users to ownvero_tenant using(exists(select from members where user_id=users.id));
   grant usage,select on all sequences in schema public to ownvero_tenant;
   revoke update, delete on events from ownvero_tenant;`)
    await db.query('insert into migrations(name,checksum) values($1,$2)', [f, checksum])
    await db.query('commit')
    console.log('Applied', f)
  }
  if (process.env.RUNTIME_PASSWORD) {
    if (!/^[a-f0-9]{64}$/.test(process.env.RUNTIME_PASSWORD)) throw Error('Invalid runtime password format')
    await db.query(`alter role ownvero_server login password '${process.env.RUNTIME_PASSWORD}'`)
  }
} finally {
  await db.end()
}
