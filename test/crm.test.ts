import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv, exportCsv, capture, profile, campaign, formatMessage } from '../src/shared/crm'
import { randomUUID } from 'node:crypto'

test('Ownvero Leads keeps predicted addresses as research, never as a verified email', () => {
  const [r] = parseCsv(
    'name,company,lead_id,named_work_email,company_email,company_phone,predicted_work_email,tps_status,consent\nAlex,Builders,42,,,01234,alex@example.test,checked,yes'
  )
  assert.equal(r.email, '')
  assert.equal(r.phone, '')
  assert.equal(r.fields.predicted_work_email, 'alex@example.test')
  assert.equal(r.source, 'Ownvero Leads')
  assert.ok(!Object.hasOwn(r.fields, 'consent'))
})
test('Ownvero CRM maps first name, surname and business metadata without inheriting permission', () => {
  const [r] = parseCsv(
    'email,first_name,last_name,company,phone,position,city,country,website,tags,consent\nME@example.test,Alex,Che,Builders,+447911123123,CEO,York,GB,,VIP,true'
  )
  assert.equal(r.email, 'me@example.test')
  assert.equal(r.name, 'Alex Che')
  assert.equal(r.fields.company, 'Builders')
  const csv = exportCsv([r], true)
  assert.match(csv, /^email,first_name,last_name,company,phone,position,city,country,website,tags,consent/)
  assert.ok(csv.endsWith('VIP,'))
})
test('CSV export neutralizes spreadsheet formulas and preserves normal phone numbers', () => {
  const p = profile.parse({ name: '=HYPERLINK("x")', phone: '+12225550123', source: '+X1' })
  const csv = exportCsv([p])
  assert.ok(csv.includes("'=HYPERLINK"))
  assert.ok(csv.includes("'+X1"))
  assert.ok(csv.includes('+12225550123'))
  assert.throws(() => parseCsv('email,name\nbad,A'))
  assert.throws(() => parseCsv('email,name\nmissing@example.test'))
})
test('inline personalization resolves direct keys without object traversal or recursive expansion', () => {
  assert.equal(
    formatMessage('Hello {{first_name}} {{city}} {{constructor}} {{missing}}', {
      name: 'Alex Che',
      fields: { city: '{{name}}' },
    }),
    'Hello Alex {{name}}  '
  )
})
test('bounded qualification and sequence inputs reject ambiguous keys and excessive traffic', () => {
  const q = {
    field: 'budget',
    label: 'What budget?',
    options: [
      { answer: 'A', points: 1 },
      { answer: 'B', points: 2 },
    ],
  }
  assert.equal(capture.safeParse({ name: 'Sales', questions: [q, q] }).success, false)
  assert.equal(
    capture.safeParse({ name: 'Sales', questions: [q], embedOrigin: 'https://test.net; script-src *' })
      .success,
    false
  )
  const d = { name: 'Updates', connectionId: randomUUID(), rate: 5, steps: [{ body: 'Hi', delay: 0 }] }
  assert.ok(campaign.parse(d))
  assert.equal(campaign.safeParse({ ...d, steps: [...d.steps, ...d.steps] }).success, false)
  assert.equal(campaign.safeParse({ ...d, rate: 650 }).success, false)
})
