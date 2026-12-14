import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Ctx, id, tenant, pool } from '../src/server/core'
import { actions, trigger, handleJob, pauseConversation, dead, retire } from '../src/server/engine'
import { tick as runStep } from '../src/server/engine-runtime'
import { tick as worker } from '../src/server/worker'
import { actions as operations } from '../src/server/metrics'
import { actions as ai } from '../src/server/ai'
import { inbound } from '../src/server/inbox'
import type { Graph, Data, Kind } from '../src/shared/graph'
import { templates } from '../src/shared/templates'

function path(data: Data, ...blocks: [Kind, Data][]): Graph {
  const list: [Kind, Data][] = [['trigger', data], ...blocks]
  return {
    nodes: list.map(([type, data], i) => ({ id: 'n' + i, type, data, position: { x: 20, y: i * 100 } })),
    edges: blocks.map((_, i) => ({
      id: 'e' + i,
      source: 'n' + i,
      target: 'n' + (i + 1),
      sourceHandle: list[i][0] === 'wait' ? 'reply' : 'next',
    })),
  }
}
async function world(wid: string, uid: string) {
  const tx = <T>(fn: (c: Ctx) => Promise<T>) =>
    tenant(wid, (c) => {
      c.uid = uid
      return fn(c)
    })
  const q = (sql: string, params?: any[]) => tx((c) => c.q(sql, params))
  const call = (name: string, p: Data) => tx((c) => actions['flows/' + name].run(c, p))
  async function publish(draft: Graph, previous?: any) {
    const changed = await call('save', {
      name: 'Workflow',
      draft,
      id: previous?.id,
      revision: previous?.revision,
    })
    return call('publish', { id: changed.id, revision: changed.revision })
  }
  async function drain() {
    for (let i = 0; i < 140; i++) {
      if (await worker(wid)) continue
      const [soon] = await q(
        `select 1 from jobs where status='pending' and due_at<now()+interval '300 milliseconds' limit 1`
      )
      if (!soon) return
      await sleep(60)
    }
    throw new Error('Worker did not become idle')
  }
  const [p] = await q("insert into contacts(name,tags) values('Lee',array['gold']) returning id")
  const contactId = p.id as string
  const [channel] = await q(
    "insert into connections(channel,status,account) values('webchat','connected','site') returning id"
  )
  const [identity] = await q(
    "insert into identities(contact_id,connection_id,channel,address,last_inbound) values($1,$2,'webchat','sample',now()) returning id",
    [contactId, channel.id]
  )
  const identityId = identity.id as string
  const [convo] = await q('insert into conversations(contact_id,identity_id) values($1,$2) returning id', [
    contactId,
    identityId,
  ])
  const event = {
    type: 'message',
    contactId,
    identityId,
    conversationId: convo.id,
    eventId: id(),
    text: 'hello',
    channel: 'webchat',
  }
  const send = (data: Data = {}) => tx((c) => trigger(c, { ...event, ...data }))
  return { tx, q, call, publish, drain, contactId, identityId, event, send }
}

test('PostgreSQL preserves published graphs, rejects stale saves and scopes references across tenants', () =>
  fixture(async (wid, uid) => {
    const { call, publish, tx } = await world(wid, uid)
    const graph = path({ event: 'message' }, ['end', {}])
    const saved = await call('save', { name: 'First', draft: graph })
    await assert.rejects(
      call('save', { id: saved.id, revision: 3, name: 'Stale', draft: graph }),
      /another session/
    )
    const published = await call('publish', { id: saved.id, revision: 1 })
    const newer = await publish(path({ event: 'message' }, ['score', { amount: 3 }]), published)
    assert.equal(newer.version, 2)
    const list = await call('versions', { id: saved.id })
    assert.equal(list.length, 2)
    assert.deepEqual(list[1].graph, graph)
    await assert.rejects(
      tx((c) => c.q('update flow_versions set graph=$1 where id=$2', [{}, list[1].id])),
      /immutable/
    )
    await fixture(async (w, u) => {
      const other = await world(w, u)
      await assert.rejects(other.call('get', { id: saved.id }), /not found/)
      await assert.rejects(
        other.publish(path({ event: 'message' }, ['subflow', { flowId: saved.id }])),
        /published workflow/
      )
    })
  }))

