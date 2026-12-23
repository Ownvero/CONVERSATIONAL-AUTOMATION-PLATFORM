import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { type Action, type Ctx, seal, unseal, hash, fail, origin } from './core'
import { dispatchHandoff, handoffs } from './handoffs'
import { safeFetch, secureURL } from './safe'
export const scopes = [
  'contacts/list',
  'contacts/add',
  'contacts/detail',
  'contacts/convert',
  'contacts/suppress',
  'campaigns/list',
  'flows/list',
  'flows/webhook',
  'dashboard/overview',
] as const
export const kinds = [
  'webhook',
  'ownvero_crm',
  'ownvero-crm-hook',
  'ownvero-crm-suppression',
  'ownvero_sign',
  'service',
  'workforce',
  'ownvero_rank',
  'product',
  'booking',
  'payment',
] as const
const privateKinds = [
  'webhook',
  'ownvero_crm',
  'ownvero-crm-hook',
  'ownvero-crm-suppression',
  'ownvero_sign',
  'service',
  'workforce',
  'ownvero_rank',
]
export const actions: Record<string, Action> = {
  ...handoffs,
  'integrations/list': {
    role: 'viewer',
    read: true,
    run: async (c) => ({
      items: await c.q(
        `select id,kind,name,created_at,case when kind in ('product','booking','payment') then url else '' end url from integrations order by created_at desc`
      ),
      keys: ['owner', 'admin'].includes(c.role)
        ? await c.q(
            'select id,name,scopes,expires_at,last_used_at,created_at from api_keys order by created_at desc'
          )
        : [],
      handoffs: ['owner', 'admin'].includes(c.role)
        ? await c.q(
            `select h.id,i.name,i.kind,h.status,h.created_at,h.remote_id,h.remote_state,h.checked_at,h.reviewed_by is not null reviewed
           from integration_handoffs h join integrations i on (h.workspace_id,h.integration_id)=(i.workspace_id,i.id)
           order by h.created_at desc limit 50`
          )
        : [],
      scopes,
    }),
  },
  'integrations/key': {
    role: 'admin',
    run: async (c, b) => {
      const input = z
        .object({
          name: z.string().trim().min(1).max(80),
          scopes: z.array(z.enum(scopes)).min(1).max(12),
          expiresInDays: z.coerce.number().int().min(1).max(365).optional(),
        })
        .parse(b)
      const key = 'ov_' + randomBytes(32).toString('base64url')
      const expiresAt = new Date(Date.now() + (input.expiresInDays ?? 90) * 86400000)
      const [row] = await c.q(
        'insert into api_keys(name,scopes,user_id,digest,expires_at) values($1,$2,$3,$4,$5) returning id,expires_at',
        [input.name, input.scopes, c.uid, hash(key), expiresAt]
      )
      return { id: row.id, key, expiresAt: row.expires_at }
    },
  },
  'integrations/rotate-key': {
    role: 'admin',
    run: async (c, b) => {
      const p = z
        .object({ id: z.uuid(), expiresInDays: z.coerce.number().int().min(1).max(365).optional() })
        .parse(b)
      const [prev] = await c.q('delete from api_keys where id=$1 returning name,scopes,expires_at', [p.id])
      if (!prev) fail('API key not found.', 404)
      const key = 'ov_' + randomBytes(32).toString('base64url')
      const expiresAt = p.expiresInDays
        ? new Date(Date.now() + p.expiresInDays * 86400000)
        : prev.expires_at > new Date()
          ? prev.expires_at
          : new Date(Date.now() + 90 * 86400000)
      const [row] = await c.q(
        'insert into api_keys(name,scopes,user_id,digest,expires_at) values($1,$2,$3,$4,$5) returning id,expires_at',
        [prev.name, prev.scopes, c.uid, hash(key), expiresAt]
      )
      await c.emit('audit.api_key_rotated', { name: prev.name })
      return { id: row.id, key, expiresAt: row.expires_at }
    },
  },
  'integrations/revoke': {
    role: 'admin',
    run: async (c, b) => {
      await c.q('delete from api_keys where id=$1', [z.uuid().parse(b.id)])
      return { ok: true }
    },
  },
  'integrations/add': {
    role: 'admin',
    run: async (c, b) => {
      const s = z
        .object({
          name: z.string().trim().min(1).max(80),
          kind: z.enum(kinds),
          url: z.string().trim().max(2000),
          secret: z.string().trim().max(2000).optional(),
          websiteId: z.string().optional(),
          signingKey: z.string().trim().min(32).max(2048).optional(),
          agentId: z.uuid().optional(),
        })
        .parse(b)
      const url = secureURL(s.url)
      if (privateKinds.includes(s.kind) && c.demo) fail('External calls are disabled in sample workspaces.')
      if (privateKinds.includes(s.kind) && (!s.secret || s.secret.length < 16))
        fail('Provide a secret of at least 16 characters.')
      if (s.kind === 'workforce') {
        if (!s.signingKey || !s.agentId || !s.secret || s.secret.length < 32)
          fail('Provide a service key, signing key and CRM agent ID.')
        s.secret = JSON.stringify({ token: s.secret, signingKey: s.signingKey })
      }
      if (s.kind === 'workforce' || s.kind === 'service') {
        url.pathname = '/'
        url.search = ''
      }
      if (
        s.kind === 'ownvero_rank' &&
        (!/^\/api\/webhooks\/ownvero-crm\/[a-zA-Z0-9_-]{1,128}$/.test(url.pathname) || url.search)
      )
        fail('Use the complete Ownvero Rank project webhook URL.')
      if (s.kind === 'ownvero-crm-suppression') {
        if (!s.secret || s.secret.length < 32)
          fail('Provide an Ownvero CRM suppression secret of at least 32 characters.')
        url.pathname = '/api/delivery/suppress'
        url.search = ''
      }
      if (s.kind === 'ownvero_crm') {
        z.uuid().parse(s.websiteId)
        url.pathname = '/api/v1/events'
        url.search = ''
      }
      if (s.kind === 'ownvero_sign') {
        url.pathname = '/api/v1/templates'
        url.search = ''
      }
      if (s.kind === 'ownvero-crm-hook' && !/^\/api\/public\/hooks\/[0-9a-f-]{36}$/i.test(url.pathname))
        fail('Paste the full Ownvero CRM journey hook URL.')
      const [record] = await c.q(
        'insert into integrations(kind,name,url,secret,options) values($1,$2,$3,$4,$5) returning id',
        [
          s.kind,
          s.name,
          url.href,
          s.secret ? seal(s.secret) : '',
          { websiteId: s.websiteId, agentId: s.agentId },
        ]
      )
      if (!privateKinds.includes(s.kind)) {
        await c.q('insert into inbox_replies(title,body) values($1,$2) on conflict do nothing', [
          s.name,
          url.href,
        ])
      }
      return record
    },
  },
  'integrations/remove': {
    role: 'admin',
    run: async (c, b) => {
      const [r] = await c.q('delete from integrations where id=$1 returning name,url,kind', [
        z.uuid().parse(b.id),
      ])
      if (r && !privateKinds.includes(r.kind))
        await c.q('delete from inbox_replies where title=$1 and body=$2', [r.name, r.url])
      return { ok: true }
    },
  },
  'integrations/templates': {
    role: 'admin',
    read: true,
    run: async (c, b) => {
      const [r] = await c.q("select * from integrations where id=$1 and kind='ownvero_sign'", [
        z.uuid().parse(b.id),
      ])
      if (!r || c.demo) fail('Configure an Ownvero Sign connection first.')
      const res = await safeFetch(r.url, { headers: { Authorization: 'Bearer ' + unseal(r.secret) } })
      if (res.status !== 200) fail('Could not read templates. Check your Ownvero Sign read key.')
      return ownveroSignTemplates(JSON.parse(res.body))
    },
  },
}
export function ownveroSignTemplates(payload: unknown) {
  return z
    .object({
      object: z.literal('list'),
      data: z.array(z.object({ id: z.uuid().optional(), name: z.string(), roles: z.array(z.string()) })),
    })
    .parse(payload).data
}
export function eventRequest(item: any, event: any, secret: string, contact?: any) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Idempotency-Key': event.id }
  let body: string
  if (item.kind === 'ownvero_crm') {
    headers.Authorization = 'Bearer ' + secret
    body = JSON.stringify({
      events: [
        {
          websiteId: item.options.websiteId,
          name: event.topic,
          url: '/ownvero/' + event.topic.split('.')[0],
          timestamp: new Date(event.created_at).toISOString(),
          idempotencyKey: event.id,
          distinctId: event.payload.contactId || event.payload.runId || event.id,
          data: event.payload,
        },
      ],
    })
  } else if (item.kind === 'ownvero-crm-hook') {
    const [firstName, ...last] = contact.name.split(/\s+/)
    body = JSON.stringify({
      email: contact.email,
      firstName,
      lastName: last.join(' '),
      ownveroId: contact.id,
    })
    headers['X-Ownvero-CRM-Signature'] = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
  } else {
    body = JSON.stringify({
      id: event.id,
      type: event.topic,
      createdAt: event.created_at,
      data: event.payload,
    })
    const ts = String(Math.floor(Date.now() / 1000))
    headers['X-Ownvero-Timestamp'] = ts
    headers['X-Ownvero-Signature'] =
      'sha256=' +
      createHmac('sha256', secret)
        .update(ts + '.' + body)
        .digest('hex')
  }
  return { headers, body, method: 'POST' }
}
export async function deliverEvent(c: Ctx, b: any, send = safeFetch) {
  if (b.handoffId) return dispatchHandoff(c, b.handoffId, send)
  if (c.demo) return
  const [item] = await c.q(
    "select * from integrations where id=$1 and kind in ('webhook','ownvero_crm','ownvero-crm-hook','ownvero_rank','ownvero-crm-suppression') for share",
    [b.integrationId]
  )
  const [event] = await c.q('select * from events where id=$1', [b.eventId])
  if (!item || !event) return
  if (item.kind === 'ownvero_rank') return deliverOwnveroRank(c, item, event, send)
  if (item.kind === 'ownvero-crm-suppression') {
    if (event.topic !== 'email.unsubscribed') return
    const [identity] = await c.q(
      `select i.address from identities i join contacts p on (i.workspace_id,i.contact_id)=(p.workspace_id,p.id)
       where i.id=$1 and i.channel='email' and i.consent='revoked' and p.suppressed for share of i,p`,
      [event.payload.identityId]
    )
    if (!identity) return
    const result = await send(item.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': event.id,
        Authorization: 'Bearer ' + unseal(item.secret),
      },
      body: JSON.stringify({ email: z.email().parse(identity.address), reason: 'unsubscribe' }),
    })
    if (result.status !== 202) throw Error('Ownvero CRM rejected suppression')
    z.object({ accepted: z.literal(true) }).parse(JSON.parse(result.body))
    await c.emit('outbox.suppression', { integrationId: item.id, eventId: event.id })
    return
  }
  let contact
  if (item.kind === 'ownvero-crm-hook') {
    ;[contact] = await c.q(
      "select id,name,email from contacts where id=$1 and not suppressed and email<>'' for share",
      [event.payload.contactId]
    )
    if (!contact) return
  }
  const response = await send(item.url, eventRequest(item, event, unseal(item.secret), contact))
  if (response.status < 200 || response.status > 299) throw Error('Integration rejected delivery')
  if (item.kind === 'ownvero_crm') {
    // A 207 can contain partial errors. Bind the acknowledgement to the event.
    z.object({
      results: z.tuple([
        z.object({ idempotencyKey: z.literal(event.id), status: z.enum(['accepted', 'duplicate']) }),
      ]),
    }).parse(JSON.parse(response.body))
  }
  if (item.kind === 'ownvero-crm-hook') {
    z.union([
      z.object({ received: z.literal(true), duplicate: z.literal(true) }),
      z.object({
        received: z.literal(true),
        outcome: z.literal('accepted'),
        contactId: z.number().int().positive(),
      }),
    ]).parse(JSON.parse(response.body))
  }
}

