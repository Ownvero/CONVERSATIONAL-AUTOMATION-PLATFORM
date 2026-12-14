import { whatsAppFrame, applyWhatsAppRevocation } from './channels.whatsapp'
import { renderTemplate, supportedTemplate } from '../shared/whatsapp'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import sanitizeHtml from 'sanitize-html'
import { type Ctx, fail, origin, seal, tenant, unseal, hash } from './core'
import { instagramHook, settings, sendInstagram, unified, testAudience, approved } from './instagram-meta'
import { pool } from './core'
import { prepareComment } from './instagram'
import { authenticated } from './auth'
import { safeFetch } from './safe'
import { inbound } from './inbox'
import { suppressContact } from './crm'
import { metaProviders, providers, resolveChannelState, type Provider } from '../shared/channels'
import {
  type Keys,
  permanent,
  buildRequest,
  deliveryId,
  callProvider,
  jsonPost,
  bearer,
  basic,
  fb,
  telegram,
  resend,
  twilio,
  templateRow,
} from './channels.adapters'
import {
  equal,
  normalize,
  verifySignature,
  type NormalEvent,
  type Incoming,
  emailAddress,
} from './channels.events'
import { canMessageTikTok, allowLive, credentials, hook, refreshJob, saveTemplate, callback } from './channels.connect'
export { actions } from './channels.connect'

async function authorizedTemplate(c: Ctx, connection: any, message: any, k: Keys) {
  const { name, language, params } = message.meta.template
  const hasParams = Array.isArray(params) && params.length > 0
  const [existing] = await c.q(
    `select * from whatsapp_templates where workspace_id=$1 and connection_id=$2 and name=$3 and language=$4 and status='APPROVED'
     and (usable or variables>0)`,
    [c.wid, connection.id, name, language]
  )
  if (!existing || !/^\d+$/.test(existing.provider_id))
    throw permanent('Use an approved WhatsApp text template')
  const expectedVars = Number(existing.variables || 0)
  if (expectedVars === 0 && (!existing.usable || existing.body !== message.body))
    throw permanent('Use the exact approved WhatsApp text template')
  if (expectedVars > 0 && (!hasParams || params.length !== expectedVars))
    throw permanent(`Provide ${expectedVars} template parameter(s) matching the approved WhatsApp template`)
  if (!supportedTemplate(existing) || renderTemplate(existing.body, params || []) !== message.body)
    throw permanent('The message does not match the approved template and parameters')
  // A missed rejection, edit or suspension callback must not authorize a send.
  const current = templateRow(
    await callProvider({
      url: fb + '/' + existing.provider_id + '?fields=id,name,language,status,category,components',
      headers: bearer(k.token),
    })
  )
  if (current.name !== name || current.language !== language || current.provider_id !== existing.provider_id)
    throw permanent('WhatsApp template identity changed')
  await saveTemplate(c, connection.id, current)
  const validNow =
    current.status === 'APPROVED' &&
    current.category === existing.category &&
    (expectedVars === 0
      ? current.usable && current.body === message.body
      : current.parameterized && supportedTemplate(current) && current.variables === expectedVars && current.body === existing.body)
  if (!validNow)
    throw permanent('WhatsApp template has changed or lost approval')
}
export async function send(
  c: Ctx,
  connection: any,
  identity: any,
  message: any
): Promise<{ providerId: string }> {
  if (
    c.demo ||
    !connection ||
    connection.workspace_id !== c.wid ||
    connection.status !== 'connected' ||
    connection.config?.configuredOnly ||
    connection.config?.revoked ||
    connection.channel !== identity.channel ||
    !providers.includes(connection.channel) ||
    (identity.connection_id && identity.connection_id !== connection.id)
  )
    throw permanent('A matching live account is required')
  if (connection.channel === 'instagram') {
    if (connection.config?.unified) return sendInstagram(connection, identity, message)
    if (unified() || process.env.INSTAGRAM_LIVE_SENDS === 'false')
      throw permanent('Connect through Meta and enable Instagram sending first.')
  }
  if (connection.channel !== 'instagram' && resolveChannelState(connection) !== 'connected')
    throw permanent('Credentials expired or unavailable. Check this account.')
  if (connection.channel === 'sms' && message.media && Object.keys(message.media).length && connection.config?.mms !== true)
    throw permanent('MMS is unconfirmed. Check this Twilio number before sending media.')
  if (connection.channel === 'tiktok') {
    if (!canMessageTikTok(connection)) throw permanent('A separate TikTok Business Messaging grant is required')
    message = { ...message, meta: { ...message.meta, tiktokMessagingEligible: true } }
  }
  if (connection.config?.expiresAt && Date.parse(connection.config.expiresAt) <= Date.now())
    throw permanent('Credentials expired. Reconnect this account.')
  const k = credentials(connection)
  let request
  try {
    request = buildRequest(
      connection.channel,
      connection.account,
      k,
      identity.address,
      message,
      hook(c, connection.channel, connection.id)
    )
  } catch (e: any) {
    if (e.permanent) throw e
    throw permanent('Check the recipient and message format for this channel')
  }
  if (message.meta?.template) await authorizedTemplate(c, connection, message, k)
  const result = await callProvider(request, true)
  return { providerId: deliveryId(connection.channel, result) }
}

