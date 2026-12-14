import assert from 'node:assert/strict'
import test from 'node:test'
import { actions } from '../src/server/engine'
import { tenant } from '../src/server/core'
import { quickGraph, templates } from '../src/shared/templates'
import { fixture } from './support'

test('bounded draft history tracks replaced content, survives restore and respects workspace and revision boundaries', () =>
  fixture(async (wid) => {
    const call = (op: string, p: object) => tenant(wid, (c) => actions['flows/' + op].run(c, p))
    let flow = await call('save', { name: 'Welcome', draft: quickGraph('webchat', 'hi', 'First') })
    const { id } = flow
    flow = await call('publish', { id, revision: flow.revision })
    assert.deepEqual(await call('drafts', { id }), [])
    for (let i = 1; i <= 23; i++) {
      flow = await call('save', {
        id,
        revision: flow.revision,
        name: 'Edit ' + i,
        draft: quickGraph('webchat', 'hi', 'Message ' + i),
      })
    }
    await assert.rejects(
      call('save', { id, name: 'stale', draft: flow.draft, revision: 1 }),
      /another session/
    )
    const drafts = await call('drafts', { id })
    assert.equal(drafts.length, 20)
    assert.equal(drafts[0].name, 'Edit 22')
    assert.equal(drafts.at(-1).name, 'Edit 3')
    assert.equal(drafts[0].draft, undefined)
    const revision = drafts[0].revision
    const past = await call('draft', { id, revision })
    assert.equal(past.draft.nodes[1].data.text, 'Message 22')
    await assert.rejects(call('draft', { id, revision: 2 }), /unavailable/)
    await fixture(async (other) => {
      await assert.rejects(
        tenant(other, (c) =>
          c.q(
            "insert into flow_drafts(workspace_id,flow_id,revision,name,draft,saved_at) values($1,$2,456,'forged',$3,now())",
            [wid, id, past.draft]
          )
        ),
        /row-level security/
      )
      await tenant(other, async (c) => {
        assert.deepEqual(await actions['flows/drafts'].run(c, { id }), [])
        await assert.rejects(actions['flows/draft'].run(c, { id, revision }), /unavailable/)
      })
    })
    const restored = await call('save', { id, revision: flow.revision, name: past.name, draft: past.draft })
    assert.equal(restored.name, past.name)
    assert.equal(restored.revision, flow.revision + 1)
    const [published] = await call('versions', { id })
    assert.equal(published.graph.nodes[1].data.text, 'First')
  }))

test('review checks account state, approved templates and nested dependencies without creating flows or sending messages', () =>
  fixture(async (wid) =>
    tenant(wid, async (c) => {
      const check = (draft: unknown) => actions['flows/check'].run(c, { draft })
      const graph = quickGraph('whatsapp', 'test', 'Hi {{1}}')
      graph.nodes[1].data.template = { name: 'hello', language: 'en_US', params: ['{{name}}'] }
      assert.match((await check(graph)).issues[0], /Connect WhatsApp/)
      const [account] = await c.q(
        "insert into connections(channel,account,status,secret) values('whatsapp','777','connected','fixture') returning id"
      )
      assert.match((await check(graph)).issues[0], /template hello/)
      await c.q(
        `insert into whatsapp_templates(connection_id,provider_id,name,language,category,status,body,variables,components)
        values($1,'111','hello','en_US','UTILITY','APPROVED',$2,1,$3)`,
        [account.id, 'Hi {{1}}', JSON.stringify([{ type: 'BODY', text: 'Hi {{1}}' }])]
      )
      assert.deepEqual((await check(graph)).issues, [])
      await c.q('update connections set config=$1 where id=$2', [{ revoked: true }, account.id])
      assert.match((await check(graph)).issues[0], /Connect WhatsApp/)
      const invalid = quickGraph('webchat', 'hi', 'Hi')
      invalid.nodes[1].type = 'subflow'
      invalid.nodes[1].data = { flowId: account.id }
      await assert.rejects(check(invalid), /published workflow/)
      const guide = templates.find((t) => t.id === 'guide')!.graph
      assert.match((await check(guide)).issues[0], /Connect Instagram/)
      assert.deepEqual(await c.q('select id from flows'), [])
      assert.deepEqual(await c.q('select id from messages'), [])
    })
  ))

test('recurring automations resume once per occurrence and skip missed periods on activation', () =>
  fixture(async (wid) =>
    tenant(wid, async (c) => {
      const graph = structuredClone(templates.find((t) => t.id === 'schedule-renewal-nudge')!.graph)
      graph.nodes[0].data.recurrence = 'daily'
      graph.nodes[0].data.at = new Date(Date.now() + 86400000).toISOString()
      const { id, revision } = await actions['flows/save'].run(c, { name: 'Renewal reminder', draft: graph })
      await actions['flows/publish'].run(c, { id, revision })
      await actions['flows/status'].run(c, { id, status: 'paused' })
      await actions['flows/status'].run(c, { id, status: 'live' })
      const jobs = await c.q("select * from jobs where kind='flow.schedule'")
      assert.equal(jobs.length, 1)
      assert.equal(jobs[0].due_at.toISOString(), graph.nodes[0].data.at)
      const overdue = structuredClone(graph)
      overdue.nodes[0].data.at = new Date(Date.now() - 3 * 86400000 - 3600000).toISOString()
      const [old] = await c.q(
        "insert into flows(name,draft,status,version) values('Overdue',$1,'paused',1) returning id",
        [overdue]
      )
      await c.q('insert into flow_versions(flow_id,graph,version) values($1,$2,1)', [old.id, overdue])
      await actions['flows/status'].run(c, { id: old.id, status: 'live' })
      const [next] = await c.q(
        "select due_at from jobs where kind='flow.schedule' and payload->>'flowId'=$1",
        [old.id]
      )
      assert.equal(next.due_at.getTime(), Date.parse(overdue.nodes[0].data.at) + 4 * 86400000)
    })
  ))