test('duplicate and concurrent events, interrupted transaction, reclaimed lease and stale job produce one mutation', () =>
  fixture(async (wid, uid) => {
    const { q, call, publish, send, drain, tx } = await world(wid, uid)
    const flow = await publish(
      path({ event: 'message' }, ['score', { amount: 3 }], ['tag', { tag: 'checked' }], ['end', {}])
    )
    await Promise.all(Array.from({ length: 12 }, () => send()))
    const [job] = await q("select id,payload from jobs where kind='flow.step'")
    assert.equal((await q('select * from flow_runs')).length, 1)
    await assert.rejects(
      tx(async (c) => {
        await handleJob(c, 'flow.step', job.payload)
        throw new Error('simulated process interruption')
      })
    )
    assert.equal((await q('select * from flow_steps')).length, 0)
    await q("update jobs set status='working',attempts=1,due_at=now()-interval '1 second' where id=$1", [
      job.id,
    ])
    assert.equal(await worker(wid), true)
    const [next] = await q("select payload from jobs where kind='flow.step' and status='pending'")
    await Promise.all(Array.from({ length: 6 }, () => tx((c) => handleJob(c, 'flow.step', next.payload))))
    await tx((c) => handleJob(c, 'flow.step', job.payload))
    await drain()
    const [row] = await q('select * from contacts')
    assert.deepEqual(row.tags, ['gold', 'checked'])
    assert.equal(row.score, 3)
    const [run] = await call('runs', { id: flow.id, status: 'completed', search: 'Lee' })
    const detail = await call('run', { id: run.id })
    assert.deepEqual(
      detail.steps.map((s: any) => s.kind),
      ['trigger', 'score', 'tag', 'end']
    )
    assert.equal((await call('list', {}))[0].completed, 1)
    assert.equal((await q('select attempts from jobs where id=$1', [job.id]))[0].attempts, 2)
  }))

for (const platform of ['instagram', 'messenger']) {
  const fb = platform === 'messenger'
  test(
    'local ' +
      platform +
      ' fixture covers inbound comment, private DM, wait, reply, CRM update and normal follow-up',
    () =>
      fixture(async (wid, uid) => {
        await pool.query('update workspaces set demo=true where id=$1', [wid])
        const { publish, drain, call, q, tx } = await world(wid, uid)
        const flow = await publish(templates.find((t) => t.id === (fb ? 'facebook-page' : 'guide'))!.graph)
        const [conn] = await q(
          "insert into connections(channel,account,status) values($1,'777','connected') returning id",
          [platform]
        )
        const author = { connectionId: conn.id, channel: platform, address: '1234567', name: 'Maya' }
        const comment = {
          ...author,
          type: 'comment',
          eventId: 'post-32',
          text: fb ? 'QUOTE' : 'Guide',
          meta: { commentId: '32', commentAt: new Date(Date.now() - 1000).toISOString() },
        }
        await Promise.all([tx((c) => inbound(c, comment)), tx((c) => inbound(c, comment))])
        await drain()
        const [waiting] = await call('runs', { id: flow.id, status: 'waiting' })
        const [timer] = await q("select payload from jobs where kind='flow.step' and status='pending'")
        const [first] = await q("select * from messages where direction='out'")
        assert.equal(first.status, 'demo')
        assert.equal(first.meta.commentId, '32')
        const reply = { ...author, eventId: 'reply-1', text: 'More qualified leads' }
        await Promise.all([tx((c) => inbound(c, reply)), tx((c) => inbound(c, reply))])
        await tx((c) => handleJob(c, 'flow.step', timer.payload))
        await drain()
        const { run, steps } = await call('run', { id: waiting.id })
        assert.equal(run.status, 'completed')
        assert.equal(fb ? run.vars.project : run.vars.goal, reply.text)
        assert.equal(steps.filter((s: any) => s.port === 'reply').length, 1)
        const out = await q("select meta,status from messages where direction='out' order by created_at")
        assert.equal(out.length, 2)
        assert.equal(out[1].meta.commentId, undefined)
        assert.equal(out[1].status, 'demo')
        const [lead] = await q("select * from contacts where name='Maya'")
        if (!fb) assert.equal(lead.score, 5)
        assert.equal(fb ? lead.fields.project : lead.fields.content_goal, reply.text)
        assert.ok(lead.tags.includes(fb ? 'Quote requested' : 'Content guide'))
      })
  )
}

