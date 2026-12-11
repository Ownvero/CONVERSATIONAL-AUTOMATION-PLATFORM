import type { FastifyInstance } from 'fastify'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { z } from 'zod'
import { fail, origin, seal, tenant, unseal, type Ctx } from './core'
import type { validateUpload } from './inbox-rules'

const bucket = process.env.S3_BUCKET
let storage: S3Client | undefined
function client() {
  if (!bucket || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY)
    fail('Object storage is unavailable', 503)
  storage ??= new S3Client({
    endpoint: process.env.S3_ENDPOINT || undefined,
    region: process.env.S3_REGION || 'us-east-1',
    forcePathStyle: !!process.env.S3_ENDPOINT,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    },
    maxAttempts: 2,
  })
  return storage
}

export async function saveFile(
  c: Ctx,
  messageId: string,
  fileId: string,
  file: NonNullable<ReturnType<typeof validateUpload>>
) {
  await c.q('insert into inbox_files(id,message_id,name,mime,bytes,ciphertext) values($1,$2,$3,$4,$5,$6)', [
    fileId,
    messageId,
    file.name,
    file.mime,
    file.bytes,
    seal(file.base64),
  ])
}

// Periodic work runs inside a tenant transaction. Keys are deterministic across retries.
export async function cleanupFiles(c: Ctx) {
  if (!bucket || c.demo) return
  const s3 = client()
  const removed = await c.q(
    'select id,object_key from inbox_file_gc where workspace_id=$1 limit 20 for update skip locked',
    [c.wid]
  )
  for (const row of removed) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.object_key }), {
      abortSignal: AbortSignal.timeout(8000),
    })
    await c.q('delete from inbox_file_gc where workspace_id=$1 and id=$2', [c.wid, row.id])
  }
  const files = await c.q(
    'select id,ciphertext from inbox_files where workspace_id=$1 and ciphertext is not null order by created_at limit 10 for update skip locked',
    [c.wid]
  )
  for (const file of files) {
    const key = 'inbox/' + c.wid + '/' + file.id
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.ciphertext,
        ContentType: 'application/octet-stream',
      }),
      { abortSignal: AbortSignal.timeout(8000) }
    )
    await c.q('update inbox_files set object_key=$3,ciphertext=null where workspace_id=$1 and id=$2', [
      c.wid,
      file.id,
      key,
    ])
  }
}
function urlFor(wid: string, file: string, ttl: number) {
  const ticket = seal(JSON.stringify({ purpose: 'attachment', wid, file, expires: Date.now() + ttl * 1000 }))
  return `${origin}/api/v1/files/${wid}/${file}?ticket=${encodeURIComponent(ticket)}`
}
export async function freshMedia(c: Ctx, media: any) {
  if (!media?.attachmentId) return media
  const [file] = await c.q('select id,name from inbox_files where workspace_id=$1 and id=$2', [
    c.wid,
    media.attachmentId,
  ])
  if (!file) fail('Attachment no longer available', 404)
  return { name: file.name, type: media.type, url: urlFor(c.wid, file.id, 3600) }
}
// Sign only the attachment joined by message_id in the history query.
export function addDownload(c: Ctx, row: any) {
  if (row.attachment_id) row.media = { ...row.media, url: urlFor(c.wid, row.attachment_id, 900) }
  return row
}

export function fileRoutes(app: FastifyInstance) {
  app.get('/api/v1/files/:wid/:file', async (req, reply) => {
    const { wid, file } = z.object({ wid: z.uuid(), file: z.uuid() }).parse(req.params)
    const { ticket } = z.object({ ticket: z.string().min(1).max(1000) }).parse(req.query)
    try {
      const token = JSON.parse(unseal(ticket))
      if (
        token.purpose !== 'attachment' ||
        token.wid !== wid ||
        token.file !== file ||
        !(token.expires > Date.now())
      )
        throw new Error()
    } catch {
      fail('Download expired or invalid. Refresh the conversation to get a new link.', 403)
    }
    const row = await tenant(wid, async (c) => {
      const [fileRow] = await c.q(
        'select name,mime,ciphertext,object_key from inbox_files where workspace_id=$1 and id=$2',
        [wid, file]
      )
      if (!fileRow || (c.demo && fileRow.object_key)) fail('File unavailable', 404)
      return fileRow
    })
    let encrypted = row.ciphertext
    if (row.object_key) {
      const result = await client().send(new GetObjectCommand({ Bucket: bucket, Key: row.object_key }), {
        abortSignal: AbortSignal.timeout(8000),
      })
      if (!result.Body || !result.ContentLength || result.ContentLength > 5000000) fail('Invalid object', 502)
      encrypted = await result.Body.transformToString()
    }
    return reply
      .headers({
        'Cache-Control': 'private, no-store',
        'Content-Type': row.mime,
        'Content-Disposition': 'attachment; filename="' + row.name + '"',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Referrer-Policy': 'no-referrer',
      })
      .send(Buffer.from(unseal(encrypted), 'base64'))
  })
}
