import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { seal, tenant } from '../src/server/core'
import { actions as channelActions } from '../src/server/channels.connect'
import { actions as igActions, matchRule } from '../src/server/instagram'

test('Instagram supports multiple concurrent rules with post/reel specificity, priority order and intent matching', async () => {
  await fixture(async (wid, uid) => {
    const prev = {
      login: process.env.INSTAGRAM_LOGIN,
      sends: process.env.INSTAGRAM_LIVE_SENDS,
      app: process.env.INSTAGRAM_META_APP_ID,
      cfg: process.env.INSTAGRAM_META_CONFIG_ID,
      sec: process.env.INSTAGRAM_META_APP_SECRET,
      ver: process.env.INSTAGRAM_VERIFY_TOKEN,
    }
    process.env.INSTAGRAM_LOGIN = 'unified'
    process.env.INSTAGRAM_LIVE_SENDS = 'true'
    process.env.INSTAGRAM_META_APP_ID = '111111'
    process.env.INSTAGRAM_META_CONFIG_ID = '222222'
    process.env.INSTAGRAM_META_APP_SECRET = 'secret_value_1234567890'
    process.env.INSTAGRAM_VERIFY_TOKEN = 'verify_token_1234567890'
    try {
      await tenant(wid, async (c) => {
        c.uid = uid
        const [conn] = await c.q(
          `insert into connections(channel,account,name,secret,status,config)
           values('instagram','17841400099','@creator',$1,'connected',$2) returning id`,
          [
            seal(JSON.stringify({ appId: '111111', configId: '222222', token: 'ig_tok_1234567890' })),
            { unified: true, subscribedAt: new Date().toISOString(), generation: 'g1' },
          ]
        )
        await c.q('insert into instagram_routes(account,connection_id) values($1,$2)', [
          '17841400099',
          conn.id,
        ])

        // 1. Primary fallback rule for any post
        await igActions['instagram/save'].run(c, {
          connectionId: conn.id,
          name: 'General Guide',
          keyword: 'GUIDE',
          message: 'Here is our general guide.',
          link: 'https://example.com/general',
          enabled: true,
        })

        // 2. Concurrent post-specific rule with higher specificity for reel 999888
        const reelRule = await igActions['instagram/save'].run(c, {
          connectionId: conn.id,
          createNew: true,
          name: 'Reel Launch Offer',
          mediaId: '999888',
          keyword: 'GUIDE',
          message: 'Here is the special Reel Launch guide!',
          link: 'https://example.com/reel-launch',
          priority: 10,
          enabled: true,
        })

        // 3. Concurrent intent rule for pricing inquiries
        const intentRule = await igActions['instagram/save'].run(c, {
          connectionId: conn.id,
          createNew: true,
          name: 'Pricing Intent',
          matchMode: 'intent',
          keyword: 'how much cost, send pricing',
          message: 'Here are our coaching packages.',
          link: 'https://example.com/pricing',
          priority: 20,
          enabled: true,
        })

        const list = await igActions['instagram/rules'].run(c, { connectionId: conn.id })
        assert.equal(list.length, 3)

        await c.q("update instagram_rules set enabled_at=now()-interval '5 seconds' where connection_id=$1", [
          conn.id,
        ])
        const now = new Date().toISOString()
        // Comment on specific reel matches reel-specific rule first
        const reelMatch = await matchRule(c, conn.id, 'Please send GUIDE', {
          commentId: 'c1',
          commentAt: now,
          mediaId: '999888',
        })
        assert.ok(reelMatch)
        assert.match(reelMatch.body, /Reel Launch guide/)

        // Comment on another post matches general rule
        const otherMatch = await matchRule(c, conn.id, 'GUIDE please', {
          commentId: 'c2',
          commentAt: now,
          mediaId: '111222',
        })
        assert.ok(otherMatch)
        assert.match(otherMatch.body, /general guide/)

        // Intent comment matches intent rule
        const intentMatch = await matchRule(c, conn.id, 'Hey how much does this cost?', {
          commentId: 'c3',
          commentAt: now,
          mediaId: '111222',
        })
        assert.ok(intentMatch)
        assert.match(intentMatch.body, /coaching packages/)

        // Delete one rule cleanly
        await igActions['instagram/delete'].run(c, { connectionId: conn.id, ruleId: intentRule.id })
        const afterDelete = await igActions['instagram/rules'].run(c, { connectionId: conn.id })
        assert.equal(afterDelete.length, 2)
        assert.ok(reelRule.id)
      })
    } finally {
      for (const [k, v] of Object.entries({
        INSTAGRAM_LOGIN: prev.login,
        INSTAGRAM_LIVE_SENDS: prev.sends,
        INSTAGRAM_META_APP_ID: prev.app,
        INSTAGRAM_META_CONFIG_ID: prev.cfg,
        INSTAGRAM_META_APP_SECRET: prev.sec,
        INSTAGRAM_VERIFY_TOKEN: prev.ver,
      })) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })
})

test('channels/registry, channels/whatsapp-signup and channels/list lifecycle states enforce contracts', async () => {
  await fixture(async (wid, uid) => {
    await tenant(wid, async (c) => {
      c.uid = uid
      const reg = await channelActions['channels/registry'].run(c, {})
      assert.ok(reg.version)
      assert.ok(reg.providers.instagram)
      assert.equal(reg.entitlements.tiktokBusinessMessaging, false)

      const signup = await channelActions['channels/whatsapp-signup'].run(c, {})
      assert.equal(signup.eligible, false)
      assert.match(signup.reason, /WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID/)

      await c.q(
        `insert into connections(channel,account,name,secret,status,config)
         values ('whatsapp','12345','WA Pending','','awaiting_approval','{}'),
                ('telegram','54321','TG Degraded','','degraded','{}')`
      )
      const list = await channelActions['channels/list'].run(c, {})
      assert.equal(list.find((r: any) => r.name === 'WA Pending')?.lifecycle, 'awaiting_approval')
      assert.equal(list.find((r: any) => r.name === 'TG Degraded')?.lifecycle, 'degraded')
    })
  })
})

test('registry distinguishes subscription, observed grants, disabled, expired and unknown accounts', async () => {
  await fixture(async (wid, uid) => {
    const old = process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED
    try {
      process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED = 'true'
      await tenant(wid, async (c) => {
        c.uid = uid
        const grantedScopes = ['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments']
        const config = {
          unified: true,
          grantedScopes,
          subscribedFields: ['messages', 'live_comments'],
          sensitive: 'must-be-omitted',
        }
        for (const [name, overrides] of Object.entries({
          active: {},
          unknown: { grantedScopes: null },
          expired: { expiresAt: '2020-01-01T00:00:00Z' },
          partial: { grantedScopes: grantedScopes.slice(0, 2) },
          unsubscribed: { subscribedFields: ['comments'] },
        })) {
          await c.q(
            "insert into connections(channel,account,name,secret,status,config) values('instagram',$1,$1,'must-be-omitted','connected',$2)",
            [name, { ...config, ...overrides }]
          )
        }
        const get = async () => (await channelActions['channels/registry'].run(c, {})).instagramAccounts
        const accounts = await get()
        assert.equal(accounts.length, 5)
        assert.deepEqual(
          accounts.filter((a: any) => a.canReceiveLiveComments).map((a: any) => a.name),
          ['active']
        )
        assert.equal(accounts.find((a: any) => a.name === 'unknown').grantedScopes, null)
        assert.equal(accounts.find((a: any) => a.name === 'partial').messagingGrantsConfirmed, true)
        assert(!JSON.stringify(accounts).includes('must-be-omitted'))
        process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED = 'false'
        assert(!(await get()).some((a: any) => a.canReceiveLiveComments))
      })
    } finally {
      if (old === undefined) delete process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED
      else process.env.INSTAGRAM_LIVE_COMMENTS_ENTITLED = old
    }
  })
})
