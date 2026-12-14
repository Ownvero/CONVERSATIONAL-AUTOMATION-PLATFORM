import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { simulate, type Graph } from '../src/shared/graph'

// These journeys write demo records. Never target an external site or a live workspace.
test.beforeEach(async ({ page, baseURL }) => {
  test.setTimeout(90000)
  const origin = new URL(baseURL!)
  test.skip(!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname), 'Local preview only')
  const config = await page.request.get('/api/v1/auth/config', { maxRedirects: 0 })
  expect(config.ok()).toBe(true)
  expect(await config.json()).toMatchObject({ preview: true })
  const me = page.waitForResponse((r) => r.url().endsWith('/api/v1/account/me') && r.ok())
  await page.goto('/')
  expect(await (await me).json()).toMatchObject({ preview: true, workspace: { demo: true } })
})

async function timed(task: string, run: () => Promise<void>) {
  await test.step(task, async () => {
    const start = performance.now()
    await run()
    const record = {
      task,
      browser: test.info().project.use.browserName,
      ms: Math.round(performance.now() - start),
    }
    console.log('demo-task', JSON.stringify(record))
    await test.info().attach(task, { body: JSON.stringify(record), contentType: 'application/json' })
  })
}
const buttons = (page: Page) => (name: string) => page.getByRole('button', { name, exact: true })

test('review and roll back a published workflow after a local diagnostic run', async ({ page }) => {
  const button = buttons(page)
  const dialog = page.getByRole('dialog')
  const graph = page.locator('.react-flow__node')
  const code = 'TOPIC' + Date.now()
  const title = 'Workshop ' + code
  const publish = async (version: number) => {
    await button('Publish').click()
    await expect(dialog).toContainText('This demo keeps messages local.')
    await expect(dialog).toContainText('New runs will use version ' + version)
    await button('Publish version').click()
    await expect(dialog).toBeHidden()
  }
  await page.goto('/#automations/new')
  await timed('Generate and save a reviewed Instagram draft', async () => {
    await button('Describe it').click()
    await dialog
      .getByLabel('What should happen?')
      .fill('When someone comments ' + code + ' on Instagram, reply "Which topic interests you?"')
    await button('Generate draft').click()
    await expect(dialog.getByText('Which topic interests you?')).toBeVisible()
    await expect(dialog.getByText(/No external delivery/)).toBeVisible()
    await button('Save as draft').click()
    await expect(graph).toHaveCount(2)
  })
  await page.getByLabel('Automation name', { exact: true }).fill(title)
  await publish(1)
  await timed('Review and save natural-language changes', async () => {
    await button('Describe changes').click()
    await dialog.getByLabel('What should change?').fill('Wait for their reply\nAdd tag "Topic request"')
    await button('Review changes').click()
    await expect(dialog).toContainText('Review 2 changes')
    await button('Apply to draft').click()
    await expect(graph).toHaveCount(4)
    await button('Save draft').click()
    await expect(button('Save draft')).toHaveText('Saved')
  })
  await publish(2)
  const simulator = page.getByRole('complementary', { name: 'Simulator' })
  const writes: string[] = []
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    // Both background refreshes are read-only POSTs.
    if (request.method() === 'POST' && !/\/(dashboard\/feed|flows\/get)$/.test(request.url())) {
      writes.push(new URL(request.url()).pathname)
      return route.abort()
    }
    return route.continue()
  })
  await timed('Diagnose a trigger mismatch and verify the corrected trace', async () => {
    await button('Test').click()
    await simulator.getByLabel('Trigger text').fill('UNRELATED')
    await button('Start preview').click()
    await expect(simulator).toContainText('does not match your trigger')
    await simulator.getByLabel('Trigger text').fill(code)
    await button('Start preview').click()
    await expect(simulator).toContainText('Waiting for a reply')
    await simulator.getByLabel('Test reply', { exact: true }).fill('Watercolours')
    await button('Send test reply').click()
    await button('Trace').click()
    await expect(simulator).toContainText('Tag added')
    await button('Close panel').click()
  })
  await page.unroute('**/api/v1/**')
  expect(writes).toEqual([])
  await timed('Restore version 1 and publish as version 3', async () => {
    await button('Version history').click()
    await dialog.getByRole('button', { name: /Version 1/ }).click()
    await expect(dialog).toContainText(code)
    await button('Restore as draft').click()
    await expect(graph).toHaveCount(2)
    await publish(3)
    await button('Version history').click()
    for (const [index, steps] of [
      [1, 2],
      [2, 4],
      [3, 2],
    ]) {
      await expect(dialog.getByRole('button', { name: 'Version ' + index })).toContainText(steps + ' steps')
    }
    await page.keyboard.press('Escape')
  })
  await page.goto('/#automations')
  await button('Pause ' + title).click()
  await expect(button('Resume ' + title)).toBeVisible()
})

