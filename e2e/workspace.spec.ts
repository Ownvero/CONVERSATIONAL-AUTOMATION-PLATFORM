import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
const pages = [
  'overview',
  'automations',
  'inbox',
  'contacts',
  'campaigns',
  'growth',
  'sales',
  'agents',
  'knowledge',
  'analytics',
  'templates',
  'channels',
  'integrations',
  'settings',
]
test('navigate the whole workspace with desktop and mobile accessibility checks', async ({ page }) => {
  test.setTimeout(360000)
  const errors: string[] = []
  const violations: any[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/account/me')) errors.push(r.status() + ' ' + r.url())
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 940 })
    if (width === 390) await page.getByRole('button', { name: 'Toggle color theme' }).click()
    for (const route of pages) {
      if (width === 390) await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.locator('nav a[href="#' + route + '"]').click()
      await page.waitForFunction((r) => location.hash === '#' + r, route)
      await page.waitForTimeout(400)
      await expect(page.locator('main h1')).toBeVisible()
      await expect(page.locator('main .ov-loading')).toHaveCount(0)
      await expect(page.locator('main .ov-error')).toHaveCount(0)
      const overflow = await page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth)
      if (overflow > 2) errors.push(route + ' overflow ' + overflow + 'px at ' + width)
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
      for (const v of results.violations)
        violations.push({
          route,
          width,
          id: v.id,
          count: v.nodes.length,
          sample: v.nodes[0].target,
          summary: v.nodes[0].failureSummary,
        })
    }
  }
  console.log(JSON.stringify({ errors, violations }))
  expect(errors).toEqual([])
  expect(violations).toEqual([])
})
test('dashboard date selection, workspace finder and integrations', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Report period').selectOption('7')
  await expect(page.getByText('Messages sent', { exact: true }).first()).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('textbox').fill('Sofia Bennett')
  await page.getByRole('button', { name: /Sofia Bennett.*contacts/i }).click()
  await expect(page.getByRole('dialog', { name: 'Contact details' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('nav a[href="#integrations"]').click()
  await page.getByRole('button', { name: 'Create key' }).click()
  await expect(page.getByRole('dialog').getByText('flows · webhook')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('nav a[href="#settings"]').click()
  await page.getByRole('button', { name: 'Delivery & jobs' }).click()
  await expect(page.getByText('No uncertain deliveries.')).toBeVisible()
})
