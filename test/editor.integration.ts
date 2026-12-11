import { fixture } from './support'
import test from 'node:test'
import assert from 'node:assert/strict'
import { tenant } from '../src/server/core'
import { actions } from '../src/server/engine'
import { templates, blankGraph, quickGraph } from '../src/shared/templates'
import { SaveQueue, type Draft } from '../src/ui/editor-state'

test('PostgreSQL persists each gallery template and publishes a matching snapshot without creating any runs', () =>
  fixture(async (wid, uid) => {
    await tenant(wid, async (c) => {
      c.uid = uid
      for (const template of templates) {
        const draft = await actions['flows/save'].run(c, { name: template.name, draft: template.graph })
        const { id, revision } = draft
        const published = await actions['flows/publish'].run(c, { id, revision })
        assert.equal(published.status, 'live')
        assert.equal(published.version, 1)
        const [snapshot] = await actions['flows/versions'].run(c, { id })
        assert.deepEqual(snapshot.graph, template.graph)
        assert.deepEqual(await actions['flows/runs'].run(c, { id }), [])
      }
      assert.equal((await actions['flows/list'].run(c, {})).length, templates.length)
    })
  }))
test('editor saves incomplete work, serializes a follow-up edit, and keeps a conflicting draft recoverable', () =>
  fixture(async (wid, uid) => {
    const action = (key: string, b: object) =>
      tenant(wid, async (c) => {
        c.uid = uid
        return actions['flows/' + key].run(c, b)
      })
    const initial = { name: 'New', draft: blankGraph() }
    const { id, revision } = await action('save', initial)
    const queue = new SaveQueue(initial, revision)
    let current = { name: 'Hours', draft: quickGraph('webchat', 'hours', 'Open daily') }
    const submit = () =>
      queue.flush(
        () => current,
        (p: Draft, revision: number) => action('save', { ...p, id, revision })
      )
    const pending = submit()
    current = { ...current, name: 'Store hours' }
    await pending
    const saved = await action('get', { id })
    assert.equal(saved.name, 'Store hours')
    assert.equal(saved.revision, revision + 2)
    const other = { name: 'Other session', draft: initial.draft }
    await action('save', { ...other, id, revision: saved.revision })
    current = { ...current, name: 'My latest changes' }
    await assert.rejects(submit(), /another session/)
    assert.equal(queue.saved.name, 'Store hours')
    assert.equal((await action('get', { id })).name, other.name)
    const copy = await action('save', current)
    assert.notEqual(copy.id, id)
    assert.deepEqual(copy.draft, current.draft)
  }))