test('reply timeout survives global pause, explicit pause, human takeover and reactivation', () =>
  fixture(async (wid, uid) => {
    const { q, tx, send, publish, call, drain, event } = await world(wid, uid)
    const g = path(
      { event: 'message' },
      ['wait', { seconds: 600, variable: 'answer' }],
      ['score', { amount: 5 }]
    )
    g.nodes.push({ id: 'timeout', type: 'score', data: { amount: -1 }, position: { x: 90, y: 300 } })
    g.edges.push({ id: 'to', source: 'n1', target: 'timeout', sourceHandle: 'timeout' })
    const flow = await publish(g)
    await send()
    await drain()
    const [r] = await call('runs', { id: flow.id })
    await call('status', { id: flow.id, status: 'paused' })
    await send({ eventId: id(), text: 'During pause' })
    await call('status', { id: flow.id, status: 'live' })
    assert.equal((await call('runs', { id: flow.id })).length, 1)
    await call('control', { id: r.id, action: 'pause' })
    await call('control', { id: r.id, action: 'resume' })
    await tx(async (c) => {
      await c.q('update conversations set human=true')
      await pauseConversation(c, event.conversationId)
    })
    await assert.rejects(call('control', { id: r.id, action: 'resume' }), /human takeover/)
    await q('update conversations set human=false')
    await call('control', { id: r.id, action: 'resume' })
    await q("update flow_runs set due_at=now()-interval '1 second'")
    await q("update jobs set due_at=now() where status='pending'")
    await drain()
    const { run, steps } = await call('run', { id: r.id })
    assert.equal(run.status, 'completed')
    assert.equal(run.vars.contact.score, -1)
    assert.equal(steps.filter((s: any) => s.port === 'timeout').length, 1)
  }))

test('nested calls bind immutable versions, persist delay and return to caller across republishes', () =>
  fixture(async (wid, uid) => {
    const { q, send, publish, call, drain } = await world(wid, uid)
    const child = await publish(
      path({ event: 'subflow' }, ['delay', { seconds: 600 }], ['set', { variable: 'labelText', value: 'v1' }])
    )
    const outer = await publish(
      path({ event: 'message' }, ['subflow', { flowId: child.id }], ['tag', { tag: '{{labelText}}' }])
    )
    await send()
    await drain()
    const [r] = await call('runs', { id: outer.id })
    assert.equal(r.status, 'sleeping')
    await publish(path({ event: 'subflow' }, ['set', { variable: 'labelText', value: 'v2' }]), child)
    await publish(path({ event: 'message' }, ['score', { amount: 9 }]), outer)
    await q("update flow_runs set due_at=now()-interval '1 second'")
    await q("update jobs set due_at=now() where status='pending'")
    await drain()
    const { run, steps } = await call('run', { id: r.id })
    assert.equal(run.status, 'completed')
    assert.equal(run.version, 1)
    assert.deepEqual(run.vars.tags, ['gold', 'v1'])
    assert.equal(steps.at(-1).flow_id, outer.id)
    assert.ok(steps.some((s: any) => s.flow_id === child.id && s.version === 1))
    await assert.rejects(
      publish(
        path({ event: 'subflow' }, ['subflow', { flowId: child.id }]),
        await call('get', { id: child.id })
      ),
      /themselves/
    )
  }))

test('cancellation invalidates queued work, replay uses a new ID, dead-letter transition is idempotent', () =>
  fixture(async (wid, uid) => {
    const { tx, q, send, publish, call, drain } = await world(wid, uid)
    const flow = await publish(path({ event: 'message' }, ['score', { amount: 2 }]))
    await send()
    const [r] = await call('runs', { id: flow.id })
    await call('control', { id: r.id, action: 'cancel' })
    const first = await call('control', { id: r.id, action: 'replay' })
    assert.notEqual(first.id, r.id)
    const [job] = await q("select payload from jobs where payload->>'id'=$1", [first.id])
    await tx(async (c) => {
      await dead(c, job.payload)
      await dead(c, job.payload)
    })
    const failed = await call('run', first)
    assert.equal(failed.run.error.code, 'retries')
    assert.equal(failed.steps.length, 1)
    const last = await call('control', { id: first.id, action: 'replay' })
    await drain()
    assert.equal((await call('run', last)).run.vars.contact.score, 2)
    assert.equal((await q('select score from contacts'))[0].score, 2)
  }))