test('use a tablet keyboard to find a thread and pause automation with reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#inbox')
  const queue = page.getByRole('region', { name: 'Conversation queue' })
  const search = queue.getByRole('searchbox')
  const row = queue.getByRole('button', { name: /Noah Carter/ }).first()
  const thread = page.getByRole('region', { name: 'Conversation with Noah Carter' })
  await expect(row).toBeVisible()
  await timed('Find a customer and take over by keyboard', async () => {
    await page.keyboard.press('/')
    await expect(search).toBeFocused()
    await page.keyboard.insertText('Noah Carter')
    await expect(queue.getByRole('button', { name: /James Wilson/ })).toHaveCount(0)
    await expect(row).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(row).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(thread.getByRole('button', { name: 'Take over' })).toBeVisible()
    await page.keyboard.press('t')
    await expect(thread).toContainText('Human takeover · Automations paused')
    await expect(thread.getByRole('button', { name: 'Allow automation' })).toBeVisible()
    await expect(thread.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
  })
  await page.keyboard.press('t')
  await expect(thread.getByRole('button', { name: 'Take over' })).toBeVisible()
  await expect(page.locator('main')).toBeVisible()
  await expect
    .poll(() => page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(2)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  const reduced = await thread.getByRole('button', { name: 'Take over' }).evaluate((button) => {
    const style = getComputedStyle(button)
    return [style.animationDuration, style.transitionDuration].every((durations) =>
      durations.split(',').every((value) => Number.parseFloat(value) <= 0.001)
    )
  })
  expect(reduced).toBe(true)
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(audit.violations).toEqual([])
  // A 1280 x 960 window at 200% browser zoom has a 640 x 480 CSS layout viewport.
  await page.setViewportSize({ width: 640, height: 480 })
  await page.keyboard.press('Control+k')
  const finder = page.getByRole('dialog', { name: 'Search workspace' })
  await expect(finder.getByRole('textbox', { name: 'Search' })).toBeFocused()
  await page.keyboard.insertText('Analytics')
  await expect(finder.getByRole('status')).toContainText('Analytics, Page')
  await expect(finder.getByRole('textbox', { name: 'Search' })).toHaveAttribute('aria-controls', /.+/)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Conversation funnel' })).toBeVisible()
  await expect
    .poll(() => page.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(2)
  const outcome = page.getByRole('combobox', { name: 'Outcome', exact: true })
  await expect(outcome).toBeVisible()
  if (test.info().project.use.browserName === 'chromium') {
    // Also exercise pinch magnification separately from layout reflow.
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2)
    await outcome.focus()
    await page.keyboard.press('End')
    await expect(outcome).toHaveValue('stripe')
    await session.detach()
  }
})

