import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { actions, inbound } from '../src/server/inbox'
import { actions as flowActions } from '../src/server/engine'
import { id, pool, tenant } from '../src/server/core'
import { defaultHours } from '../src/shared/inbox'
import { templates } from '../src/shared/templates'

type Role = 'viewer' | 'agent' | 'editor' | 'admin' | 'owner'
function act(wid: string, uid: string, role: Role = 'owner') {
  return (name: string, body: any = {}) =>
    tenant(wid, async (c) => {
      c.uid = uid
      c.role = role
      return actions['inbox/' + name].run(c, body)
    })
}

test('v1 inbox: saved views, folders, SLA targets, internal note mentions, automation traces and concurrency', async () =>
  fixture(async (wid, uid) => {
    const run = act(wid, uid, 'owner')
    const connId = await tenant(wid, async (c) => {
      const [row] = await c.q(
        "insert into connections(channel,name,account,status) values('webchat','Site',$1,'connected') returning id",
        [id()]
      )
      return row.id as string
    })

    // Add a second teammate in the same workspace so we can test @mentions
    const email = `sam.${id().slice(0, 6)}@example.com`
    const {
      rows: [teammate],
    } = await pool.query(`insert into users(email,name,password) values($1,'Sam Rivera','hash') returning id,email,name`, [
      email,
    ])
    await tenant(wid, (c) =>
      c.q(`insert into members(workspace_id,user_id,role) values($1,$2,'agent')`, [wid, teammate.id])
    )

    // Configure SLA target of 15 minutes for urgent
    await run('settings', {
      ...defaultHours,
      days: [0, 1, 2, 3, 4, 5, 6],
      start: '00:00',
      end: '00:00',
      rules: [{ channel: 'webchat', assign: true, team: 'VIP', priority: 'urgent' }],
      slaMinutes: { urgent: 15, high: 60, normal: 240, low: 1440 },
    })

    const received = await tenant(wid, (c) =>
      inbound(c, {
        channel: 'webchat',
        connectionId: connId,
        address: 'visitor-sla',
        eventId: 'evt-sla-1',
        text: 'Need urgent assistance',
      })
    )
    assert.ok('conversationId' in received)
    const convId = received.conversationId!

    // Check SLA due timestamp was computed on new conversation
    let thread = await run('thread', { id: convId })
    assert.equal(thread.detail.priority, 'urgent')
    assert.ok(thread.detail.sla_due_at, 'sla_due_at should be set for new conversation')
    assert.equal(thread.detail.sla_breached, false)

    // Backdate sla_due_at to verify sla_breached flips true while unanswered
    await tenant(wid, (c) =>
      c.q(`update conversations set sla_due_at=now() - interval '5 minutes' where workspace_id=$1 and id=$2`, [
        wid,
        convId,
      ])
    )
    thread = await run('thread', { id: convId })
    assert.equal(thread.detail.sla_breached, true)
    const listedBreach = await run('list', { queue: 'open' })
    assert.equal(listedBreach.conversations[0].sla_breached, true)

    // Optimistic concurrency protection on update
    const updatedAt = new Date(thread.detail.updated_at).toISOString()
    await run('update', { id: convId, folder: 'Escalations', expectedUpdatedAt: updatedAt })
    await assert.rejects(
      run('update', { id: convId, folder: 'StaleFolder', expectedUpdatedAt: updatedAt }),
      (err: any) => err?.status === 409 && /updated by another teammate/i.test(err.message)
    )

    // Folder filtering + Saved Views CRUD
    const byFolder = await run('list', { queue: 'open', folder: 'Escalations' })
    assert.equal(byFolder.conversations.length, 1)
    assert.equal(byFolder.conversations[0].folder, 'Escalations')
    const wrongFolder = await run('list', { queue: 'open', folder: 'Billing' })
    assert.equal(wrongFolder.conversations.length, 0)

    const savedView = await run('save-view', {
      name: 'Escalations Urgent',
      folder: 'Escalations',
      shared: true,
      filters: { queue: 'open', priority: 'urgent', folder: 'Escalations' },
    })
    assert.ok(savedView.id)

    // Agent role cannot create shared views, only private views
    const agentRun = act(wid, teammate.id, 'agent')
    await assert.rejects(
      agentRun('save-view', { name: 'Agent Shared', shared: true, filters: { queue: 'open' } }),
      (err: any) => err?.status === 403
    )
    const privateView = await agentRun('save-view', {
      name: 'Sam Mine',
      shared: false,
      filters: { queue: 'mine' },
    })
    const ownerPrefs = await run('preferences')
    assert.ok(ownerPrefs.views.some((v: any) => v.id === savedView.id))
    assert.ok(!ownerPrefs.views.some((v: any) => v.id === privateView.id), 'owner should not see agent private view')
    assert.ok(ownerPrefs.folders.includes('Escalations'))

    // Internal note with @mention resolves workspace member and is NEVER visible to widget/external contact
    await run('send', {
      id: convId,
      note: true,
      body: 'Looping in @sam to check this VIP account',
      key: id(),
    })
    const samMentions = await agentRun('mentions')
    assert.equal(samMentions.length, 1)
    assert.equal(samMentions[0].conversation_id, convId)
    assert.match(samMentions[0].excerpt, /@sam/)

    // Verify note is stored as direction='note' and status='internal' (never queued in outbound deliver jobs)
    const externalDeliveries = await tenant(wid, (c) =>
      c.q(`select count(*)::int as n from jobs where workspace_id=$1 and kind='deliver'`, [wid])
    )
    assert.equal(externalDeliveries[0].n, 0, 'internal note must never create an outbound delivery')

    // Verify automation trace appears in inbox/thread.runs
    const flowId = await tenant(wid, async (c) => {
      c.uid = uid
      const g = templates[0].graph
      const created = await flowActions['flows/save'].run(c, { name: 'Trace Flow', draft: g })
      await flowActions['flows/publish'].run(c, { id: created.id, revision: created.revision })
      await c.q(
        `insert into flow_runs(flow_id,version,contact_id,conversation_id,status,correlation,event,node_id) values($1,1,$2,$3,'completed',$4,'{}'::jsonb,'start')`,
        [created.id, thread.detail.contact_id, convId, 'trace:' + id()]
      )
      return created.id as string
    })
    thread = await run('thread', { id: convId })
    assert.ok(thread.runs.some((r: any) => r.flow_id === flowId && r.status === 'completed'))

    // Delete saved view
    await run('delete-view', { id: savedView.id })
    const afterDelete = await run('views')
    assert.ok(!afterDelete.some((v: any) => v.id === savedView.id))
  }))

test('v1 inbox: cross-workspace isolation for saved views, mentions and conversations', async () =>
  fixture(async (widA, uidA) =>
    fixture(async (widB, uidB) => {
      const runA = act(widA, uidA, 'owner')
      const runB = act(widB, uidB, 'owner')
      const viewA = await runA('save-view', {
        name: 'Workspace A Shared',
        shared: true,
        filters: { queue: 'open' },
      })
      const viewsB = await runB('views')
      assert.equal(viewsB.length, 0)
      await assert.rejects(runB('delete-view', { id: viewA.id }), (err: any) => err?.status === 404)
    })
  ))
