import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support'
import { pool, tenant } from '../src/server/core'
import { actions as flowActions, trigger } from '../src/server/engine'
import { tick } from '../src/server/worker'
import { compileGuidedAutomation } from '../src/shared/guided'

async function drainWorkspace(wid: string, limit = 50) {
  let ran = 0
  while (ran < limit && (await tick(wid))) ran++
  return ran
}

test('approval gate pauses run, blocks plain resume, and advances along approved or rejected branch', async () => {
  await fixture(async (wid, uid) => {
    let flowId = ''
    let contactId = ''
    let identityId = ''
    await tenant(wid, async (c) => {
      c.uid = uid
      const [conn] = await c.q(
        "insert into connections(channel,name,account,status) values('webchat','Site','website','connected') returning id"
      )
      const [contact] = await c.q("insert into contacts(name) values('Buyer') returning id")
      const [ident] = await c.q(
        "insert into identities(contact_id,connection_id,channel,address,consent,last_inbound) values($1,$2,'webchat','v1','granted',now()) returning id",
        [contact.id, conn.id]
      )
      contactId = contact.id
      identityId = ident.id

      const graph = {
        nodes: [
          { id: 't', type: 'trigger', position: { x: 0, y: 0 }, data: { event: 'keyword', channel: 'webchat', keyword: 'vip', match: 'contains' } },
          { id: 'a', type: 'approval', position: { x: 0, y: 180 }, data: { prompt: 'Approve VIP?', team: 'Sales' } },
          { id: 'yes', type: 'tag', position: { x: -150, y: 360 }, data: { tag: 'VIP Approved' } },
          { id: 'no', type: 'tag', position: { x: 150, y: 360 }, data: { tag: 'VIP Declined' } },
        ],
        edges: [
          { id: 'e1', source: 't', sourceHandle: 'next', target: 'a' },
          { id: 'e2', source: 'a', sourceHandle: 'approved', target: 'yes' },
          { id: 'e3', source: 'a', sourceHandle: 'rejected', target: 'no' },
        ],
      }
      const saved = await flowActions['flows/save'].run(c, { name: 'VIP Gate', draft: graph })
      await flowActions['flows/publish'].run(c, { id: saved.id, revision: saved.revision })
      flowId = saved.id
      await trigger(c, { type: 'message', eventId: 'ev-1', contactId, identityId, channel: 'webchat', text: 'vip deal' })
    })

    await drainWorkspace(wid)

    await tenant(wid, async (c) => {
      c.uid = uid
      const runs = await flowActions['flows/runs'].run(c, { id: flowId })
      assert.equal(runs.length, 1)
      assert.equal(runs[0].status, 'paused')
      assert.equal(runs[0].pause_reason, 'approval')
      await assert.rejects(
        () => flowActions['flows/control'].run(c, { id: runs[0].id, action: 'resume' }),
        /Approve or reject/
      )
      await flowActions['flows/control'].run(c, { id: runs[0].id, action: 'approve' })
    })

    await drainWorkspace(wid)

    await tenant(wid, async (c) => {
      const [contact] = await c.q('select tags from contacts where id=$1', [contactId])
      assert.deepEqual(contact.tags, ['VIP Approved'])
    })
  })
})