test('create a sales adviser with a zero token budget and preview escalation', async ({ page }) => {
  await page.goto('/#agents')
  const dialog = page.getByRole('dialog')
  const button = buttons(page)
  const name = 'Workshop adviser ' + Date.now()
  const playground = page.getByRole('region', { name: 'Agent playground' })
  await timed('Set up an Instagram sales adviser and test a custom quote', async () => {
    await button('New agent').click()
    await dialog.getByLabel('Specialist starting point').selectOption('Sales adviser')
    await dialog.getByLabel('Agent name').fill(name)
    await dialog.getByLabel('Monthly token limit').fill('0')
    await dialog.getByLabel('Channel access').selectOption('selected')
    await dialog.getByLabel('Instagram').check()
    await button('Create agent').click()
    await expect(playground.getByRole('heading', { name: 'Test ' + name })).toBeVisible()
    await expect(playground.getByLabel('Preview channel')).toHaveValue('instagram')
    await playground.getByLabel('Task').selectOption('qualify')
    await playground.getByLabel('Customer message').fill('Can we get a custom quote for 20 people?')
    await button('Run test').click()
    await expect(playground.getByText('Human review', { exact: true })).toBeVisible()
  })
  await button('Edit ' + name).click()
  await expect(dialog.getByLabel('Monthly token limit')).toHaveValue('0')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await button('Delete permanently').click()
  await expect(dialog).toBeHidden()
})

test('qualify a prospect, book a service and inspect the CRM and analytics evidence', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  const button = buttons(page)
  const id = Date.now()
  const service = 'Consultation ' + id
  const calendar = 'Workshop room ' + id
  const slot = page.getByRole('article').filter({ hasText: calendar })
  const start = new Date(Date.now() + 2 * 86400000)
  start.setUTCHours(13, 0, 0, 0)
  const customer = 'Noah Carter'
  const selectCustomer = async () => {
    await dialog.getByLabel('Find a contact').fill('studio.10004@example.test')
    const choices = dialog.getByRole('combobox', { name: 'Contact', exact: true })
    const choice = choices.getByRole('option', { name: /Noah Carter · studio.10004@example.test/ })
    await expect(choice).toBeAttached()
    await choices.selectOption({ label: 'Noah Carter · studio.10004@example.test' })
  }
  await page.goto('/#sales')
  await button('Catalogue').click()
  await button('Add item').click()
  await dialog.getByLabel('Type').selectOption('service')
  await dialog.getByLabel('Name').fill(service)
  await dialog.getByLabel('Price').fill('160')
  await button('Save').click()
  await page
    .getByRole('article')
    .filter({ hasText: service })
    .getByRole('button', { name: 'Add availability' })
    .click()
  await dialog.getByLabel('Calendar name').fill(calendar)
  await dialog.getByLabel('Starts in').fill(start.toISOString().slice(0, 16))
  await dialog.getByRole('button', { name: 'Add availability' }).click()
  await expect(slot).toContainText('Available')
  await button('Pipeline').click()
  await button('New pipeline').click()
  await dialog.getByLabel('Pipeline name').fill('Workshop ' + id)
  await button('Save').click()
  await timed('Qualify a prospect and reserve a calendar slot', async () => {
    await button('New opportunity').click()
    await dialog.getByLabel('Opportunity name').fill(service)
    await selectCustomer()
    await dialog.getByLabel('Estimated value').fill('160')
    await dialog.getByLabel('Stage').selectOption({ label: 'Qualified' })
    for (const field of ['Budget', 'Decision maker', 'Need', 'Timeline']) {
      await dialog.getByRole('checkbox', { name: field }).check()
    }
    await button('Save').click()
    const lead = page.getByRole('article').filter({ hasText: service })
    await expect(lead).toContainText('100% qualified')
    await expect(lead).toContainText('160.00 GBP estimated')
    await button('Calendar').click()
    await slot.getByRole('button', { name: 'Book' }).click()
    await selectCustomer()
    await button('Book appointment').click()
    await expect(slot.getByRole('button', { name: customer })).toBeVisible()
  })
  await timed('Check the booking record and separate it from payment', async () => {
    await slot.getByRole('button', { name: customer }).click()
    await expect(dialog).toContainText('Calendar booking')
    await expect(dialog).toContainText('No payment recorded')
    await dialog.getByRole('button', { name: 'Activity' }).click()
    await expect(dialog).toContainText(service + ' · ' + calendar)
    await page.keyboard.press('Escape')
    await page.goto('/#analytics')
    const funnel = page.getByRole('region', { name: 'Conversion funnel' })
    await funnel.getByLabel('Outcome').selectOption('calendar')
    await expect(funnel.getByText('People with a confirmed outcome')).toBeVisible()
    await expect(funnel.getByText('Gross payments')).toHaveCount(0)
    await expect(funnel.locator('dd').first()).toHaveText(/^[1-9]/)
    await funnel.getByLabel('Outcome').selectOption('stripe')
    await expect(funnel.getByText('Gross payments')).toBeVisible()
    await expect(funnel.locator('dd').first()).toHaveText('0')
  })
  await page.goto('/#sales')
  await slot.getByRole('button', { name: 'Cancel' }).click()
  await button('Cancel appointment').click()
  await expect(slot).toContainText('Available')
})

