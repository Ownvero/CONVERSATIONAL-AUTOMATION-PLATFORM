import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { fixture } from './support'
import { id, tenant, unseal } from '../src/server/core'

// This file has its own Node test process. Exercise the real SDK over loopback.
// The fixture checks request shape. It does not certify a remote bucket policy.
test('encrypted S3 offload, access control, failed writes and erasure over loopback', async () => {
  const requests: string[] = []
  let reject = true
  let ciphertext = ''
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const path = req.url!.split('?')[0]
    if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ')) return res.writeHead(401).end()
    requests.push(req.method + ' ' + path)
    if (reject) return res.writeHead(403).end()
    if (req.method === 'PUT') ciphertext = Buffer.concat(chunks).toString()
    if (req.method === 'DELETE') ciphertext = ''
    if (req.method === 'GET') {
      res.setHeader('Content-Length', Buffer.byteLength(ciphertext))
      return res.end(ciphertext)
    }
    res.writeHead(req.method === 'DELETE' ? 204 : 200).end()
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    Object.assign(process.env, {
      S3_BUCKET: 'ownvero-fixture',
      S3_ACCESS_KEY_ID: randomBytes(10).toString('hex'),
      S3_SECRET_ACCESS_KEY: randomBytes(20).toString('hex'),
      S3_ENDPOINT: 'http://127.0.0.1:' + address.port,
    })
    const { cleanupFiles, saveFile, freshMedia } = await import('../src/server/inbox-files')
    const { buildAPI } = await import('../src/server/api')
    const api = await buildAPI()
    try {
      await fixture(async (wid) => {
        const attachment = id()
        const path = '/ownvero-fixture/inbox/' + wid + '/' + attachment
        const text = 'Private service request'
        const base64 = Buffer.from(text).toString('base64')
        const media = await tenant(wid, async (c) => {
          const [message] = await c.q(`with person as (
            insert into contacts(name) values('Example') returning id
          ), identity as (
            insert into identities(contact_id, channel, address)
            select id,'email','person@example.test' from person returning id,contact_id
          ), thread as (
            insert into conversations(contact_id,identity_id) select contact_id,id from identity returning id
          ) insert into messages(conversation_id,direction,body) select id,'in','Request' from thread returning id`)
          await saveFile(c, message.id, attachment, {
            name: 'request.txt', mime: 'text/plain', type: 'file', bytes: text.length, base64,
          })
          return freshMedia(c, { attachmentId: attachment, type: 'file' })
        })
        const read = () => api.inject({ url: media.url })
        await assert.rejects(tenant(wid, cleanupFiles), (err: any) => err?.$metadata?.httpStatusCode === 403)
        assert.equal((await read()).body, text)
        assert.deepEqual(requests, ['PUT ' + path])
        reject = false
        await tenant(wid, cleanupFiles)
        assert(!ciphertext.includes(text) && !ciphertext.includes(base64))
        assert.equal(unseal(ciphertext), base64)
        const response = await read()
        assert.equal(response.body, text)
        assert.equal(response.headers['cache-control'], 'private, no-store')
        assert.equal((await api.inject({ url: media.url.replace(wid, id()) })).statusCode, 403)
        await tenant(wid, (c) => c.q('delete from inbox_files where id=$1', [attachment]))
        assert.equal((await read()).statusCode, 404)
        await tenant(wid, cleanupFiles)
        await tenant(wid, cleanupFiles)
        assert.equal(ciphertext, '')
        assert.deepEqual(requests, ['PUT ' + path, 'PUT ' + path, 'GET ' + path, 'DELETE ' + path])
      })
    } finally {
      await api.close()
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
