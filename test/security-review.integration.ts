import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { buildAPI } from '../src/server/api'
import { hash, id, origin, password, pool, seal, tenant } from '../src/server/core'
import { generateTotpSecret, totpCode } from '../src/server/totp'
import { saveFile } from '../src/server/inbox-files'
import { handleJob as campaignJob } from '../src/server/crm-campaigns'
import { dispatchHandoff } from '../src/server/handoffs'

const cookieName = origin.startsWith('https:') ? '__Host-ovsession' : 'ovsession'
async function session(wid: string, uid: string) {
  const token = id()
  await pool.query(
    "insert into sessions(id,workspace_id,user_id,expires_at) values($1,$2,$3,now()+interval '1 hour')",
    [hash(token), wid, uid]
  )
  return { cookie: cookieName + '=' + token, origin, 'x-ownvero': '1' }
}
async function harness(
  run: (ctx: {
    wid: string
    owner: string
    api: Awaited<ReturnType<typeof buildAPI>>
    post: (path: string, data?: any, h?: Record<string, string>) => Promise<any>
  }) => Promise<void>
) {
  await fixture(async (wid, owner) => {
    const api = await buildAPI({ realtime: false })
    try {
      const current = await session(wid, owner)
      const post = (path: string, payload: any = {}, headers: Record<string, string> = current) =>
        api.inject({ method: 'POST', url: '/api/v1/' + path, headers, payload })
      await run({ wid, owner, api, post })
    } finally {
      await api.close()
    }
  })
}

test('review-totp-login prevents two simultaneous logins with the same authenticator step', () =>
  harness(async ({ owner, post }) => {
    const secret = generateTotpSecret(),
      pass = id() + id()
    await pool.query('update users set password=$2,mfa_secret=$3,mfa_enabled=true where id=$1', [
      owner,
      await password(pass),
      seal(secret),
    ])
    const login = { email: owner + '@example.test', password: pass, totp: totpCode(secret) }
    const results = await Promise.all([post('auth/login', login), post('auth/login', login)])
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 401], 'REVIEW_TOTP_LOGIN')
  }))

test('review-key-lifetime issues bounded scoped credentials and enforces expiration', () =>
  harness(async ({ post, wid }) => {
    const key = await post('integrations/key', { name: 'Local', scopes: ['contacts/list'] })
    assert.equal(key.statusCode, 200)
    const { id: keyId, key: raw, expiresAt } = key.json()
    assert.ok(expiresAt && Date.parse(expiresAt) <= Date.now() + 90 * 86400000, 'REVIEW_KEY_LIFETIME')
    const headers = { authorization: 'Bearer ' + raw }
    assert.equal((await post('contacts/list', {}, headers)).statusCode, 200)
    assert.equal((await post('contacts/portable', { id: id() }, headers)).statusCode, 403)
    await tenant(wid, (c) =>
      c.q("update api_keys set expires_at=now()-interval '1 minute' where id=$1", [keyId])
    )
    assert.equal((await post('contacts/list', {}, headers)).statusCode, 401, 'REVIEW_KEY_EXPIRY')
  }))

test('review-role-key old admin credentials cannot revive when access returns', () =>
  harness(async ({ wid, post }) =>
    fixture(async (other, admin) => {
      await pool.query("insert into members(workspace_id,user_id,role) values ($1,$2,'admin')", [wid, admin])
      const adminSession = await session(wid, admin)
      const apiKey = async (headers: Record<string, string>) => {
        const result = await post(
          'integrations/key',
          { name: 'Scoped', scopes: ['contacts/list'], expiresInDays: 2 },
          headers
        )
        assert.equal(result.statusCode, 200)
        return { authorization: 'Bearer ' + result.json().key }
      }
      const local = await apiKey(adminSession)
      const separate = await apiKey(await session(other, admin))
      assert.equal((await post('team/change', { id: admin, role: 'viewer' })).statusCode, 200)
      assert.equal(
        (await post('integrations/key', { name: 'New', scopes: ['contacts/list'] }, adminSession)).statusCode,
        403
      )
      assert.equal((await post('team/change', { id: admin, role: 'admin' })).statusCode, 200)
      assert.equal((await post('contacts/list', {}, local)).statusCode, 401, 'REVIEW_ROLE_KEY')
      assert.equal((await post('contacts/list', {}, separate)).statusCode, 200)
    })
  ))

