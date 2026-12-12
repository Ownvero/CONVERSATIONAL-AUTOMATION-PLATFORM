import { expect, test } from '@playwright/test'

test('mobile finder navigates by keyboard, recovers from empty matches and opens a message thread', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  await page.keyboard.press('Control+k')
  const modal = page.getByRole('dialog', { name: 'Search workspace' })
  const input = modal.getByRole('textbox')
  await expect(input).toBeFocused()
  await input.press('ArrowUp')
  await expect(modal.getByRole('button', { name: /Settings.*Page/ })).toHaveAttribute('aria-current', 'true')
  await expect(modal.getByRole('button', { name: /Settings.*Page/ })).toBeInViewport()
  await input.fill('no-such-contact-or-message-751')
  await expect(modal.getByText(/No matches found/)).toBeVisible()
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(modal).toBeVisible()
  await input.fill('studio tour on Instagram')
  const result = modal.getByRole('button', { name: /Sofia Bennett.*Inbox/i })
  await expect(result).toHaveAttribute('aria-current', 'true')
  await expect(result.locator('mark')).toHaveText('studio tour on Instagram')
  await input.press('Enter')
  await expect(page.getByRole('region', { name: 'Conversation with Sofia Bennett' })).toBeVisible()
})
