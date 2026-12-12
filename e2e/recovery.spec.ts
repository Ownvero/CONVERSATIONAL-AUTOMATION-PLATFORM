import { test, expect } from '@playwright/test'

test('the shell recovers from a startup outage and a network drop without losing its page', async ({
  page,
  context,
}) => {
  await page.route(
    '**/api/v1/account/me',
    (route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } }),
    { times: 1 }
  )
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Can’t reach your workspace' })).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  const unread = page.getByRole('button', { name: /^Unread/ }).first()
  await expect(unread).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText(/You’re offline/)).toBeVisible()
  const recovered = page.waitForResponse((r) => r.url().endsWith('/dashboard/feed') && r.ok())
  await context.setOffline(false)
  await recovered
  await expect(page.getByText(/You’re offline/)).toHaveCount(0)
  await unread.click()
  await expect(page.getByRole('button', { name: 'Unread', pressed: true })).toBeVisible()
  await expect(page.locator('.ov-error')).toHaveCount(0)
})
test('a changed account locks the old tab, clears its drafts and only resumes after a reload', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByLabel('Report period')).toBeVisible()
  await page.evaluate(() => sessionStorage.setItem('ownvero:inbox-draft:test', 'example'))
  let guarded = false
  await page.route('**/api/v1/dashboard/feed', async (route) => {
    const headers = route.request().headers()
    guarded = !!headers['x-ownvero-user'] && !!headers['x-ownvero-workspace']
    await route.fulfill({ status: 409, json: { sessionChanged: true, error: 'Session changed.' } })
  })
  await page.evaluate(() => window.dispatchEvent(new Event('ownvero-change')))
  await expect(page.getByRole('heading', { name: 'Your workspace changed' })).toBeVisible()
  expect(guarded).toBe(true)
  expect(await page.evaluate(() => sessionStorage.getItem('ownvero:inbox-draft:test'))).toBeNull()
  await page.unroute('**/api/v1/dashboard/feed')
  await page.getByRole('button', { name: 'Open active workspace' }).click()
  await expect(page.getByLabel('Report period')).toBeVisible()
})
