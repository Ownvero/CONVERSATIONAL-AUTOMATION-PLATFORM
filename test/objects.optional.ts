import { fixture } from './support'
import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { id, tenant } from '../src/server/core'
import { inbound } from '../src/server/inbox'
import { cleanupFiles, saveFile, freshMedia, fileRoutes } from '../src/server/inbox-files'

test('S3 offload stores ciphertext, serves a signed ticket and removes the object on erasure', async () => {
  const {
    S3_ENDPOINT: endpoint,
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
    S3_BUCKET: Bucket,
  } = process.env
  if (
    !endpoint ||
    !accessKeyId ||
    !secretAccessKey ||
    !Bucket ||
    !Bucket.startsWith('test-') ||
    new URL(endpoint).hostname !== '127.0.0.1'
  )
    throw Error('Use a local test bucket on 127.0.0.1')
  const client = new S3Client({
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    region: 'us-east-1',
    forcePathStyle: true,
  })
  const app = Fastify()
  fileRoutes(app)
  try {
    await fixture(async (wid) => {
      const file = id(),
        payload = Buffer.from('Encrypted example ' + id())
      const media = await tenant(wid, async (c) => {
        const [k] = await c.q(
          "insert into connections(channel,account,status) values('webchat','test','connected') returning id"
        )
        const m = await inbound(c, {
          channel: 'webchat',
          connectionId: k.id,
          eventId: id(),
          text: 'Attachment',
          address: 'visitor',
        })
        assert('messageId' in m)
        await saveFile(c, m.messageId, file, {
          name: 'notes.txt',
          mime: 'text/plain',
          bytes: payload.length,
          base64: payload.toString('base64'),
          type: 'file',
        })
        await cleanupFiles(c)
        const [r] = await c.q('select ciphertext,object_key from inbox_files where id=$1', [file])
        assert.equal(r.ciphertext, null)
        assert.equal(r.object_key, 'inbox/' + wid + '/' + file)
        return freshMedia(c, { attachmentId: file, type: 'file' })
      })
      const Key = 'inbox/' + wid + '/' + file
      const ciphertext = await (
        await client.send(new GetObjectCommand({ Bucket, Key }))
      ).Body!.transformToString()
      assert.ok(!ciphertext.includes(payload.toString('base64')))
      const u = new URL(media.url)
      const got = await app.inject({ url: u.pathname + u.search })
      assert.equal(got.statusCode, 200)
      assert.deepEqual(got.rawPayload, payload)
      await tenant(wid, async (c) => {
        await c.q('delete from messages')
        await cleanupFiles(c)
      })
      await assert.rejects(
        client.send(new HeadObjectCommand({ Bucket, Key })),
        (e: any) => e.$metadata.httpStatusCode === 404
      )
    })
  } finally {
    await app.close()
    client.destroy()
  }
})
