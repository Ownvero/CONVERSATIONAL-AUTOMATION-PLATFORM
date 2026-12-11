import { test, expect } from '@playwright/test'

test('agent playground quotes a real FAQ and escalates a sensitive request', async ({ page }) => {
  await page.goto('/#agents')
  await page.getByRole('button', { name: /^Studio concierge/ }).click()
  await expect(page.getByRole('heading', { name: 'Test Studio concierge' })).toBeVisible()
  const message = page.getByRole('textbox', { name: 'Customer message', exact: true })
  await message.fill('Do you offer gift wrapping?')
  await page.getByRole('button', { name: 'Run test' }).click()
  await expect(page.getByText(/We can wrap any order in recycled paper/)).toBeVisible()
  await expect(page.getByText('Do you offer gift wrapping?', { exact: true }).last()).toBeVisible()
  await message.fill('I want a refund')
  await page.getByRole('button', { name: 'Run test' }).click()
  await expect(page.getByText('Human review', { exact: true })).toBeVisible()
  await expect(page.getByText(/review and approve this sensitive request/)).toBeVisible()
  await page.getByRole('button', { name: 'View usage' }).click()
  await expect(page.getByRole('dialog', { name: 'Model usage' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New agent', exact: true }).click()
  await expect(page.getByLabel('Only quote matching knowledge in replies')).toBeChecked()
  await page.keyboard.press('Escape')
})

test('knowledge retrieval opens the matching source and previews text without saving', async ({ page }) => {
  await page.goto('/#knowledge')
  await page.getByLabel('Question', { exact: true }).fill('studio hours')
  await page.getByRole('button', { name: 'Find passages' }).click()
  const results = page.getByRole('region', { name: 'Knowledge search' })
  await results.getByRole('button', { name: /Studio opening hours/ }).click()
  const source = page.getByRole('dialog', { name: 'Edit source' })
  await expect(source.getByLabel('Source text')).toHaveValue(/Tuesday through Saturday/)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add source', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Add source' })
  await form.getByRole('button', { name: 'Document', exact: true }).click()
  await form.locator('input[type=file]').setInputFiles({
    name: 'Local hours.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('Open every Friday.'),
  })
  await expect(form.getByLabel('Source text')).toHaveValue('Open every Friday.')
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(form).toHaveCount(0)
})