test('review-approval revocation survives reappointment and invalidates scheduled sends and queued handoffs', () =>
  harness(async ({ wid, post }) =>
    fixture(async (_, admin) => {
      await pool.query("insert into members(workspace_id,user_id,role) values ($1,$2,'admin')", [wid, admin])
      const adminSession = await session(wid, admin)
      const { person, item, campaign } = await tenant(wid, async (c) => {
        const [person] = await c.q(
          "insert into contacts(name,email) values ('Example','contact@example.test') returning id,updated_at"
        )
        const [item] = await c.q(
          "insert into integrations(kind,name,url,secret) values('ownvero_sign','Agreement','https://example.invalid',$1) returning id",
          [seal(id())]
        )
        const [campaign] = await c.q(
          "insert into campaigns(name,channel,status,filters,steps,rate) values('Review','email','pending_approval','{}','[]',1) returning id"
        )
        return { person, item, campaign }
      })
      const queued = await post(
        'integrations/handoff',
        {
          integrationId: item.id,
          requestId: id(),
          contactId: person.id,
          updatedAt: person.updated_at.toISOString(),
          approved: true,
          kind: 'ownvero_sign',
          templateId: id(),
          title: 'Review',
        },
        adminSession
      )
      assert.equal(queued.statusCode, 200)
      assert.equal((await post('campaigns/approve', campaign, adminSession)).statusCode, 200)
      // A role transition locks the membership before updating approved work.
      // The dispatcher must yield without emitting an effect or changing status.
      await tenant(wid, async (c) => {
        await c.q('select id from members where user_id=$1 for update', [admin])
        await assert.rejects(
          tenant(wid, (worker) =>
            dispatchHandoff(worker, queued.json().id, async () => {
              throw Error('No external requests in this fixture')
            })
          ),
          { code: '55P03' }
        )
        await assert.rejects(
          tenant(wid, (worker) => campaignJob(worker, 'crm.tick', { campaignId: campaign.id })),
          { code: '55P03' }
        )
      })
      assert.equal((await post('team/change', { id: admin, role: 'editor' })).statusCode, 200)
      assert.equal((await post('team/change', { id: admin, role: 'admin' })).statusCode, 200)
      let calls = 0
      await tenant(wid, async (c) => {
        await dispatchHandoff(c, queued.json().id, async () => {
          calls++
          throw Error('No external requests in this fixture')
        })
        assert.equal(calls, 0, 'REVIEW_APPROVAL')
        assert.deepEqual(await c.q('select status,ciphertext from integration_handoffs'), [
          { status: 'cancelled', ciphertext: '' },
        ])
        assert.deepEqual(
          await c.q('select status from campaigns'),
          [{ status: 'cancelled' }],
          'REVIEW_CAMPAIGN'
        )
      })
    })
  ))

async function conversation(wid: string) {
  return tenant(wid, async (c) => {
    const [person] = await c.q("insert into contacts(name) values('Example') returning id")
    const [identity] = await c.q(
      "insert into identities(contact_id,channel,address) values($1,'email','person@example.test') returning id",
      [person.id]
    )
    const [thread] = await c.q(
      'insert into conversations(contact_id,identity_id) values($1,$2) returning id',
      [person.id, identity.id]
    )
    const [message] = await c.q(
      "insert into messages(conversation_id,direction,body) values($1,'in','Shared question') returning id",
      [thread.id]
    )
    await c.q(
      "insert into messages(conversation_id,direction,body) values($1,'note','Private staff context')",
      [thread.id]
    )
    return { person, message }
  })
}

test('review-note-privacy excludes staff notes from portable and external CRM data, retains them for staff', () =>
  harness(async ({ wid, post }) => {
    const { person } = await conversation(wid)
    const key = await post('integrations/key', { name: 'CRM', scopes: ['contacts/detail'], expiresInDays: 1 })
    const detail = await post('contacts/detail', person)
    assert.equal(detail.statusCode, 200)
    assert.match(detail.body, /Private staff context/)
    for (const result of [
      await post('contacts/portable', person),
      await post('contacts/detail', person, { authorization: 'Bearer ' + key.json().key }),
    ]) {
      assert.equal(result.statusCode, 200)
      assert.match(result.body, /Shared question/)
      assert.ok(!result.body.includes('Private staff context'), 'REVIEW_NOTE_PRIVACY')
    }
  }))

