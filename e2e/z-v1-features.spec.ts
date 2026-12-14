import { test, expect } from '@playwright/test'

test('V1 completion journey: Guided Automation, 33+ Templates, Channel Registry, Inbox shortcuts and Settings security', async ({
  page,
}) => {
  test.setTimeout(60000)

  // 1. Guided Automation wizard (creator comment-to-DM without opening graph editor)
  await page.goto('/#automations')
  await expect(page.getByRole('heading', { name: 'Automations', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Guided setup/i }).click()
  const dialog = page.getByRole('dialog', { name: /Guided automation/i })
  await expect(dialog).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('guided-automation.png') })
  await dialog.getByRole('button', { name: /Instagram Comment to DM/i }).click()
  await dialog.getByLabel(/Trigger keywords/i).fill('GUIDE, LINK')
  await expect(dialog.getByText('Matches')).toBeVisible()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByText(/validated steps/i)).toBeVisible()
  await dialog.getByRole('button', { name: /Save draft/i }).click()
  await expect(dialog).toBeHidden()

  // 2. Templates gallery (30+ distinct cross-channel templates)
  await page.goto('/#templates')
  await expect(page.getByRole('heading', { name: 'Templates', exact: true })).toBeVisible()
  const cards = page.locator('.ed-template')
  const count = await cards.count()
  expect(count).toBeGreaterThanOrEqual(30)
  await page.screenshot({ path: test.info().outputPath('templates-gallery.png') })

  // 3. Versioned Provider Capability Registry on Channels
  await page.goto('/#channels')
  await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Compare capabilities' }).click()
  await expect(page.getByText(/2026\.12\.v1/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('channel-registry.png') })
  await page.keyboard.press('Escape')

  // 4. Unified Inbox keyboard shortcuts and saved view controls
  await page.goto('/#inbox')
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
  await expect(page.getByRole('dialog', { name: 'Inbox keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')

  // 5. Account Security panels (MFA + Active Sessions) in Settings
  await page.goto('/#settings')
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Two-factor authentication' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Active sessions' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('settings-security.png') })
})
