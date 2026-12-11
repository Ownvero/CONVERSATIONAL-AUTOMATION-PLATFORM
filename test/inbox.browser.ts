import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { buildAPI } from '../src/server/api'
import { actions } from '../src/server/inbox'
import { id, origin, tenant } from '../src/server/core'
import { dispatch } from '../src/server/deliveries'

// Chromium makes real cross-origin requests. Intercept every request locally so this
// test neither needs a public website nor shares a browser profile with a developer.
test('cross-origin website chat and the agent inbox share one private thread', async () =>
  fixture(async (wid, uid) => {
    const browser = await chromium.launch({
      headless: true,
      executablePath:
        process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    })
    const app = await buildAPI()
    try {
      const site = 'http://localhost:31987'
      const run = (key: string, body: any = {}) =>
        tenant(wid, async (c) => {
          c.uid = uid
          return actions['inbox/' + key].run(c, body)
        })
      const config = {
        title: 'Customer support',
        welcome: 'Hello, how can we help?',
        sites: [site],
        color: '#5845da',
        side: 'left',
      }
      await run('widget-save', { config, enabled: true })
      const page = await browser.newPage({ viewport: { width: 375, height: 667 } })
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.setDefaultTimeout(9000)
      await page.route('**/*', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin === site)
          return route.fulfill({
            contentType: 'text/html',
            body:
              '<!doctype html><html lang="en"><head><title>Shop</title></head><body><script async src="' +
              origin +
              '/api/v1/widget/' +
              wid +
              '/loader.js"></script></body></html>',
          })
        if (url.origin !== origin) return route.abort()
        const result = await app.inject({
          url: url.pathname + url.search,
          method: request.method() === 'POST' ? 'POST' : 'GET',
          payload: request.postData() || undefined,
          headers: request.headers(),
        })
        const headers = Object.fromEntries(Object.entries(result.headers).map(([k, v]) => [k, String(v)]))
        await route.fulfill({ status: result.statusCode, headers, body: result.rawPayload })
      })
      await page.goto(site)
      const open = page.getByRole('button', { name: 'Open chat' })
      await open.click()
      const frame = page.frameLocator('iframe')
      await frame.getByText(config.welcome).waitFor()
      const message = frame.getByRole('textbox')
      await message.fill('Question from customer')
      await message.press('Enter')
      await frame.getByText('Question from customer').waitFor()
      const conversation = (await run('list')).conversations[0]
      assert.equal(conversation.last.body, 'Question from customer')
      await run('send', { id: conversation.id, key: id(), note: true, body: 'Agent-only information' })
      const out = await run('send', { id: conversation.id, key: id(), body: 'Answer from support' })
      await dispatch(wid, out.id, 1)
      await frame.getByRole('button', { name: 'Close chat' }).click()
      await open.click()
      await frame.getByText('Answer from support').waitFor()
      assert.equal(await frame.getByText('Agent-only information').count(), 0)
      await page.reload()
      await open.click()
      await frame.getByText(config.welcome).waitFor()
      await frame.getByText('Question from customer').waitFor()
      await frame.getByRole('button', { name: 'Start a new chat on this device' }).click()
      await frame.getByRole('button', { name: 'Confirm and forget this chat on this device' }).click()
      await frame.getByText(config.welcome).waitFor()
      assert.equal(await frame.getByText('Question from customer').count(), 0)
      assert.deepEqual(errors, [])
    } finally {
      await app.close()
      await browser.close()
    }
  }))
