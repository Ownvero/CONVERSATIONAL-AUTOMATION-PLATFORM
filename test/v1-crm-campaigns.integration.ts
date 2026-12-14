import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { contacts } from '../src/server/crm-contacts'
import { campaigns, handleJob } from '../src/server/crm-campaigns'
import { id, tenant } from '../src/server/core'

type Role = 'viewer' | 'agent' | 'editor' | 'admin' | 'owner'
function runAction(wid: string, uid: string, role: Role = 'owner') {
  return (name: string, body: any = {}) =>
    tenant(wid, async (c) => {
      c.uid = uid
      c.role = role
      const handler = contacts[name] || campaigns[name]
      if (!handler) throw new Error('Unknown action: ' + name)
      return handler.run(c, body)
    })
}

test('v1 crm: purpose-specific consent keeps transactional distinct from marketing and honors global suppression', async () =>
  fixture(async (wid, uid) => {
    const run = runAction(wid, uid, 'owner')
    const connId = await tenant(wid, async (c) => {
      const [row] = await c.q(
        `insert into connections(channel,name,account,status) values('email','Mail','mail@example.com','connected') returning id`
      )
      return row.id as string
    })

    const added = await run('contacts/add', { name: 'Elena Vance', email: 'elena@example.com' })
    const linked = await run('contacts/link', {
      id: added.id,
      connectionId: connId,
      source: 'Order checkout form',
    })

    // Grant transactional consent ONLY: must NOT grant marketing consent
    await run('contacts/consent', {
      id: added.id,
      identityId: linked.id,
      status: 'granted',
      purpose: 'transactional',
      source: 'Checkout receipt checkbox',
    })
    let detail = await run('contacts/detail', { id: added.id })
    assert.equal(detail.identities[0].purposes.transactional, 'granted')
    assert.notEqual(detail.identities[0].consent, 'granted')

    // Previewing a marketing campaign must NOT include Elena yet
    const prev1 = await run('campaigns/preview', {
      name: 'Promo',
      connectionId: connId,
      rate: 30,
      steps: [{ subject: 'Promo', body: 'Hi {{first_name}}', delay: 0 }],
    })
    assert.equal(prev1.eligible, 0)

    // Now grant marketing consent explicitly
    await run('contacts/consent', {
      id: added.id,
      identityId: linked.id,
      status: 'granted',
      purpose: 'marketing',
      source: 'Newsletter double opt-in',
    })
    const prev2 = await run('campaigns/preview', {
      name: 'Promo',
      connectionId: connId,
      rate: 30,
      steps: [{ subject: 'Promo', body: 'Hi {{first_name}}', delay: 0 }],
    })
    assert.equal(prev2.eligible, 1)

    // Global suppression revokes all purposes
    await run('contacts/suppress', { id: added.id, source: 'Customer requested full erasure/opt-out' })
    detail = await run('contacts/detail', { id: added.id })
    assert.equal(detail.person.suppressed, true)
    assert.equal(detail.identities[0].consent, 'revoked')
    assert.equal(detail.identities[0].purposes.marketing, 'revoked')
    assert.equal(detail.identities[0].purposes.transactional, 'revoked')
  }))