test('named webhook matches, rejects identity mismatch, routes condition and A/B split, records note and assigns', () =>
  fixture(async (wid, uid) => {
    const { q, publish, call, drain, contactId, identityId } = await world(wid, uid)
    const g = path(
      { event: 'webhook', source: 'order' },
      ['condition', { field: 'meta.total', op: 'gt', value: '10' }],
      ['split', { percent: 50, sticky: true }],
      ['notify', { text: 'Total {{meta.total}}' }],
      ['assign', { human: true, userId: uid, team: 'Bookings' }]
    )
    g.edges[1].sourceHandle = 'yes'
    g.edges[2].sourceHandle = 'a'
    g.edges.push(
      { id: 'no', source: 'n1', target: 'n4', sourceHandle: 'no' },
      { id: 'b', source: 'n2', target: 'n3', sourceHandle: 'b' }
    )
    const f = await publish(g)
    const input = { name: 'order', eventId: 'X', contactId, identityId, meta: { total: 35 } }
    await assert.rejects(call('webhook', { ...input, identityId: id() }), /Identity/)
    await call('webhook', { ...input, name: 'wrong' })
    await call('webhook', input)
    await call('webhook', input)
    await drain()
    const runs = await call('runs', { id: f.id })
    assert.equal(runs.length, 1)
    const { steps } = await call('run', { id: runs[0].id })
    assert.equal(steps[1].port, 'yes')
    assert.ok(['a', 'b'].includes(steps[2].port))
    const { experiments } = await call('get', { id: f.id })
    assert.deepEqual(experiments, [
      { node_id: 'n2', version: 1, a: steps[2].port === 'a' ? 1 : 0, b: steps[2].port === 'b' ? 1 : 0 },
    ])
    assert.equal((await q("select body from messages where direction='note'"))[0].body, 'Total 35')
    const [conversation] = await q('select * from conversations')
    assert.equal(conversation.human, true)
    assert.equal(conversation.team, 'Bookings')
    assert.equal(conversation.assignee_id, uid)
  }))

test('scheduled cohorts page through eligible contacts once and exclude suppressed contacts', () =>
  fixture(async (wid, uid) => {
    const { q, call, publish, tx } = await world(wid, uid)
    await q(
      "insert into contacts(name,tags,suppressed) select i::text,array['gold'],i=101 from generate_series(1,101) i"
    )
    const f = await publish(
      path({ event: 'schedule', tag: 'gold', at: new Date(Date.now() + 1200).toISOString() }, ['end', {}])
    )
    const [job] = await q("select payload,due_at from jobs where kind='flow.schedule'")
    await sleep(Math.max(0, job.due_at.getTime() - Date.now()) + 5)
    await worker(wid)
    const [second] = await q("select payload from jobs where kind='flow.schedule' and payload ? 'cursor'")
    await tx((c) => handleJob(c, 'flow.schedule', second.payload))
    await tx((c) => handleJob(c, 'flow.schedule', job.payload))
    assert.equal((await call('get', { id: f.id })).runs, 101)
  }))

test('dynamic contact and form events work without a channel identity', () =>
  fixture(async (wid, uid) => {
    const { q, publish, send, drain } = await world(wid, uid)
    await publish(
      path({ event: 'form', source: 'campaign' }, ['update', { field: 'stage', value: 'Interested' }])
    )
    await publish(path({ event: 'contact', keyword: 'edited' }, ['tag', { tag: 'edited' }]))
    await send({
      type: 'form',
      meta: { formId: 'campaign' },
      channel: undefined,
      identityId: undefined,
      conversationId: undefined,
    })
    await send({
      type: 'contact',
      text: 'edited',
      channel: undefined,
      identityId: undefined,
      conversationId: undefined,
    })
    await drain()
    const [person] = await q('select * from contacts')
    assert.equal(person.stage, 'Interested')
    assert.ok(person.tags.includes('edited'))
  }))