test('collision policies (skip_if_active, cancel_previous) and per-contact rate limits protect against loops', async () => {
  await fixture(async (wid, uid) => {
    let contactId = ''
    let identityId = ''
    let skipFlowId = ''
    let cancelFlowId = ''

    await tenant(wid, async (c) => {
      c.uid = uid
      const [conn] = await c.q(
        "insert into connections(channel,name,account,status) values('webchat','Site','website','connected') returning id"
      )
      const [contact] = await c.q("insert into contacts(name) values('Loop Guard Contact') returning id")
      const [ident] = await c.q(
        "insert into identities(contact_id,connection_id,channel,address,consent,last_inbound) values($1,$2,'webchat','v2','granted',now()) returning id",
        [contact.id, conn.id]
      )
      contactId = contact.id
      identityId = ident.id

      const waitGraph = compileGuidedAutomation({
        name: 'Skip Collision Flow',
        goal: 'lead_capture_dm',
        channel: 'webchat',
        keywords: 'skipme',
        openingMessage: 'Reply please',
        askFollowUp: true,
        followUpField: 'notes',
      }).graph

      const f1 = await flowActions['flows/save'].run(c, {
        name: 'Skip Flow',
        draft: waitGraph,
        policy: { collisionPolicy: 'skip_if_active', maxRunsPerContactHour: 5 },
      })
      await flowActions['flows/publish'].run(c, { id: f1.id, revision: f1.revision })
      skipFlowId = f1.id

      const cancelGraph = {
        nodes: [
          { id: 't', type: 'trigger', position: { x: 0, y: 0 }, data: { event: 'webhook', source: 'reenter' } },
          { id: 'd', type: 'delay', position: { x: 0, y: 180 }, data: { seconds: 3600 } },
          { id: 'e', type: 'end', position: { x: 0, y: 360 }, data: {} },
        ],
        edges: [
          { id: 'e1', source: 't', sourceHandle: 'next', target: 'd' },
          { id: 'e2', source: 'd', sourceHandle: 'next', target: 'e' },
        ],
      }
      const f2 = await flowActions['flows/save'].run(c, {
        name: 'Cancel Previous Flow',
        draft: cancelGraph,
        policy: { collisionPolicy: 'cancel_previous', maxRunsPerContactHour: 2 },
      })
      await flowActions['flows/publish'].run(c, { id: f2.id, revision: f2.revision })
      cancelFlowId = f2.id

      // Start first skip_if_active run (wait keeps it active)
      await trigger(c, { type: 'message', eventId: 's1', contactId, identityId, channel: 'webchat', text: 'skipme' })
    })

    await drainWorkspace(wid)

    await tenant(wid, async (c) => {
      // Trigger via webhook-like second event on cancelFlow (run 1 -> sleeping)
      await trigger(c, { type: 'webhook', eventId: 'c1', contactId, meta: { source: 'reenter' } })
    })
    await drainWorkspace(wid)

    await tenant(wid, async (c) => {
      // Second webhook cancels run 1 and starts run 2
      await trigger(c, { type: 'webhook', eventId: 'c2', contactId, meta: { source: 'reenter' } })
    })
    await drainWorkspace(wid)

    await tenant(wid, async (c) => {
      // Third webhook hits maxRunsPerContactHour = 2 and is skipped!
      await trigger(c, { type: 'webhook', eventId: 'c3', contactId, meta: { source: 'reenter' } })
      const runs = await c.q('select status from flow_runs where flow_id=$1 order by created_at asc', [cancelFlowId])
      assert.equal(runs.length, 2)
      assert.equal(runs[0].status, 'cancelled')
      assert.equal(runs[1].status, 'sleeping')

      const skipRuns = await c.q('select status from flow_runs where flow_id=$1', [skipFlowId])
      assert.equal(skipRuns.length, 1)
    })
  })
})

test('fair workspace scheduling serves a smaller tenant ahead of a workspace with active in-flight work', async () => {
  await fixture(async (widA) => {
    await fixture(async (widB) => {
      await tenant(widA, async (c) => {
        // Workspace A already has an active working job plus a pending job
        await c.q(
          `insert into jobs(kind,payload,key,status,due_at,lease) values
           ('maintenance','{}','busy-a','working',now()+interval '60 seconds',gen_random_uuid()),
           ('maintenance','{}','pending-a','pending',now()-interval '10 seconds',null)`
        )
      })
      await tenant(widB, async (c) => {
        // Workspace B has a pending job with slightly newer due_at, but 0 active working jobs
        await c.q(
          `insert into jobs(kind,payload,key,status,due_at) values
           ('maintenance','{}','pending-b','pending',now()-interval '1 second')`
        )
      })

      // Global fair tick should pick Workspace B first instead of starving it behind Workspace A
      const worked = await tick()
      assert.equal(worked, true)

      const { rows } = await pool.query(
        "select workspace_id, key, status from jobs where key in ('pending-a','pending-b')"
      )
      const jobA = rows.find((r) => r.key === 'pending-a')
      const jobB = rows.find((r) => r.key === 'pending-b')
      assert.equal(jobB?.status, 'done', 'Fair scheduler must serve idle workspace B first')
      assert.equal(jobA?.status, 'pending', 'Busy workspace A waits for next fair slot')
    })
  })
})