test('v1 crm: CSV import mapping, dedupe update mode, campaign exclusions, approval gate, quiet hours and recurrence', async () =>
  fixture(async (wid, uid) => {
    const run = runAction(wid, uid, 'owner')
    const connId = await tenant(wid, async (c) => {
      const [row] = await c.q(
        `insert into connections(channel,name,account,status) values('email','Newsletter','news@example.com','connected') returning id`
      )
      return row.id as string
    })

    // 1. Custom CSV column mapping import
    const csv1 = [
      'Full Name,Work Email,Group,Org',
      'Alice Reed,alice@example.com,vip,Alpha Co',
      'Bob Cole,bob@example.com,vip;excluded,Beta Co',
    ].join('\n')
    const imp1 = await run('contacts/import', {
      csv: csv1,
      confirm: true,
      mapping: { name: 'Full Name', email: 'Work Email', tags: 'Group', 'fields.company': 'Org' },
    })
    assert.equal(imp1.count, 2)
    assert.equal(imp1.updated, 0)

    // 2. Dedupe update mode merges tags and custom fields without duplicating contact
    const csv2 = [
      'Full Name,Work Email,Group,Org',
      'Alice Reed,alice@example.com,newsletter,Alpha Updated',
    ].join('\n')
    const imp2 = await run('contacts/import', {
      csv: csv2,
      confirm: true,
      dedupe: 'update',
      mapping: { name: 'Full Name', email: 'Work Email', tags: 'Group', 'fields.company': 'Org' },
    })
    assert.equal(imp2.count, 0)
    assert.equal(imp2.updated, 1)

    const list = await run('contacts/list', { filters: { tag: 'vip' } })
    assert.equal(list.count, 2)
    const alice = list.rows.find((r: any) => r.email === 'alice@example.com')
    const bob = list.rows.find((r: any) => r.email === 'bob@example.com')
    assert.ok(alice.tags.includes('newsletter') && alice.tags.includes('vip'))

    // Link email identities and grant marketing consent to both Alice and Bob
    for (const person of [alice, bob]) {
      const ident = await run('contacts/link', {
        id: person.id,
        connectionId: connId,
        source: 'Signup form import verification',
      })
      await run('contacts/consent', {
        id: person.id,
        identityId: ident.id,
        status: 'granted',
        purpose: 'marketing',
        source: 'Verified email opt-in',
      })
    }

    // 3. Campaign with exclusion filter (excludes tag=excluded -> leaves only Alice) + requireApproval
    const prev = await run('campaigns/preview', {
      name: 'VIP Broadcast',
      connectionId: connId,
      filters: { tag: 'vip' },
      excludeFilters: { tag: 'excluded' },
      rate: 30,
      steps: [{ subject: 'VIP News', body: 'Hi {{first_name}}', delay: 0 }],
    })
    assert.equal(prev.matched, 2)
    assert.equal(prev.eligible, 1)
    assert.equal(prev.sample[0].address, 'alice@example.com')

    // Launch with requireApproval=true -> enters pending_approval and does NOT schedule yet
    const pending = await run('campaigns/create', {
      name: 'VIP Approved Weekly',
      connectionId: connId,
      filters: { tag: 'vip' },
      excludeFilters: { tag: 'excluded' },
      requireApproval: true,
      recurrence: { frequency: 'weekly', timezone: 'UTC' },
      rate: 30,
      mode: 'launch',
      requestId: id(),
      expectedEligible: 1,
      steps: [{ subject: 'Weekly VIP', body: 'Hello {{first_name}}', delay: 0 }],
    })
    assert.equal(pending.status, 'pending_approval')

    const jobsBeforeApproval = await tenant(wid, (c) =>
      c.q(`select count(*)::int n from jobs where workspace_id=$1 and kind='crm.tick'`, [wid])
    )
    assert.equal(jobsBeforeApproval[0].n, 0, 'pending_approval campaign must not queue crm.tick before approval')

    // Approve campaign as admin/owner -> transitions to scheduled and queues crm.tick
    const approved = await run('campaigns/approve', { id: pending.id })
    assert.equal(approved.status, 'scheduled')

    // 4. Quiet hours enforcement: set quiet_hours covering all 24h around current UTC minute (start = cur - 10m, end = cur + 60m)
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const startDt = new Date(now.getTime() - 10 * 60000)
    const endDt = new Date(now.getTime() + 60 * 60000)
    const qStart = `${pad(startDt.getUTCHours())}:${pad(startDt.getUTCMinutes())}`
    const qEnd = `${pad(endDt.getUTCHours())}:${pad(endDt.getUTCMinutes())}`
    await tenant(wid, (c) =>
      c.q(`update campaigns set quiet_hours=$3 where workspace_id=$1 and id=$2`, [
        wid,
        pending.id,
        { enabled: true, timezone: 'UTC', start: qStart, end: qEnd },
      ])
    )
    await tenant(wid, (c) => handleJob(c, 'crm.tick', { campaignId: pending.id }))
    const sentDuringQuiet = await tenant(wid, (c) =>
      c.q(`select count(*)::int n from messages where workspace_id=$1 and campaign_id=$2`, [wid, pending.id])
    )
    assert.equal(sentDuringQuiet[0].n, 0, 'quiet hours must defer sending rather than queuing messages')

    // Disable quiet hours, reset due_at, run crm.tick to send & complete -> spawns next weekly recurring occurrence!
    await tenant(wid, async (c) => {
      await c.q(`update campaigns set quiet_hours='{}'::jsonb where workspace_id=$1 and id=$2`, [wid, pending.id])
      await c.q(`update campaign_targets set due_at=now() - interval '1 second' where workspace_id=$1 and campaign_id=$2`, [
        wid,
        pending.id,
      ])
      await handleJob(c, 'crm.tick', { campaignId: pending.id })
      // Mark queued message as sent so completion check triggers recurrence spawn
      await c.q(`update messages set status='sent' where workspace_id=$1 and campaign_id=$2`, [wid, pending.id])
      await handleJob(c, 'crm.tick', { campaignId: pending.id })
    })

    const children = await tenant(wid, (c) =>
      c.q(`select id,status,scheduled_at from campaigns where workspace_id=$1 and parent_campaign_id=$2`, [
        wid,
        pending.id,
      ])
    )
    assert.equal(children.length, 1, 'completing a weekly recurring campaign must spawn the next occurrence')
    assert.equal(children[0].status, 'scheduled')

    // 5. Contact deletion/erasure removes contact cleanly
    await run('contacts/delete', { id: bob.id, confirm: bob.name })
    const afterDelete = await run('contacts/list', {})
    assert.equal(afterDelete.count, 1)
  }))