test('policy checks prevent queued sends after opt-out, an unreachable terminal message stays unsent', () =>
  fixture(async (wid, uid) => {
    const { q, publish, call, send, drain } = await world(wid, uid)
    const f = await publish(path({ event: 'message' }, ['message', { text: 'Hello {{name}}' }]))
    await send()
    await q('update contacts set suppressed=true')
    await drain()
    assert.equal((await call('runs', { id: f.id }))[0].error.code, 'policy')
    assert.equal((await q('select * from messages')).length, 0)
  }))

test('all AI tasks work offline and sensitive requests stop for a human before any send', () =>
  fixture(async (wid, uid) => {
    const { q, publish, call, send, drain, tx } = await world(wid, uid)
    await tx((c) =>
      ai['ai/source'].run(c, {
        kind: 'faq',
        title: 'Sunday hours',
        body: 'Our Sunday hours are noon to six.',
      })
    )
    const f = await publish(
      path(
        { event: 'message' },
        ['ai', { task: 'classify', text: '{{text}}', variable: 'intent' }],
        ['ai', { task: 'extract', text: '{{text}}', variable: 'details' }],
        ['ai', { task: 'qualify', text: '{{text}}', variable: 'qualification' }],
        ['ai', { task: 'retrieve', text: 'Sunday hours', variable: 'sourceText' }],
        ['ai', { task: 'reply', text: 'Sunday hours', variable: 'draft' }],
        ['message', { text: '{{draft}}' }]
      )
    )
    await send({ text: 'I want a quote for $800' })
    await drain()
    const [r] = await call('runs', { id: f.id })
    const { run } = await call('run', { id: r.id })
    assert.equal(run.status, 'completed')
    assert.equal(run.vars.intent, 'pricing')
    assert.equal(run.vars.details.budget, '$800')
    assert.equal(run.vars.qualification, 'qualified')
    assert.match(run.vars.sourceText, /Sunday/)
    assert.match(run.vars.draft, /noon/)
    await send({ eventId: id(), text: 'Please send a refund' })
    await drain()
    const [other] = await call('runs', { id: f.id, status: 'failed' })
    assert.equal(other.error.code, 'handoff')
    assert.equal((await q('select human from conversations'))[0].human, true)
    assert.equal((await q('select * from messages')).length, 1)
  }))

test('HTTP receives a rendered request and crash after POST reservation never repeats it', () =>
  fixture(async (wid, uid) => {
    const { q, tx, publish, call, send } = await world(wid, uid)
    const http = { url: 'https://example.org/orders', method: 'POST', body: '{{name}}', variable: 'response' }
    await assert.rejects(
      publish(path({ event: 'message' }, ['http', { ...http, url: 'https://127.0.0.1' }])),
      /public HTTPS/
    )
    const f = await publish(path({ event: 'message' }, ['http', { ...http, method: 'GET' }], ['http', http]))
    await send()
    const [r] = await call('runs', { id: f.id })
    let posts = 0
    const fake: typeof import('../src/server/safe').safeFetch = async (_url, opts) => {
      if (opts?.method === 'POST') {
        posts++
        assert.equal(opts.body, 'Lee')
        assert.ok(opts.headers?.['Idempotency-Key'])
      }
      return { status: 200, body: 'result', bytes: Buffer.from('result'), headers: {} }
    }
    await tx((c) => runStep(c, 'flow.step', { id: r.id, ticket: 0 }, fake))
    await tx((c) => runStep(c, 'flow.step', { id: r.id, ticket: 1 }, fake))
    assert.equal((await call('run', { id: r.id })).run.vars.response, 'result')
    await tx((c) => runStep(c, 'flow.step', { id: r.id, ticket: 2 }, fake))
    await assert.rejects(
      tx(async (c) => {
        await runStep(c, 'flow.http', { id: r.id, ticket: 2 }, fake)
        throw Error('process interruption')
      }),
      /process interruption/
    )
    await tx((c) => runStep(c, 'flow.http', { id: r.id, ticket: 2 }, fake))
    assert.equal(posts, 1)
    assert.equal((await call('run', { id: r.id })).run.error.code, 'uncertain')
    assert.equal((await q('select status from flow_dispatches'))[0].status, 'uncertain')
    await assert.rejects(call('control', { id: r.id, action: 'replay' }), /pending or uncertain/)
    const ops = (name: string, body = {}) => tx((c) => operations['ops/' + name].run(c, body))
    const {
      requests: [review],
    } = await ops('list')
    assert.equal(review.run_id, r.id)
    assert.equal(review.key.length, 64)
    const decision = { id: review.id, status: 'not_applied', reference: 'local fixture check' }
    await fixture(async (other, otherUser) => {
      await tenant(other, async (c) => {
        c.uid = otherUser
        assert.deepEqual((await operations['ops/list'].run(c, {})).requests, [])
        await assert.rejects(operations['ops/reconcile-http'].run(c, decision), /unavailable/)
      })
    })
    await ops('reconcile-http', decision)
    await assert.rejects(ops('reconcile-http', decision), /already reviewed/)
    assert.deepEqual((await ops('list')).requests, [])
    assert.equal(posts, 1)
    const replays = await Promise.allSettled(
      [1, 2].map(() => call('control', { id: r.id, action: 'replay' }))
    )
    assert.equal(replays.filter((x) => x.status === 'fulfilled').length, 1)
    assert.equal((await q('select * from flow_runs where replay_of=$1', [r.id])).length, 1)
  }))

