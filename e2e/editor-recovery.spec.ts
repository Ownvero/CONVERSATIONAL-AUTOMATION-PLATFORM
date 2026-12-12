import { test, expect } from '@playwright/test'

test('save failure and revision conflict keep edits until the user confirms discard', async ({ page }) => {
  // Exercise the real editor without modifying the shared seeded automation.
  let status = 503
  await page.route('**/api/v1/flows/save', (route) =>
    route.fulfill({
      status,
      json: { error: status === 503 ? 'Save temporarily unavailable' : 'Draft changed' },
    })
  )
  await page.goto('/#automations')
  await page.getByText('Comment to DM', { exact: true }).first().click()
  const name = page.getByLabel('Automation name', { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(name).toHaveValue('Comment to DM')
  await name.fill('Local GUIDE edits')
  await expect(button('Retry save')).toBeVisible()
  status = 409
  await button('Retry save').click()
  await expect(button('Save a copy')).toBeVisible()
  await expect(button('Publish')).toBeDisabled()
  await button('Load latest').click()
  await button('Cancel').click()
  await expect(name).toHaveValue('Local GUIDE edits')
  await button('Load latest').click()
  await button('Discard and load latest').click()
  await expect(name).toHaveValue('Comment to DM')
  await expect(button('Undo')).toBeDisabled()
  await expect(button('Publish')).toBeEnabled()
  await expect(button('Load latest')).toHaveCount(0)
})