type Target = { wid: string; id: string }
const target = z.object({ wid: z.uuid(), id: z.union([z.uuid(), z.literal('meta'), z.literal('email')]) })
async function connections(c: Ctx, scope: Target) {
  if (c.demo) fail('Webhook unavailable', 403)
  if (scope.id === 'email')
    return c.q(
      "select * from connections where workspace_id=$1 and channel='email' and status='connected' and secret<>''",
      [c.wid]
    )
  if (scope.id === 'meta')
    return c.q(
      "select * from connections where workspace_id=$1 and channel=any($2::text[]) and status='connected' and secret<>''",
      [c.wid, metaProviders]
    )
  return c.q(
    "select * from connections where workspace_id=$1 and id=$2 and channel=any($3::text[]) and status='connected' and secret<>''",
    [
      c.wid,
      scope.id,
      providers.filter((v) => !metaProviders.includes(v) && !['email', 'youtube', 'bluesky'].includes(v)),
    ]
  )
}

export async function ingest(c: Ctx, connectionId: string, events: NormalEvent[]) {
  if (!events.length) return
  const values = events.map((e) => ({
    key: hash(JSON.stringify([e.kind, e.eventId])),
    payload: seal(JSON.stringify(e)),
  }))
  // The provider gets its success response only after the encrypted event and
  // the job referencing it have committed. The queue never contains raw PII.
  await c.q(
    `with added as (
    insert into channel_events(connection_id,event_key,payload)
    select $2::uuid,input.key,input.payload from jsonb_to_recordset($3::jsonb) as input(key text,payload text)
    on conflict(workspace_id,connection_id,event_key) do nothing returning id
  ) insert into jobs(workspace_id,kind,payload,key,due_at)
    select $1::uuid,'channels.ingest',jsonb_build_object('eventId',id),'channels.ingest/'||id,clock_timestamp() from added`,
    [c.wid, connectionId, JSON.stringify(values)]
  )
}
async function emailContent(e: Incoming, k: Keys, account: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(e.eventId)) fail('Invalid email identifier')
  const body = await callProvider({
    url: resend + '/emails/receiving/' + e.eventId,
    headers: bearer(k.token),
  })
  if (
    body.id !== e.eventId ||
    emailAddress(body.from) !== e.address ||
    !Array.isArray(body.to) ||
    !body.to.some((item: any) => emailAddress(item) === account)
  )
    fail('Email recipient does not match')
  const text =
    typeof body.text === 'string' && body.text.trim()
      ? body.text
      : sanitizeHtml(String(body.html || ''), { allowedTags: [], allowedAttributes: {} })
  e.text = (text || e.meta?.subject || '[Email]').slice(0, 100000)
  const first = body.attachments?.[0]
  if (first?.id) e.media = { type: 'file', name: first.filename || 'attachment', providerId: first.id }
}
async function processReceipt(
  c: Ctx,
  connectionId: string,
  event: Extract<NormalEvent, { kind: 'receipt' }>,
  age: number
) {
  const status = event.status === 'read' ? 'delivered' : event.status
  const meta = event.status === 'read' ? { readAt: new Date().toISOString() } : {}
  const matched = await c.q(
    `update messages m set status=case
      when m.status='failed' then m.status
      when m.status='delivered' and $3='sent' then m.status
      else $3 end,meta=m.meta||$4::jsonb
    from conversations v join identities i on i.workspace_id=v.workspace_id and i.id=v.identity_id
    where m.workspace_id=$1 and v.workspace_id=m.workspace_id and v.id=m.conversation_id and m.direction='out' and i.connection_id=$2
      and m.status in ('sent','delivered','failed','uncertain')
      and ((m.provider_id=$5) or ($6::timestamptz is not null and i.address=$7 and m.created_at <= $6 and m.provider_id is not null))
    returning m.id,m.status,i.contact_id`,
    [
      c.wid,
      connectionId,
      status,
      meta,
      event.providerId || null,
      event.watermark || null,
      event.address || null,
    ]
  )
  // The provider can deliver a receipt before the sender has committed its ID.
  if (!matched.length && event.providerId && age < 20000)
    throw new Error('Receipt awaiting send confirmation')
  for (const contact of new Set(matched.map((row) => row.contact_id)))
    if (event.suppress) await suppressContact(c, contact, 'Email provider bounce or complaint')
  if (matched.length)
    await c.emit('message.receipt', { connectionId, status: event.status, count: matched.length })
}