test('a delayed send acknowledgement fences further effects and handoff without delaying reply capture', () =>
  fixture(async (wid, uid) => {
    const { tx, q, publish, send, call, drain } = await world(wid, uid)
    const f = await publish(
      path(
        { event: 'message' },
        ['message', { text: 'What do you need?' }],
        ['wait', { seconds: 60, variable: 'need' }],
        ['assign', { team: 'Support', human: true }]
      )
    )
    await send()
    const [run] = await call('runs', { id: f.id })
    const step = (ticket: number) => tx((c) => handleJob(c, 'flow.step', { id: run.id, ticket }))
    await step(0)
    await step(1)
    assert.equal((await call('run', { id: run.id })).run.status, 'waiting')
    await send({ eventId: id(), text: 'Advice' })
    await step(3)
    assert.equal((await q('select human from conversations'))[0].human, false)
    assert.equal((await q('select status from messages'))[0].status, 'queued')
    await drain()
    const detail = await call('run', { id: run.id })
    assert.equal(detail.run.vars.need, 'Advice')
    assert.equal(detail.run.status, 'completed')
    assert.equal((await q('select status from messages'))[0].status, 'sent')
    assert.equal((await q('select human from conversations'))[0].human, true)
  }))

test('separate concurrent runs merge CRM writes and erasure removes runtime personal data', () =>
  fixture(async (wid, uid) => {
    const { tx, q, publish, call, contactId, send, drain } = await world(wid, uid)
    const f = await publish(
      path({ event: 'message' }, ['score', { amount: 1 }], ['tag', { tag: '{{text}}' }])
    )
    await Promise.all(['A', 'B', 'C', 'D'].map((text) => send({ eventId: id(), text })))
    const runs = await call('runs', { id: f.id })
    for (const ticket of [0, 1, 2])
      await Promise.all(runs.map((r: any) => tx((c) => handleJob(c, 'flow.step', { id: r.id, ticket }))))
    await drain()
    const [p] = await q('select score,tags from contacts')
    assert.equal(p.score, 4)
    assert.deepEqual(p.tags.sort(), ['A', 'B', 'C', 'D', 'gold'])
    await q('delete from contacts where id=$1', [contactId])
    assert.equal((await q('select id from flow_runs')).length, 0)
    assert.equal((await q('select id from flow_receipts')).length, 0)
    assert.equal((await q('select id from flow_steps')).length, 0)
  }))

