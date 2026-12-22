import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from '../src/shared/crm'

const sample =
  'company,name,contact_scope,named_work_email,predicted_work_email,direct_business_phone,company_email,review_status,contact_evidence_json\n' +
  "Company,First,Named person,first@example.org,guess@example.org,'+442071234567,,accepted,private notes"
test('Ownvero Leads project exchange requires approved records and recognises spreadsheet-safe phone numbers', () => {
  const [p] = parseCsv(sample)
  assert.equal(p.email, 'first@example.org')
  assert.equal(p.fields.company, 'Company')
  assert.equal(p.fields.predicted_work_email, 'guess@example.org')
  assert.equal(p.phone, '+442071234567')
  assert.ok(!('contact_evidence_json' in p.fields))
  for (const status of ['pending', 'rejected', ''])
    assert.throws(() => parseCsv(sample.replace('accepted', status)), /approved/i)
  assert.throws(() => parseCsv(sample.replace('Named person', 'Research only')), /approved/i)
  assert.throws(() => parseCsv(sample, { named_work_email: 'predicted_work_email' }), /mapping/i)
  const [company] = parseCsv(
    sample
      .replace('First,Named person,first@example.org', ',Company (shared),')
      .replace(',,accepted', ',team@example.org,accepted')
  )
  assert.equal(company.email, 'team@example.org')
  assert.equal(company.name, 'Company')
})