async function processEvent(c: Ctx, row: any, e: NormalEvent) {
  const k = credentials(row)
  if (e.kind === 'unfollow') {
    // Use the inbox lock so an out-of-order unsubscribe survives even the first contact insert.
    await c.q('select pg_advisory_xact_lock(hashtextextended($1,0))', [
      JSON.stringify([c.wid, row.id, row.channel, e.address]),
    ])
    const result = await c.q(
      "update identities set consent='revoked',last_inbound=null where workspace_id=$1 and connection_id=$2 and address=$3 returning contact_id,id",
      [c.wid, row.id, e.address]
    )
    if (!result.length)
      await c.q(
        'insert into crm_suppressions(workspace_id,fingerprint,global_opt_out) values($1,crm_fingerprint($1,$2,$3),false) on conflict do nothing',
        [c.wid, row.channel, e.address]
      )
    for (const i of result) {
      await c.q("insert into consents(contact_id,identity_id,status,source) values($1,$2,'revoked',$3)", [
        i.contact_id,
        i.id,
        row.channel + ' unsubscribe',
      ])
      await c.emit('contact.changed', { contactId: i.contact_id })
    }
  }
  if (e.kind === 'receipt')
    await processReceipt(c, row.id, e, Date.now() - new Date(row.received_at).getTime())
  if (e.kind === 'in') {
    if (row.channel === 'tiktok' && (!canMessageTikTok(row) || e.meta?.businessId !== row.account ||
        e.meta?.generation !== row.config.generation)) return
    if (row.channel === 'email') await emailContent(e, k, row.account)
    if (row.channel === 'telegram' && e.meta?.callbackId) {
      // Dismiss the spinner when possible. Expiration must not drop a valid message.
      await callProvider(
        jsonPost(telegram + k.token + '/answerCallbackQuery', { callback_query_id: e.meta.callbackId })
      ).catch(() => undefined)
    }
    await inbound(c, { ...e, connectionId: row.id, channel: row.channel })
  }
  if (e.kind === 'template') {
    // An APPROVED callback cannot make a template usable on its own. A fresh
    // provider read is also required immediately before sending.
    await c.q(
      'update whatsapp_templates set status=$4,updated_at=now() where workspace_id=$1 and connection_id=$2 and provider_id=$3',
      [c.wid, row.id, e.providerId, e.status]
    )
    await c.emit('channel.templates', { connectionId: row.id })
  }
  if (e.kind === 'app') {
    if (e.revoked)
      await c.q(
        "update connections set secret='',config='{}',status='revoked',updated_at=now() where workspace_id=$1 and id=$2",
        [c.wid, row.id]
      )
    await c.emit('channel.webhook', { connectionId: row.id, revoked: e.revoked })
  }
}

