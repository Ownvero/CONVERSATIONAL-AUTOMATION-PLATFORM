import assert from 'node:assert/strict'
import test from 'node:test'
import { actions, trigger } from '../src/server/engine'
import { tenant, pool } from '../src/server/core'
import { tick } from '../src/server/worker'
import { simulate, graphWarnings, validateGraph } from '../src/shared/graph'
import { quickGraph } from '../src/shared/templates'
import { renderTemplate, supportedTemplate } from '../src/shared/whatsapp'
import { fixture } from './support'

test('approved WhatsApp placeholders survive graph validation, simulation, execution and queued delivery', () =>
  fixture(async (wid) => {
    await pool.query('update workspaces set demo=true where id=$1', [wid])
    const body = 'Hi {{1}}, the requested item is {{2}}. Thank you, {{1}}.'
    const draft = quickGraph('whatsapp', 'stock', body)
    const template = { name: 'item_update', language: 'en_US', params: ['{{name}}', '{{fields.item}}'] }
    draft.nodes[1].data.template = template
    const contact = { name: 'Lee', fields: { item: 'Jumper' } }
    assert.deepEqual(graphWarnings(draft), [])
    assert.deepEqual(validateGraph(draft), [])
    const expected = 'Hi Lee, the requested item is Jumper. Thank you, Lee.'
    assert.equal(simulate(draft, { text: 'stock', contact }).steps.at(-1)?.detail, expected)
    assert.equal(renderTemplate('{{1}} {{2}}', ['{{2}}', 'OK']), '{{2}} OK')
    const unsupported = {
      usable: false,
      variables: 2,
      body,
      category: 'UTILITY',
      components: [{ type: 'BODY' }, { type: 'HEADER' }],
    }
    assert.equal(supportedTemplate(unsupported), false)
    assert.equal(supportedTemplate({ ...unsupported, components: [{ type: 'BODY' }] }), true)
    assert.equal(
      supportedTemplate({ ...unsupported, category: 'AUTHENTICATION', components: [{ type: 'BODY' }] }),
      false
    )
    const missing = structuredClone(draft)
    missing.nodes[1].data.template.params.pop()
    assert.match(validateGraph(missing)[0].message, /parameter/)
    await tenant(wid, async (c) => {
      const [conn] = await c.q(
        "insert into connections(channel,account,status) values('whatsapp','777','connected') returning id"
      )
      await c.q(
        `insert into whatsapp_templates(connection_id,provider_id,name,language,category,status,body,variables,components)
        values($1,'111','item_update','en_US','UTILITY','APPROVED',$2,2,$3)`,
        [conn.id, body, JSON.stringify([{ type: 'BODY', text: body }])]
      )
      const [person] = await c.q('insert into contacts(name,fields) values($1,$2) returning id', [
        contact.name,
        contact.fields,
      ])
      const [address] = await c.q(
        "insert into identities(contact_id,connection_id,channel,address,consent,last_inbound) values($1,$2,'whatsapp','777777','granted',now()) returning id",
        [person.id, conn.id]
      )
      const { id, revision } = await actions['flows/save'].run(c, { name: 'Stock check', draft })
      await actions['flows/publish'].run(c, { id, revision })
      await trigger(c, {
        type: 'message',
        text: 'stock',
        channel: 'whatsapp',
        contactId: person.id,
        identityId: address.id,
        eventId: 'stock-1',
      })
    })
    for (let i = 0; i < 10 && (await tick(wid)); i++) {}
    await tenant(wid, async (c) => {
      const [outbound] = await c.q("select * from messages where direction='out'")
      assert.equal(outbound.body, expected)
      assert.deepEqual(outbound.meta.template.params, ['Lee', 'Jumper'])
      assert.equal(outbound.status, 'demo')
    })
  }))
