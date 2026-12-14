// Synthetic input only. A named empty benchmark database is mandatory.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { pool, tenant, seal, unseal, id } from '../src/server/core'
import { pathToFileURL } from 'node:url'

export async function seedCorpus(size: number, depth = 6, mixed = false, resume = false) {
  assert([10000, 100000, 1000000].includes(size))
  assert([6, 100].includes(depth))
  const {
    rows: [info],
  } = await pool.query(
    "select current_database() db, current_setting('server_version') postgres, (select count(*) from workspaces)::int tenants"
  )
  assert(/^bench_[a-z0-9_]+$/.test(info.db), 'Use a bench_* database')
  let wid = id(),
    uid = id(),
    appSecret = randomBytes(32).toString('hex'),
    conn: string,
    offset = 0
  const started = performance.now()
  if (resume) {
    assert(mixed && info.db === 'bench_rc2_large' && info.tenants === 1 && depth === 100 && size === 1000000)
    const {
      rows: [row],
    } = await pool.query(`select w.id wid,m.user_id uid,k.id conn,k.secret from workspaces w
     join members m on m.workspace_id=w.id join users u on m.user_id=u.id join connections k on k.workspace_id=w.id
     where w.name='Scale test' and u.email='scale@example.test' and u.password='disabled' and k.account='123' and k.channel='instagram'`)
    assert(row)
    wid = row.wid
    uid = row.uid
    conn = row.conn
    appSecret = JSON.parse(unseal(row.secret)).appSecret
    const {
      rows: [counts],
    } = await pool.query(
      'select count(*)::int n,(select count(*)::int from messages) history,(select count(*)::int from jobs) jobs from contacts'
    )
    assert(counts.n % 1000 === 0 && counts.history === counts.n * 10 && counts.jobs === 0)
    offset = counts.n
  } else {
    assert(info.tenants === 0, 'Use an empty bench_* database')
    await pool.query("insert into workspaces(id,name) values ($1,'Scale test')", [wid])
    await pool.query(
      "insert into users(id,name,email,password) values ($1,'Benchmark','scale@example.test','disabled')",
      [uid]
    )
    await pool.query("insert into members(user_id,workspace_id,role) values ($1,$2,'owner')", [uid, wid])

    conn = await tenant(
      wid,
      async (c) =>
        (
          await c.q(
            "insert into connections(channel,account,status,secret) values ('instagram','123','connected',$1) returning id",
            [seal(JSON.stringify({ appSecret, token: appSecret }))]
          )
        )[0].id
    )
  }
  const batch = depth === 100 ? 1000 : 10000
  for (let n = offset; n < size; n += batch) {
    await tenant(wid, async (c) => {
      await c.q(
        `with people as (
    insert into contacts(name,email,score,tags,stage,source,created_at)
    select 'Sample '||n,'contact'||n||'@example.test',n%100,array[case when n%10=0 then 'Workshop' else 'Newsletter' end] || case when $3 and n%1000=0 then array['Consultation'] else array[]::text[] end,
      case when n%100>=50 then 'Qualified' else 'Lead' end,'instagram',now()-n*interval '10 seconds'-($4-6)*interval '1 minute'
    from generate_series($1::int+1,$1::int+$5::int) n returning id,score,created_at,email
  ), handles as (
    insert into identities(contact_id,connection_id,channel,address,last_inbound,created_at)
    select id,$2,'instagram',substring(email from '[0-9]+'),created_at+($4-2)*interval '1 minute',created_at from people where score%10=0
    returning id,contact_id,created_at,address
  ), threads as (
    insert into conversations(contact_id,identity_id,status,unread,created_at,updated_at,team,priority)
    select contact_id,id,case when address::int%50=0 then 'resolved' else 'open' end,case when address::int%30=0 then 1 else 0 end,created_at,created_at+($4-1)*interval '1 minute',
      case when $3 and address::int%490=0 then 'Specialists' else '' end,
      case when $3 and address::int%330=0 then 'high' else 'normal' end from handles
    returning id,created_at
  )
  insert into messages(conversation_id,direction,body,status,created_at)
  select id,case when t%2=0 then 'in' else 'out' end,
    (array['GUIDE please','Here is your workshop guide.','Can we join this weekend?','How many places do you need?','Two adults','We have space on Sunday.'])[(t%6)+1] || case when $3 then ' · '|| (1+t/6) else '' end,
    case when t%2=0 then 'received' else 'delivered' end,created_at+t*interval '1 minute'
  from threads cross join generate_series(0,$4-1) t`,
        [n, conn, mixed, depth, batch]
      )
    })
  }

  await pool.query('analyze contacts; analyze identities; analyze conversations; analyze messages')
  return { wid, uid, conn, appSecret, info, started, offset }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const size = Number(process.argv[2]),
    depth = Number(process.argv[3] || 6)
  try {
    const { started, info, offset } = await seedCorpus(size, depth, true, process.argv[4] === '--resume')
    console.log(
      JSON.stringify({
        size,
        depth,
        postgres: info.postgres,
        resumedAtContact: offset,
        seconds: +((performance.now() - started) / 1000).toFixed(2),
        messages: (size * depth) / 10,
      })
    )
  } finally {
    await pool.end()
  }
}