test('preview consent exclusions and schedule a single demo test without broadcasting', async ({ page }) => {
  const name = 'Watercolour class ' + Date.now()
  const button = buttons(page)
  const dialog = page.getByRole('dialog')
  await page.goto('/#campaigns')
  await expect(page.getByRole('columnheader', { name: 'Simulated messages' })).toBeVisible()
  // Even a future change to these buttons cannot launch a full campaign in this journey.
  const creates: string[] = []
  await page.route('**/api/v1/campaigns/create', (route) => {
    const body = route.request().postDataJSON()
    creates.push(body.mode)
    if (body.mode !== 'test' || !body.identityId || body.name !== name) return route.abort()
    return route.continue()
  })
  await timed('Review marketing eligibility and queue one demo recipient', async () => {
    await button('New campaign').click()
    await dialog.getByLabel('Campaign name').fill(name)
    const accounts = dialog.getByLabel('Send from')
    const email = await accounts
      .getByRole('option', { name: /^Email ·/ })
      .first()
      .getAttribute('value')
    if (!email) throw new Error('Missing preview email account')
    await accounts.selectOption(email)
    await dialog.getByLabel('Subject').fill('Workshop invitation')
    await dialog
      .getByLabel('Message', { exact: true })
      .fill('Hi {{first_name}}, would you like to join our watercolour workshop?')
    await dialog.getByLabel('Require admin approval').check()
    await button('Preview campaign').click()
    await expect(dialog).toContainText('Demo mode keeps all messages in this workspace.')
    await expect(dialog).toContainText('Starts after approval')
    await expect(button('Request approval')).toBeVisible()
    const metric = async (label: string) =>
      Number(
        (
          await dialog.locator('.crm-numbers div').filter({ hasText: label }).locator('strong').innerText()
        ).replaceAll(',', '')
      )
    const eligible = await metric('Eligible')
    const excluded = await metric('Excluded')
    expect(eligible).toBeGreaterThan(0)
    expect(excluded).toBeGreaterThan(0)
    expect(eligible + excluded).toBe(await metric('Matched contacts'))
    await expect(dialog).toContainText('Unsubscribe')
    await expect(dialog).not.toContainText('{{first_name}}')
    await button('Test with one contact').click()
    await expect(dialog).toContainText('A test send does not wait for campaign approval.')
    await expect(dialog).toContainText('@example.test')
    const queued = page.waitForResponse((r) => r.url().endsWith('/campaigns/create'))
    await button('Confirm test send').click()
    expect(await (await queued).json()).toMatchObject({ count: 1, status: 'scheduled' })
    expect(creates).toEqual(['test'])
    await expect(dialog.getByRole('button', { name: 'Test with one contact' })).toBeVisible()
  })
  await page.keyboard.press('Escape')
  await page.reload()
  const row = page.getByRole('row').filter({ hasText: name })
  await expect(row).toContainText('Test · Broadcast')
  await expect(row.getByRole('cell').nth(2)).toHaveText('1')
  await expect(row.getByRole('cell').nth(4)).toHaveText('0')
  if (process.env.CHECK_DEMO_WORKER === '1') {
    await expect(async () => {
      await page.reload()
      await expect(row.getByRole('cell').nth(3)).toHaveText('1', { timeout: 1200 })
    }).toPass({ timeout: 30000 })
    await row.getByRole('button').click()
    await expect(
      dialog.getByRole('table').first().getByRole('cell', { name: 'demo', exact: true })
    ).toBeVisible()
    await expect(dialog).toContainText('No recorded conversions')
  }
})