test('review-download validates ticket, erasure and tenant-bound media ownership', () =>
  harness(async ({ wid, api, post }) =>
    fixture(async (other) => {
      const { person, message } = await conversation(wid)
      const attachment = id()
      const file = {
        name: 'sample.txt',
        mime: 'text/plain',
        type: 'file' as const,
        bytes: 5,
        base64: Buffer.from('hello').toString('base64'),
      }
      await tenant(wid, (c) => saveFile(c, message.id, attachment, file))
      const read = (expires: number = Date.now() + 60000, target = wid) =>
        api.inject({
          url:
            '/api/v1/files/' +
            target +
            '/' +
            attachment +
            '?ticket=' +
            seal(JSON.stringify({ purpose: 'attachment', wid, file: attachment, expires })),
        })
      assert.equal((await read()).body, 'hello')
      assert.equal((await read(Date.now() - 60000)).statusCode, 403, 'REVIEW_MEDIA_EXPIRY')
      assert.equal((await read(undefined, other)).statusCode, 403, 'REVIEW_MEDIA_WORKSPACE')
      const second = await conversation(other)
      await assert.rejects(
        tenant(wid, (c) => saveFile(c, second.message.id, id(), file)),
        { code: '23503' },
        'REVIEW_MEDIA_OWNER'
      )
      assert.equal(
        (await post('contacts/suppress', { ...person, source: 'Customer opted out' })).statusCode,
        200
      )
      assert.equal((await post('contacts/delete', { ...person, confirm: 'Example' })).statusCode, 200)
      assert.equal((await read()).statusCode, 404)
      const next = await conversation(wid)
      const [state] = await tenant(wid, (c) =>
        c.q(
          'select p.suppressed,i.consent from contacts p join identities i on i.contact_id=p.id where p.id=$1',
          [next.person.id]
        )
      )
      assert.deepEqual(state, { suppressed: true, consent: 'revoked' }, 'REVIEW_SUPPRESSION')
    })
  ))

test('review-reset reappointment does not reinstate an earlier password reset', () =>
  harness(async ({ wid, post }) =>
    fixture(async (_, admin) =>
      fixture(async (other, target) => {
        await pool.query('delete from members where workspace_id=$1 and user_id=$2', [other, target])
        await pool.query(
          "insert into members(workspace_id,user_id,role) values ($1,$2,'admin'),($1,$3,'agent')",
          [wid, admin, target]
        )
        const adminSession = await session(wid, admin)
        const issue = async () => {
          const result = await post('team/reset-password', { id: target }, adminSession)
          assert.equal(result.statusCode, 200)
          return result.json().url.split('#reset/')[1]
        }
        const redeem = (token: string) =>
          post('auth/reset', { email: target + '@example.test', next: id() + id(), token })
        const first = await issue()
        assert.equal((await post('team/change', { id: admin, role: 'viewer' })).statusCode, 200)
        assert.equal((await post('team/change', { id: admin, role: 'admin' })).statusCode, 200)
        assert.equal((await redeem(first)).statusCode, 403, 'REVIEW_RESET')
        assert.equal((await redeem(await issue())).statusCode, 200)
      })
    )
  ))

test('review-recovery concurrent rotations return a single active code set', () =>
  harness(async ({ owner, post }) => {
    const secret = generateTotpSecret()
    await pool.query('update users set mfa_secret=$2,mfa_enabled=true where id=$1', [owner, seal(secret)])
    const otp = { code: totpCode(secret) }
    const results = await Promise.all([post('auth/mfa/recovery', otp), post('auth/mfa/recovery', otp)])
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409], 'REVIEW_RECOVERY')
    const selected = results.find((r) => r.statusCode === 200).json().recoveryCodes
    const digests = await pool.query(
      'select digest from user_recovery_codes where user_id=$1 and used_at is null',
      [owner]
    )
    assert.equal(digests.rows.length, 10)
    assert.ok(
      selected.every((code: string) => digests.rows.some((row) => row.digest === hash(code.replace('-', ''))))
    )
  }))

test('review-isolation scoped export, stale workspace and staff-only API boundaries', () =>
  harness(async ({ wid, owner, post }) =>
    fixture(async (other, member) => {
      const [local] = await tenant(wid, (c) => c.q("insert into contacts(name) values('Local') returning id"))
      const [remote] = await tenant(other, (c) =>
        c.q("insert into contacts(name) values('Foreign') returning id")
      )
      const headers = await session(wid, owner)
      assert.equal((await post('contacts/detail', remote)).statusCode, 404)
      assert.equal((await post('contacts/portable', remote)).statusCode, 404)
      assert.equal(
        (await post('contacts/detail', local, { ...headers, 'x-ownvero-workspace': other })).statusCode,
        409,
        'REVIEW_CONTEXT'
      )
      assert.equal(
        (await post('contacts/export', {}, { ...headers, origin: 'https://example.invalid' })).statusCode,
        403,
        'REVIEW_ORIGIN'
      )
      const exported = await post('contacts/export')
      assert.equal(exported.statusCode, 200)
      assert.match(exported.json().csv, /Local/)
      assert.doesNotMatch(exported.json().csv, /Foreign/)
      await pool.query("insert into members(workspace_id,user_id,role) values($1,$2,'viewer')", [wid, member])
      const viewer = await session(wid, member)
      assert.equal((await post('contacts/export', {}, viewer)).statusCode, 403, 'REVIEW_EXPORT')
      assert.equal((await post('contacts/portable', local, viewer)).statusCode, 403)
      const key = await post('integrations/key', { name: 'Narrow', scopes: ['contacts/list'] })
      assert.equal(
        (await post('contacts/detail', local, { authorization: 'Bearer ' + key.json().key })).statusCode,
        403
      )
    })
  ))
