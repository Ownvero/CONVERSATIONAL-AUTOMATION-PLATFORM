import test from 'node:test'
import assert from 'node:assert/strict'
import { campaign, inQuietHours, nextQuietHoursEnd, parseCsv } from '../src/shared/crm'

test('quiet hours handles overnight and daytime windows deterministically across timezones', () => {
  const overnight = { enabled: true, timezone: 'UTC', start: '22:00', end: '08:00' }
  assert.equal(inQuietHours(overnight, new Date('2026-12-14T23:30:00Z')), true)
  assert.equal(inQuietHours(overnight, new Date('2026-12-15T07:45:00Z')), true)
  assert.equal(inQuietHours(overnight, new Date('2026-12-15T08:00:00Z')), false)
  assert.equal(inQuietHours(overnight, new Date('2026-12-15T14:00:00Z')), false)

  const resume = nextQuietHoursEnd(overnight, new Date('2026-12-14T23:30:00Z'))
  assert.equal(resume.toISOString(), '2026-12-15T08:00:00.000Z')

  const daytime = { enabled: true, timezone: 'UTC', start: '12:00', end: '14:00' }
  assert.equal(inQuietHours(daytime, new Date('2026-12-14T12:30:00Z')), true)
  assert.equal(inQuietHours(daytime, new Date('2026-12-14T15:00:00Z')), false)
  assert.equal(
    nextQuietHoursEnd(daytime, new Date('2026-12-14T12:30:00Z')).toISOString(),
    '2026-12-14T14:00:00.000Z'
  )
})

test('parseCsv supports custom column mapping into standard and custom fields', () => {
  const csv = [
    'Full Name,Work Email,Mobile Number,Org,Labels',
    'Ada Lovelace,ada@analytical.io,+442071234567,Engine Labs,vip;founder',
  ].join('\n')
  const rows = parseCsv(csv, {
    name: 'Full Name',
    email: 'Work Email',
    phone: 'Mobile Number',
    'fields.company': 'Org',
    tags: 'Labels',
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'Ada Lovelace')
  assert.equal(rows[0].email, 'ada@analytical.io')
  assert.equal(rows[0].phone, '+442071234567')
  assert.equal(rows[0].fields.company, 'Engine Labs')
  assert.deepEqual(rows[0].tags, ['vip', 'founder'])
})

test('campaign schema accepts exclusions, quietHours, recurrence and requireApproval', () => {
  const parsed = campaign.parse({
    name: 'Weekly VIP Update',
    connectionId: '11111111-1111-4111-8111-111111111111',
    filters: { tag: 'vip' },
    excludeFilters: { tag: 'do-not-disturb' },
    quietHours: { enabled: true, timezone: 'Europe/London', start: '21:00', end: '09:00' },
    recurrence: { frequency: 'weekly', timezone: 'Europe/London' },
    requireApproval: true,
    rate: 60,
    steps: [{ subject: 'Weekly digest', body: 'Hello {{first_name}}', delay: 0 }],
  })
  assert.equal(parsed.excludeFilters?.tag, 'do-not-disturb')
  assert.equal(parsed.quietHours?.enabled, true)
  assert.equal(parsed.recurrence?.frequency, 'weekly')
  assert.equal(parsed.requireApproval, true)
})