export async function handleJob(c: Ctx, kind: string, b: any): Promise<void | Date> {
  if (kind === 'channels.expire') {
    await c.q('delete from channel_oauth where workspace_id=$1 and id=$2 and expires_at<=clock_timestamp()', [
      c.wid,
      b.oauthId,
    ])
    return
  }
  if (kind === 'channels.refresh') return refreshJob(c, b)
  if (kind !== 'channels.ingest') throw new Error('Unknown channel job')
  const [row] = await c.q(
    `select k.*,e.payload,e.created_at as received_at from channel_events e
    join connections k on k.workspace_id=e.workspace_id and k.id=e.connection_id where e.workspace_id=$1 and e.id=$2 and e.processed_at is null for update of e`,
    [c.wid, b.eventId]
  )
  if (!row) return
  if (row.status === 'error') throw new Error('Channel requires reconnection')
  if (!c.demo && row.status === 'connected' && row.secret) {
    const e: NormalEvent = JSON.parse(unseal(row.payload))
    if (
      row.channel === 'instagram' &&
      row.config.unified &&
      e.kind === 'in' &&
      e.meta?.accountGeneration &&
      e.meta.accountGeneration !== row.config.generation
    ) {
      // A credential replacement invalidates work accepted under the previous grant.
      await c.emit('instagram.stale_event', { connectionId: row.id })
    } else if (row.channel === 'instagram' && row.config.unified && e.kind === 'in' && e.type === 'comment') {
      const decision = await prepareComment(c, row, e)
      if (decision instanceof Date) return decision
      if (decision) await processEvent(c, row, e)
    } else await processEvent(c, row, e)
  }
  await c.q("update channel_events set payload='',processed_at=now() where workspace_id=$1 and id=$2", [
    c.wid,
    b.eventId,
  ])
}

// A signed webhook can refer to a provider attachment. Only authenticated
// teammates can fetch the bytes. Provider credentials stay on the server.
async function mediaBytes(c: Ctx, messageId: string) {
  allowLive(c)
  const [row] = await c.q(
    `select k.*,m.provider_id,m.media from messages m
    join conversations v on v.workspace_id=m.workspace_id and v.id=m.conversation_id
    join identities i on i.workspace_id=m.workspace_id and i.id=v.identity_id
    join connections k on k.workspace_id=m.workspace_id and k.id=i.connection_id
    where m.workspace_id=$1 and m.id=$2 and m.direction='in' and k.status='connected'`,
    [c.wid, messageId]
  )
  if (!row?.media?.providerId || (row.channel !== 'instagram' && resolveChannelState(row) !== 'connected'))
    fail('Attachment unavailable', 404)
  const k = credentials(row),
    mediaId = String(row.media.providerId)
  let url = '',
    headers: Record<string, string> = {}
  const plainId = /^[a-zA-Z0-9_-]+$/
  if (row.channel === 'whatsapp' && /^\d+$/.test(mediaId)) {
    headers = bearer(k.token)
    const file = await callProvider({ url: fb + '/' + mediaId + '?phone_number_id=' + row.account, headers })
    if (new URL(file.url).hostname !== 'lookaside.fbsbx.com') fail('Unexpected media host', 502)
    url = file.url
  }
  if (row.channel === 'line' && plainId.test(mediaId)) {
    url = 'https://api-data.line.me/v2/bot/message/' + mediaId + '/content'
    headers = bearer(k.token)
  }
  if (row.channel === 'telegram' && plainId.test(mediaId)) {
    const file = await callProvider({ url: telegram + k.token + '/getFile?file_id=' + mediaId })
    const path = file.result?.file_path
    if (typeof path !== 'string' || !/^([\w-]+\/)*[\w-]+\.[\w-]+$/.test(path))
      fail('Unexpected file path', 502)
    url = 'https://api.telegram.org/file/bot' + k.token + '/' + path
  }
  if (row.channel === 'email' && plainId.test(row.provider_id) && plainId.test(mediaId)) {
    const file = await callProvider({
      url: resend + '/emails/receiving/' + row.provider_id + '/attachments/' + mediaId,
      headers: bearer(k.token),
    })
    url = file.download_url
  }
  if (
    row.channel === 'sms' &&
    plainId.test(row.provider_id) &&
    mediaId.startsWith(twilio + '/' + k.sid + '/Messages/' + row.provider_id + '/Media/')
  ) {
    url = mediaId
    headers = basic(k)
  }
  if (!url) fail('Attachment unavailable', 404)
  const limit = 8 * 1024 * 1024
  let result = await safeFetch(url, { headers, limit })
  if (row.channel === 'sms' && [301, 302, 303, 307, 308].includes(result.status) && result.headers.location) {
    // Follow one signed Twilio CDN redirect without forwarding credentials.
    result = await safeFetch(result.headers.location, { limit })
  }
  if (result.status !== 200) fail('The provider no longer has this attachment', 410)
  const raw = String(row.media.name || 'attachment')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')
    .slice(0, 120)
  const filename = /\.(?:jpg|jpeg|png|webp|gif|mp4|mov|mp3|ogg|wav|pdf|txt)$/i.test(raw) ? raw : raw + '.bin'
  return { bytes: result.bytes, filename }
}

