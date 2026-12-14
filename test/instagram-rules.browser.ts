import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { existsSync } from 'node:fs'
import { fixture } from './support'
import { instagramFixture, random } from './instagram-fixture'
import { buildAPI } from '../src/server/api'
import { hash, origin, pool, tenant } from '../src/server/core'
import { metaTransport } from '../src/server/instagram-meta'

// Serve local Next assets only. Browser API requests run against the real
// Fastify instance and PostgreSQL. No Meta or other external requests.
test('Creator activates a post-specific rule, adds another and edits only its own revision', async (t) => {
  const site = new URL(process.env.TEST_URL || 'http://127.0.0.1:3000')
  assert(['localhost', '127.0.0.1'].includes(site.hostname))
  const app = await buildAPI({ realtime: false })
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_BIN || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  try {
    await fixture(async (wid, uid) => {
      const { account } = await instagramFixture(wid)
      t.mock.method(metaTransport, 'request', async (url: string) => {
        assert.equal(new URL(url).pathname, '/v27.0/' + account + '/media')
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: [{ id: '987654321', caption: 'Winter guide', media_product_type: 'REELS' }],
          }),
        }
      })
      const key = random()
      await pool.query(
        "insert into sessions(id,user_id,workspace_id,expires_at) values($1,$2,$3,now()+interval '5 minutes')",
        [hash(key), uid, wid]
      )
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(12000)
      await page.route('**/*', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== site.origin) return route.abort()
        if (!url.pathname.startsWith('/api/')) return route.continue()
        if (url.pathname.endsWith('/live')) return route.fulfill({ status: 204 })
        const result = await app.inject({
          url: url.pathname + url.search,
          method: request.method() === 'POST' ? 'POST' : 'GET',
          payload: request.postData() || undefined,
          headers: {
            ...request.headers(),
            origin,
            cookie: (origin.startsWith('https:') ? '__Host-ovsession=' : 'ovsession=') + key,
          },
        })
        return route.fulfill({
          status: result.statusCode,
          contentType: 'application/json',
          body: result.rawPayload,
        })
      })
      const start = performance.now()
      await page.goto(site.origin + '/#channels/instagram')
      const panel = page.getByRole('dialog')
      await panel.getByLabel(/Keyword or phrase/).fill('PRICING')
      await panel.getByRole('button', { name: 'Discard unsaved edits' }).click()
      await expect(panel.getByLabel(/Keyword or phrase/)).toHaveValue('GUIDE')
      await panel.getByRole('button', { name: /Choose from recent/ }).click()
      await panel.getByLabel('Recent posts and reels').selectOption('987654321')
      await panel.getByLabel(/Link to include/).fill('https://example.com/guide')
      const axe = await new AxeBuilder({ page })
        .include('.ig-detail')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
      assert.deepEqual(
        axe.violations.map((v) => v.id),
        []
      )
      const activate = panel.getByRole('button', { name: 'Turn on automation' })
      await activate.click()
      await expect(panel.getByText('Rules · 1 active of 1')).toBeVisible()
      t.diagnostic(
        `Local scripted activation including axe check and edit discard: ${Math.round(performance.now() - start)} ms`
      )
      await panel.getByRole('button', { name: 'New rule' }).click()
      await panel.getByLabel('Start when').selectOption('story_mention')
      await panel.getByLabel('Private reply').fill('Thank you for mentioning us!')
      await activate.click()
      await expect(panel.getByText('Rules · 2 active of 2')).toBeVisible()
      await expect(panel.getByLabel('Start when')).toHaveValue('story_mention')
      await panel.getByRole('button', { name: 'Pause to edit' }).click()
      await expect(panel.getByText('Rules · 1 active of 2')).toBeVisible()
      await panel.getByRole('button', { name: 'Delete rule' }).click()
      await panel.getByRole('button', { name: 'Confirm delete' }).click()
      await expect(panel.getByText('Rules · 1 active of 1')).toBeVisible()
      await expect(panel.getByLabel(/Post or reel ID/)).toHaveValue('987654321')
      assert.equal(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth), true)
      const [rule] = await tenant(wid, (c) => c.q('select * from instagram_rules'))
      assert.ok(rule.enabled_at)
      assert.equal(rule.link, 'https://example.com/guide')
      assert.equal(rule.media_id, '987654321')
      assert.deepEqual(errors, [])
    })
  } finally {
    await browser.close()
    await app.close()
  }
})
