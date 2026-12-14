import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

Object.assign(process.env, {
  APP_ORIGIN: 'https://dashboard.example.test',
  PREVIEW: 'false',
  INSTAGRAM_LOGIN: 'unified',
  INSTAGRAM_LIVE_SENDS: 'false',
})
const { fixture } = await import('./support')
const { origin, id, tenant, pool, hash } = await import('../src/server/core')
const { instagramOverview } = await import('../src/server/overview')
const { buildAPI } = await import('../src/server/api')

test('stale tabs cannot read, write, sign out or change the active workspace after another tab switches', async () =>
  fixture(async (wid, uid) =>
    fixture(async (other, otherUser) => {
      const app = await buildAPI({ realtime: false })
      try {
        const token = randomBytes(32).toString('base64url')
        await pool.query("insert into members(user_id,workspace_id,role) values($1,$2,'owner')", [uid, other])
        await pool.query(
          "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '1 hour')",
          [hash(token), uid, wid]
        )
        const call = (route: string, workspace = wid, payload: any = {}, user = uid) =>
          app.inject({
            method: 'POST',
            url: '/api/v1/' + route,
            headers: {
              origin,
              'x-ownvero': '1',
              cookie: '__Host-ovsession=' + token,
              'x-ownvero-workspace': workspace,
              'x-ownvero-user': user,
            },
            payload,
          })
        assert.equal((await call('auth/switch', wid, { id: other })).statusCode, 200)
        for (const route of [
          'account/me',
          'dashboard/overview',
          'team/invite',
          'auth/logout',
          'auth/workspace',
          'auth/switch',
        ]) {
          const res = await call(route)
          assert.equal(res.statusCode, 409, route)
          assert.equal(res.json().sessionChanged, true)
        }
        assert.equal((await call('account/me', other, {}, otherUser)).statusCode, 409)
        const current = await call('account/me', other)
        assert.equal(current.json().workspace.id, other)
        assert.equal((await call('auth/logout', other)).statusCode, 200)
        assert.equal((await call('account/me', other)).statusCode, 401)
      } finally {
        await app.close()
      }
    })
  ))

test('Instagram overview separates accepted replies, historical confirmations, blocked attempts and undelivered messages by workspace and role', async () =>
  fixture(async (wid) =>
    fixture(async (other) => {
      const start = new Date(Date.now() - 86400000)
      await tenant(wid, async (c) => {
        const [n] = await c.q(
          `insert into connections(channel,account,status,config,secret) values('instagram','123','connected','{"unified":true,"subscribedAt":"ok"}','opaque') returning id`
        )
        await c.q("insert into instagram_routes(connection_id,account) values($1,'123')", [n.id])
        await c.q(
          "insert into instagram_rules(connection_id,keyword,message,link,enabled_at) values($1,'GUIDE','Guide','https://example.com',now())",
          [n.id]
        )
        const [p] = await c.q("insert into contacts(name) values('QA') returning id")
        const [i] = await c.q(
          "insert into identities(channel,address,contact_id,connection_id) values('instagram','12347',$1,$2) returning id",
          [p.id, n.id]
        )
        const [v] = await c.q(
          'insert into conversations(contact_id,identity_id) values($1,$2) returning id',
          [p.id, i.id]
        )
        for (const status of ['queued', 'uncertain', 'sending', 'sent'])
          await c.q(
            `insert into messages(conversation_id,status,direction,meta) values($1,$2,'out','{"commentId":"123456"}')`,
            [v.id, status]
          )
        // Attempts now have a tenant-scoped erasure FK. Preserve the historical
        // duplicate confirmation and the original pending/uncertain counts.
        const receipts = Array.from({ length: 5 }, () => id())
        await c.q(
          "insert into messages(id,conversation_id,status,direction) select key,$1,'sent','out' from unnest($2::uuid[]) key",
          [v.id, receipts]
        )
        await c.q(
          `insert into instagram_activity(connection_id,message_id,kind,status,provider_id,created_at) values
 ($1,$2,'private','sent','confirmed',now()),($1,$2,'private','sent','confirmed',now()),
 ($1,$3,'private','sent',null,now()),($1,$4,'private','blocked',null,now()),($1,$5,'private','sent','old',now()-interval '3 days'),
 ($1,$6,'public','sent','other',now())`,
          [n.id, ...receipts]
        )
        const state = await instagramOverview(c, start)
        assert.equal(state?.accepted, 1)
        assert.equal(state?.first_reply, true)
        assert.equal(state?.blocked, 1)
        assert.equal(state?.pending, 2)
        assert.equal(state?.uncertain, 1)
        assert.equal(state?.enabled, 1)
        assert.equal(state?.approved, false)
        assert.equal(state?.keyword, 'GUIDE')
        assert(!JSON.stringify(state).includes('opaque'))
        await c.q(`update connections set config=config||'{"expiresAt":"2020-01-01"}'::jsonb`)
        assert.equal((await instagramOverview(c, start))?.reconnect, 1)
        assert.equal(await instagramOverview({ ...c, role: 'agent' }, start), null)
        assert.equal(await instagramOverview({ ...c, demo: true }, start), null)
        await c.q('delete from messages where id=any($1::uuid[])', [receipts])
        assert.equal((await c.q('select 1 from instagram_activity')).length, 0)
      })
      const state = await tenant(other, (c) => instagramOverview(c, start))
      assert.equal(state?.accepted, 0)
      assert.equal(state?.pending, 0)
      assert.equal(state?.first_reply, false)
      assert.equal(state?.connected, 0)
    })
  ))
