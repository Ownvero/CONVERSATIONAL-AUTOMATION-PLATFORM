import { test, expect } from '@playwright/test'

test('agents filter a website conversation, protect draft notes and inspect the response report', async ({
  page,
}) => {
  await page.goto('/#inbox')
  await page.getByRole('button', { name: 'Filter conversations' }).click()
  const filters = page.getByRole('dialog', { name: 'Filter conversations' })
  await filters.getByRole('combobox', { name: 'Channel' }).selectOption('webchat')
  await filters.getByRole('button', { name: 'Apply filters' }).click()
  await page
    .getByRole('button', { name: /Noah Carter/ })
    .first()
    .click()
  const thread = page.getByRole('region', { name: 'Conversation with Noah Carter' })
  await expect(thread.getByText('Can you help me change my order?', { exact: true })).toBeVisible()
  await thread.getByRole('button', { name: 'Note', exact: true }).click()
  await thread.getByRole('textbox', { name: 'Internal note' }).fill('Confirm the order number internally')
  await thread.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(thread.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('')
  await thread.getByRole('button', { name: 'Saved replies' }).click()
  await expect(page.getByRole('dialog', { name: 'Saved replies' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Response time' }).click()
  await expect(
    page.getByRole('dialog', { name: 'First response time' }).getByRole('columnheader', { name: 'Median' })
  ).toBeVisible()
})