test('repair a failed contact update and safely replay the original input once', async ({ page }) => {
  test.skip(process.env.CHECK_DEMO_WORKER !== '1', 'Requires an isolated preview worker')
  const dialog = page.getByRole('dialog')
  const button = buttons(page)
  const name = 'Stage repair ' + Date.now()
  // Arrange a genuine worker failure using only the public workspace API. No channel
  // identity is attached, and this graph only updates a fictional contact's stage.
  const post = async (path: string, data: object) => {
    const r = await page.request.post('/api/v1/' + path, {
      data,
      headers: { origin: new URL(page.url()).origin, 'x-ownvero': '1' },
    })
    expect(r.ok(), path + ' ' + r.status()).toBe(true)
    return r.json()
  }
  const contact = await post('contacts/add', { name })
  const draft: Graph = {
    nodes: [
      { id: 'start', type: 'trigger', position: { x: 0, y: 0 }, data: { event: 'webhook', source: name } },
      {
        id: 'stage',
        type: 'update',
        position: { x: 0, y: 180 },
        data: { field: 'stage', value: '{{fields.nextStage}}' },
      },
    ],
    edges: [{ id: 'next', source: 'start', target: 'stage', sourceHandle: 'next' }],
  }
  const failed = simulate(draft, { text: '', contact: { stage: 'Lead' } })
  expect(failed.steps.at(-1)).toMatchObject({
    port: 'error',
    detail: 'The new value fails contact validation for stage',
  })
  expect(failed.vars.contact.stage).toBe('Lead')
  const repaired = simulate(draft, {
    text: '',
    contact: { stage: 'Lead', fields: { nextStage: 'Qualified' } },
  })
  expect(repaired.vars.contact.stage).toBe('Qualified')
  const { id, revision } = await post('flows/save', { name, draft })
  await post('flows/publish', { id, revision })
  const event = { name, eventId: name, contactId: contact.id }
  await post('flows/webhook', event)
  await post('flows/webhook', event)
  const inspect = async () => {
    await page.goto('/#automations/' + id)
    await button('Execution history').click()
    await dialog.getByRole('combobox', { name: 'Execution status' }).selectOption('failed')
    const failed = dialog.getByRole('button', { name: new RegExp(name) })
    await expect(failed).toHaveCount(1)
    await failed.click()
    await expect(dialog).toContainText('The new value fails contact validation for stage')
  }
  await timed('Diagnose a failed run, correct its input and replay it', async () => {
    await inspect()
    await page.keyboard.press('Escape')
    await page.goto('/#contacts/' + contact.id)
    await button('Edit profile').click()
    await button('Add field').click()
    await dialog.getByLabel('Field name').fill('nextStage')
    await dialog.getByLabel('Value').fill('Qualified')
    await button('Save changes').click()
    await expect(dialog).toContainText('nextStage')
    await page.keyboard.press('Escape')
    await inspect()
    await button('Replay').click()
    await expect(dialog).toContainText('Contact updates or other actions can repeat.')
    await button('Replay run').click()
    await expect(dialog.getByText('Completed', { exact: true }).first()).toBeVisible({ timeout: 20000 })
    await expect(dialog).toContainText('stage updated')
  })
  await button('All runs').click()
  const rows = dialog.getByRole('button', { name: new RegExp(name) })
  await expect(rows).toHaveCount(2)
  await rows.filter({ hasText: 'Failed' }).click()
  await expect(dialog).toContainText('This run already has a replay')
  await expect(button('Replay')).toHaveCount(0)
  await post('flows/status', { id, status: 'paused' })
  expect((await post('contacts/detail', { id: contact.id })).person.stage).toBe('Qualified')
})
