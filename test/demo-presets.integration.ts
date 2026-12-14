import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

process.env.PREVIEW = 'true'
process.env.APP_ORIGIN = 'https://preview.example.test'
const { fixture } = await import('./support')
const { examples, seedExample, installExamples } = await import('../scripts/demo-workspaces')
const { tenant, pool, origin, hash } = await import('../src/server/core')
const { actions } = await import('../src/server/ai')
const { buildAPI } = await import('../src/server/api')

test('the four opt-in examples are isolated, idempotent and contain no live jobs or credentials', async () => {
  assert.deepEqual(
    examples.map((e) => e.preset),
    ['Creators', 'Ecommerce', 'Services', 'Agencies']
  )
  for (const example of examples)
    await fixture(async (wid) => {
      await assert.rejects(
        tenant(wid, (c) => seedExample(c, example)),
        /Only preview/
      )
      await pool.query('update workspaces set demo=true,settings=$2 where id=$1', [
        wid,
        { preset: example.preset, demoPreset: example.preset },
      ])
      await tenant(wid, async (c) => {
        assert.ok(await seedExample(c, example))
        assert.equal(await seedExample(c, example), false)
        assert.equal((await c.q('select id from contacts')).length, 6)
        assert.equal((await c.q('select id from conversations')).length, 6)
        assert.equal((await c.q('select id from ai_sources')).length, 3)
        assert.equal((await c.q("select id from connections where secret<>''")).length, 0)
        assert.equal((await c.q('select id from jobs')).length, 0)
        const catalog = await actions['ai/catalog'].run(c, {})
        if ((await c.q("select to_regclass('sales_catalog') as available"))[0].available) {
          assert.equal(catalog.length, 1)
          assert.equal(catalog[0].name, example.offer)
          assert.equal(catalog[0].minutes, example.minutes || null)
          assert.equal(catalog[0].price, undefined)
          assert.equal(catalog[0].available, undefined)
        } else assert.deepEqual(catalog, [])
        assert.ok((await c.q("select id from flows where status='draft'")).length)
        assert.equal((await c.q("select id from campaigns where status='draft'")).length, 1)
      })
    })
})

test('preview logins, sessions, list and workspace switching fail closed on live memberships', async () => {
  await fixture(async (wid, uid) =>
    fixture(async (other) =>
      fixture(async (live) => {
        await assert.rejects(installExamples(), /containing live workspaces/)
        await pool.query('update workspaces set demo=true where id in ($1,$2)', [wid, other])
        await pool.query(
          "insert into members(workspace_id,user_id,role) values($1,$2,'owner'),($3,$2,'owner')",
          [other, uid, live]
        )
        const token = randomBytes(32).toString('base64url')
        const liveToken = randomBytes(32).toString('base64url')
        await pool.query(
          `insert into sessions(id,user_id,workspace_id,expires_at) values
      ($1,$2,$3,now()+interval '1 hour'),($4,$2,$5,now()+interval '1 hour')`,
          [hash(token), uid, wid, hash(liveToken), live]
        )
        const app = await buildAPI({ realtime: false })
        try {
          const post = (path: string, body: unknown = {}, cookie = token) =>
            app.inject({
              method: 'POST',
              url: '/api/v1/' + path,
              headers: { cookie: '__Host-ovsession=' + cookie, origin, 'x-ownvero': '1' },
              payload: body as object,
            })
          assert.equal((await post('auth/login', { email: uid + '@example.test' })).statusCode, 403)
          assert.equal((await post('account/me', {}, liveToken)).statusCode, 401)
          assert.deepEqual(
            (await post('account/me'))
              .json()
              .workspaces.map((w: any) => w.id)
              .sort(),
            [wid, other].sort()
          )
          assert.equal((await post('auth/sessions')).json().sessions.length, 1)
          assert.equal((await post('auth/revoke-others')).json().revoked, 0)
          assert.equal((await post('auth/switch', { id: live })).statusCode, 403)
          assert.equal((await post('auth/switch', { id: other })).statusCode, 200)
          assert.equal((await post('account/me')).json().workspace.id, other)
        } finally {
          await app.close()
        }
      })
    )
  )
})