// The Ownvero Rank receiver accepts one signed event per project. Use an observed
// form entry and settled GBP order. Never infer a referrer or convert money.
async function deliverOwnveroRank(
  c: Ctx,
  item: { id: string; url: string; secret: string },
  event: { id: string; topic: string; created_at: Date; payload: { id?: string; contactId?: string } },
  send: typeof safeFetch
) {
  const sale = event.topic === 'conversion.created'
  if (!sale && event.topic !== 'contact.created') return
  const [entry] = await c.q(
    `select e.id,e.form_id,e.social_link_id from crm_entries e
    join contacts p on (p.workspace_id,p.id)=(e.workspace_id,e.contact_id)
    where p.id=$1 and not p.suppressed and e.created_at<=(select created_at from events where id=$2)
    order by e.created_at desc,e.id limit 1 for share of p,e`,
    [event.payload.contactId, event.id]
  )
  if (!entry) return
  let valuePence = 0
  if (sale) {
    const [order] = await c.q(
      `select o.price from sales_orders o
      join conversions v on (o.workspace_id,o.id,o.contact_id)=(v.workspace_id,v.id,v.contact_id)
      where o.id=$1 and o.contact_id=$2 and o.live and o.status='paid' and o.settled_at is not null
        and v.evidence='stripe' and v.currency='GBP' and o.currency='GBP' and v.value*100=o.price
      for share of o,v`,
      [event.payload.id, event.payload.contactId]
    )
    if (!order) return
    valuePence = order.price
  }
  const landingUrl =
    origin +
    '/api/v1/forms/' +
    c.wid +
    '/' +
    entry.form_id +
    (entry.social_link_id ? '?from=' + entry.social_link_id : '')
  const externalRef = 'ownvero:' + (sale ? event.payload.id : entry.id)
  const body = JSON.stringify({
    externalRef,
    eventType: sale ? 'conversion' : 'enquiry',
    landingUrl,
    valuePence,
  })
  const ts = String(Date.now())
  const result = await send(item.url, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': externalRef,
      'X-Ownvero-Rank-Timestamp': ts,
      'X-Ownvero-Rank-Signature':
        'sha256=' +
        createHmac('sha256', unseal(item.secret))
          .update(ts + '.' + body)
          .digest('hex'),
    },
  })
  if (![200, 201].includes(result.status)) throw Error('Ownvero Rank rejected delivery')
  const receipt = z
    .object({
      accepted: z.literal(true),
      id: z.string().regex(/^[a-z0-9_-]{1,128}$/i),
      duplicate: z.boolean(),
    })
    .parse(JSON.parse(result.body))
  await c.emit('outbox.signal', {
    integrationId: item.id,
    eventId: event.id,
    remoteId: receipt.id,
    duplicate: receipt.duplicate,
  })
}