export function routes(app: FastifyInstance) {
  app.get(instagramHook, async (req, reply) => {
    const p = req.query as Record<string, string>
    if (
      p['hub.mode'] !== 'subscribe' ||
      !equal(settings()?.INSTAGRAM_VERIFY_TOKEN, p['hub.verify_token']) ||
      typeof p['hub.challenge'] !== 'string'
    )
      fail('Verification failed', 403)
    return reply.type('text/plain').send(p['hub.challenge'])
  })
  app.post(instagramHook, { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const raw = (req as any).rawBody
    const rawBody = req.body as any
    const appSecret = settings()?.INSTAGRAM_META_APP_SECRET
    if (
      !appSecret ||
      !Buffer.isBuffer(raw) ||
      !verifySignature('instagram', { appSecret }, raw, req.headers, instagramHook, rawBody)
    )
      fail('Invalid webhook signature', 403)
    const envelopes = Array.isArray(rawBody) ? rawBody : [rawBody]
    if (
      !envelopes.length ||
      envelopes.some((item) => item?.object !== 'instagram' || !Array.isArray(item.entry)) ||
      !req.headers['content-type']?.startsWith('application/json')
    )
      fail('Invalid Instagram payload')
    const body = { object: 'instagram', entry: envelopes.flatMap((item) => item.entry) }
    const accounts = [
      ...new Set(body.entry.map((e: any) => String(e?.id)).filter((v: string) => /^\d{1,40}$/.test(v))),
    ]
    const { rows } = await pool.query('select * from instagram_routes where account=any($1::text[])', [
      accounts,
    ])
    for (const route of rows)
      await tenant(route.workspace_id, async (c) => {
        const [n] = await c.q(
          `select k.id,k.config->>'generation' as generation,coalesce(k.config->>'verifiedName',k.name) as name from connections k join instagram_routes r on r.connection_id=k.id and r.workspace_id=k.workspace_id
        where k.id=$1 and k.account=$2 and r.account=k.account and k.channel='instagram' and k.config->>'unified'='true' and k.status='connected'`,
          [route.connection_id, route.account]
        )
        if (c.demo || !n) return
        const events = normalize('instagram', route.account, {}, body).filter(
          (e) => e.kind !== 'in' || !e.name || '@' + e.name.toLowerCase() !== n.name.toLowerCase()
        )
        for (const e of events) {
          if (e.kind !== 'in') continue
          e.meta.accountGeneration = n.generation
          // Provenance is assigned only on this signature-verified callback.
          // Never persist the signature, app secret or raw request body.
          e.meta.signedInstagramWebhook = true
          if (e.type === 'comment') {
            const audience = testAudience()
            e.meta.commentSendingEnabled = approved() && (!audience || e.name?.toLowerCase() === audience)
            e.meta.restrictedAtReceipt = !!audience
          }
        }
        await ingest(c, n.id, events)
      })
    return { ok: true }
  })
  app.get('/api/v1/channels/whatsapp-launch', async (req, reply) => {
    const { html, policy } = await authenticated(req, 'admin', async c => whatsAppFrame(c))
    return reply.headers({
      'Cache-Control':'private,no-store',
      'Content-Security-Policy':policy,
      'Referrer-Policy':'no-referrer',
    }).type('text/html').send(html)
  })
  app.get('/api/v1/channels/oauth', async (req, reply) => {
    await authenticated(req, 'admin', (c) => callback(c, req.query))
    return reply
      .headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
      .redirect(origin + '/#channels')
  })
  app.get('/api/v1/channels/media/:messageId', async (req, reply) => {
    const { messageId } = z.object({ messageId: z.uuid() }).parse(req.params)
    const media = await authenticated(req, 'agent', async (c) => {
      try {
        return await mediaBytes(c, messageId)
      } catch {
        fail('Attachment unavailable or larger than 8 MB', 404)
      }
    })
    return reply
      .headers({
        'Cache-Control': 'private,no-store',
        'Content-Type': 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': 'attachment; filename="' + media.filename + '"',
      })
      .send(media.bytes)
  })
  app.get('/api/v1/channels/hooks/:wid/:id', async (req, reply) => {
    const scope = target.parse(req.params)
    const query = z
      .object({
        'hub.mode': z.literal('subscribe'),
        'hub.verify_token': z.string().max(128),
        'hub.challenge': z.string().max(4096),
      })
      .parse(req.query)
    await tenant(scope.wid, async (c) => {
      const rows = await connections(c, scope)
      if (
        scope.id !== 'meta' ||
        !rows.some((row) => equal(credentials(row).verifyToken, query['hub.verify_token']))
      )
        fail('Verification failed', 403)
    })
    return reply.type('text/plain').send(query['hub.challenge'])
  })
  app.post('/api/v1/channels/hooks/:wid/:id', { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const scope = target.parse(req.params)
    const body = req.body,
      raw = (req as any).rawBody
    const contentType = req.headers['content-type']?.split(';')[0]
    if (!body || !Buffer.isBuffer(raw) || req.url.includes('?')) fail('Invalid webhook request', 400)
    if (contentType === 'application/x-www-form-urlencoded') {
      const params = new URLSearchParams(raw.toString('utf8'))
      if (new Set(params.keys()).size !== params.size) fail('Duplicate form field', 400)
    }
    const sms = await tenant(scope.wid, async (c) => {
      const rows = await connections(c, scope)
      let accepted = false,
        twilio = false
      for (const row of rows) {
        const channel: Provider = row.channel,
          k = credentials(row)
        if (contentType !== (channel === 'sms' ? 'application/x-www-form-urlencoded' : 'application/json'))
          continue
        if (!verifySignature(channel, k, raw, req.headers, hook(c, channel, row.id), body)) continue
        if (channel === 'tiktok' && ['im.message', 'message.receive'].includes((body as any).event)) {
          const event = body as any
          const ids = [event.business_id, event.content?.business_id].filter(id => id != null)
          if (!canMessageTikTok(row) || !ids.length || !ids.every(id => String(id) === row.account)) continue
          const events = normalize(channel, row.account, k, body)
          for (const e of events) if (e.kind === 'in') e.meta.generation = row.config.generation
          await ingest(c, row.id, events)
          accepted = true
          continue
        }
        accepted = true
        if (channel === 'whatsapp' && await applyWhatsAppRevocation(c, row, k.waba, body)) continue
        if (channel === 'sms') twilio = true
        await ingest(c, row.id, normalize(channel, row.account, k, body))
      }
      if (!accepted) fail('Invalid webhook signature', 403)
      return twilio
    })
    if (sms) return reply.type('text/xml').send('<Response/>')
    return { ok: true }
  })
}