test('demo HTTP is blocked before any network operation', () =>
  fixture(async (wid, uid) => {
    await pool.query('update workspaces set demo=true where id=$1', [wid])
    const { tx, publish, call, send } = await world(wid, uid)
    const flow = await publish(
      path({ event: 'message' }, [
        'http',
        { url: 'https://example.org/test', method: 'GET', variable: 'remote' },
      ])
    )
    await send()
    const [r] = await call('runs', { id: flow.id })
    let calls = 0
    for (const ticket of [0, 1])
      await tx((c) =>
        runStep(c, 'flow.step', { id: r.id, ticket }, async () => {
          calls++
          throw Error('network must remain disabled')
        })
      )
    assert.equal(calls, 0)
    assert.equal((await call('run', { id: r.id })).run.error.code, 'demo')
  }))

test('last failed worker attempt moves the job to dead letters with a structured terminal outcome', (t) =>
  fixture(async (wid, uid) => {
    const { publish, send, drain, call, q } = await world(wid, uid)
    const f = await publish(path({ event: 'message' }, ['delay', { seconds: 600 }], ['score', { amount: 1 }]))
    await send()
    await drain()
    const [r] = await call('runs', { id: f.id })
    assert.equal(r.status, 'sleeping')
    // Simulate a corrupt queue clock. The persisted deadline remains in the future.
    await q("update jobs set attempts=4,due_at=now() where status='pending' and kind='flow.step'")
    const logger = t.mock.method(console, 'error', () => {})
    await worker(wid)
    assert.equal(logger.mock.callCount(), 1)
    assert.equal((await q("select attempts from jobs where status='dead'"))[0].attempts, 5)
    const failed = await call('run', { id: r.id })
    assert.equal(failed.run.status, 'failed')
    assert.equal(failed.run.error.code, 'retries')
    assert.equal((await q('select score from contacts'))[0].score, 0)
  }))

test('a blocked dispatch ends its associated reply wait before the reply deadline', () =>
  fixture(async (wid, uid) => {
    const { q, publish, send, call, drain } = await world(wid, uid)
    const flow = await publish(
      path(
        { event: 'message' },
        ['message', { text: 'Can we help?' }],
        ['wait', { variable: 'reply', seconds: 86400 }],
        ['end', {}]
      )
    )
    await send()
    await q("update connections set status='disconnected'")
    await drain()
    const [run] = await call('runs', { id: flow.id })
    assert.equal((await q('select status from messages'))[0].status, 'blocked')
    assert.equal(run.error.code, 'delivery')
    assert.equal(run.status, 'failed')
  }))

test('retention removes expired inputs and stored values while preserving active state and history', () =>
  fixture(async (wid, uid) => {
    const { q, publish, send, call, drain, tx } = await world(wid, uid)
    const flow = await publish(
      path({ event: 'message' }, ['set', { variable: 'sensitive', value: '{{text}}' }])
    )
    await send({ text: 'older input' })
    await drain()
    const [old] = await call('runs', { id: flow.id })
    const delayed = await publish(path({ event: 'message' }, ['delay', { seconds: 600 }]), flow)
    await send({ eventId: id(), text: 'active input' })
    await drain()
    await q("update flow_runs set updated_at=now()-interval '2 days'")
    await tx((c) => retire(c, 0))
    assert.equal((await call('run', { id: old.id })).run.vars.sensitive, 'older input')
    await tx((c) => retire(c, 1))
    await tx((c) => retire(c, 1))
    const expired = await call('run', { id: old.id })
    assert.deepEqual(expired.run.event, { type: 'retired' })
    assert.deepEqual(expired.run.vars, {})
    assert.equal(expired.steps.length, 2)
    await assert.rejects(call('control', { id: old.id, action: 'replay' }), /Retention/)
    const [running] = await call('runs', { id: delayed.id, status: 'sleeping' })
    assert.equal((await call('run', { id: running.id })).run.vars.text, 'active input')
  }))

