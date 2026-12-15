import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

Object.assign(process.env, {
  APP_ORIGIN: 'https://workspace.example.com',
  PREVIEW: 'false',
  INSTAGRAM_LOGIN: '',
  META_APP_ID: '424242',
})
const { tenant } = await import('../src/server/core')
const { fixture } = await import('./support')
const { actions, instagramAppIdHint } = await import('../src/server/channels.connect')

const appSecret = randomBytes(24).toString('hex')
const verifyToken = randomBytes(24).toString('hex')

test('Instagram Business Login sends the Instagram app ID and refuses a known Meta app ID', async () =>
  fixture(async (wid, uid) =>
    tenant(wid, async (c) => {
      c.uid = uid
      const begin = actions['channels/oauth'].run
      await assert.rejects(
        begin(c, { channel: 'instagram', appId: ' 424242 ', appSecret, verifyToken }),
        (e: any) => e.message === instagramAppIdHint
      )
      const { url } = await begin(c, { channel: 'instagram', appId: '1789', appSecret, verifyToken })
      const u = new URL(url)
      assert.equal(u.origin + u.pathname, 'https://www.instagram.com/oauth/authorize')
      assert.equal(u.searchParams.get('client_id'), '1789')
      assert.equal(u.searchParams.get('redirect_uri'), 'https://workspace.example.com/api/v1/channels/oauth')
      assert.equal(u.searchParams.get('response_type'), 'code')
      assert.equal(
        u.searchParams.get('scope'),
        'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments'
      )
      assert(!url.includes(appSecret))
      // Messenger keeps using the Meta app ID.
      const fb = await begin(c, { channel: 'messenger', appId: '424242', appSecret, verifyToken })
      assert.equal(new URL(fb.url).searchParams.get('client_id'), '424242')
    })
  ))
