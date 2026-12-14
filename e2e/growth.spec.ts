import { test, expect } from '@playwright/test'
test('Growth opens an editable draft and filters the report without enabling sends', async ({ page }) => {
  await page.goto('/#growth')
  await expect(page.getByRole('heading', { name: 'Growth', exact: true })).toBeVisible()
  const preset = page.getByLabel('Workspace preset')
  for (const name of ['Ecommerce', 'Services', 'Agencies', 'Creators']) {
    await preset.selectOption(name)
    await expect(page.locator('.growth-line')).toHaveCount(4)
  }
  await page.getByRole('button', { name: /Create draft for Brand partnership/ }).click()
  await expect(page).toHaveURL(/#automations\/[a-f0-9-]{36}/)
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await page.goto('/#analytics')
  await expect(page.getByRole('heading', { name: 'Conversation funnel' })).toBeVisible()
  await page.getByLabel('Acquisition').selectOption('instagram')
  await page.getByLabel('Lead score').selectOption('25')
  await page.getByRole('combobox', { name: 'Outcome', exact: true }).selectOption('stripe')
  await expect(page.locator('.fn-step')).toHaveCount(4)
  await expect(page.getByText('Gross payments', { exact: true })).toBeVisible()
  await page.getByText(/Workspace diagnostics/).click()
  await expect(page.getByText(/Across all channels in the report period/)).toBeVisible()
})