test('simultaneous distinct events obey a first-start limit, including replay and scheduled retries', () =>
  fixture(async (wid, uid) => {
    const { q, call, send, publish, drain } = await world(wid, uid)
    const delay = path({ event: 'message' }, ['delay', { seconds: 600 }], ['end', {}])
    const a = await publish(delay)
    const b = await publish(delay)
    await q('update flows set policy=$2 where id=$1', [a.id, { collisionPolicy: 'skip_if_active' }])
    await q('update flows set policy=$2 where id=$1', [b.id, { maxRunsPerContactHour: 2 }])
    await Promise.all(Array.from({ length: 12 }, () => send({ eventId: id() })))
    await drain()
    assert.equal((await call('runs', { id: a.id })).length, 1)
    const limited = await call('runs', { id: b.id })
    assert.equal(limited.length, 2)
    await call('control', { id: limited[0].id, action: 'cancel' })
    await assert.rejects(call('control', { id: limited[0].id, action: 'replay' }), /contact limits/)
    const scheduled = await publish(
      path({ event: 'schedule', tag: 'gold', at: new Date(Date.now() + 60000).toISOString() }, ['end', {}])
    )
    await q('update flows set policy=$2 where id=$1', [scheduled.id, { collisionPolicy: 'cancel_previous' }])
    const page = { flowId: scheduled.id, version: 1, occurrence: new Date().toISOString() }
    await Promise.all([1, 2].map(() => tenant(wid, (c) => handleJob(c, 'flow.schedule', page))))
    const rows = await call('runs', { id: scheduled.id })
    assert.equal(rows.length, 1)
    assert.equal(rows[0].status, 'running')
  }))

test('message before approval dispatches once and stale or out-of-team decisions cannot advance the run', () =>
  fixture(async (wid, uid) => {
    const { q, tx, call, send, publish, drain } = await world(wid, uid)
    const g = path(
      { event: 'message' },
      ['message', { text: 'We will review your request.' }],
      ['approval', { team: 'Sales', prompt: 'Review {{text}}' }],
      ['score', { amount: 2 }]
    )
    g.nodes.push({ id: 'decline', type: 'end', data: {}, position: { x: 10, y: 10 } })
    g.edges[2].sourceHandle = 'approved'
    g.edges.push({ id: 'declined', source: 'n2', sourceHandle: 'rejected', target: 'decline' })
    const f = await publish(g)
    await send()
    await drain()
    const [r] = await call('runs', { id: f.id })
    const detail = await call('run', { id: r.id })
    assert.equal(detail.run.pause_reason, 'approval')
    assert.equal(detail.steps.at(-1).detail, 'Review hello')
    assert.deepEqual(
      detail.deliveries.map((x: any) => x.status),
      ['sent']
    )
    const input = { id: r.id, action: 'approve', ticket: detail.run.ticket }
    await assert.rejects(call('control', { ...input, ticket: 0 }), /execution changed/)
    await q("update members set role='editor',team='Support'")
    const decide = () =>
      tx((c) => {
        c.role = 'editor'
        return actions['flows/control'].run(c, input)
      })
    await assert.rejects(decide(), /approving team/)
    await q("update members set team='sales'")
    await q('update conversations set human=true')
    await assert.rejects(decide(), /human takeover/)
    await q('update conversations set human=false')
    await decide()
    await drain()
    assert.equal((await q('select score from contacts'))[0].score, 2)
    assert.equal((await q("select * from events where topic='audit.flow.approval'")).length, 1)
    await assert.rejects(call('control', { id: r.id, action: 'replay' }), /repeating a message/)
  }))

test('guided rules yield to pending reply waits and do not open competing runs for the reply', () =>
  fixture(async (wid, uid) => {
    const { event, call, send, publish, tx, drain } = await world(wid, uid)
    const f = await publish(
      path({ event: 'message' }, ['wait', { seconds: 60, variable: 'answer' }], ['tag', { tag: 'Captured' }])
    )
    await send()
    await drain()
    const reply = { ...event, eventId: id(), text: 'Yes' }
    assert.equal(await tx((c) => trigger(c, reply, true)), true)
    assert.equal(await tx((c) => trigger(c, reply, true)), true)
    await drain()
    const runs = await call('runs', { id: f.id })
    assert.equal(runs.length, 1)
    assert.equal((await call('run', { id: runs[0].id })).run.vars.answer, 'Yes')
    assert.equal(await tx((c) => trigger(c, { ...reply, eventId: id() }, true)), false)
    assert.equal((await call('runs', { id: f.id })).length, 1)
  }))
