import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { type Action, type Ctx, seal, unseal, hash, fail } from './core'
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
export const kinds = ['webhook', 'ovelio', 'ovelio-hook', 'pactora', 'product', 'booking', 'payment'] as const
const privateKinds = ['webhook', 'ovelio', 'ovelio-hook', 'pactora']
export const actions: Record<string, Action> = {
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
      const expiresAt = input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86400000) : null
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
        : prev.expires_at || null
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
        })
        .parse(b)
      const url = secureURL(s.url)
      if (privateKinds.includes(s.kind) && c.demo) fail('External calls are disabled in sample workspaces.')
      if (privateKinds.includes(s.kind) && (!s.secret || s.secret.length < 16))
        fail('Provide a secret of at least 16 characters.')
      if (s.kind === 'ovelio') {
        z.uuid().parse(s.websiteId)
        url.pathname = '/api/v1/events'
        url.search = ''
      }
      if (s.kind === 'pactora') {
        url.pathname = '/api/v1/templates'
        url.search = ''
      }
      if (s.kind === 'ovelio-hook' && !/^\/api\/public\/hooks\/[0-9a-f-]{36}$/i.test(url.pathname))
        fail('Paste the full OVELIO journey hook URL.')
      const [record] = await c.q(
        'insert into integrations(kind,name,url,secret,options) values($1,$2,$3,$4,$5) returning id',
        [s.kind, s.name, url.href, s.secret ? seal(s.secret) : '', { websiteId: s.websiteId }]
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
      const [r] = await c.q("select * from integrations where id=$1 and kind='pactora'", [
        z.uuid().parse(b.id),
      ])
      if (!r || c.demo) fail('Configure a PACTORA connection first.')
      const res = await safeFetch(r.url, { headers: { Authorization: 'Bearer ' + unseal(r.secret) } })
      if (res.status !== 200) fail('Could not read templates. Check your PACTORA read key.')
      return pactoraTemplates(JSON.parse(res.body))
    },
  },
}
export function pactoraTemplates(payload: unknown) {
  return z
    .object({
      object: z.literal('list'),
      data: z.array(z.object({ name: z.string(), roles: z.array(z.string()) })),
    })
    .parse(payload).data
}
export function eventRequest(item: any, event: any, secret: string, contact?: any) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Idempotency-Key': event.id }
  let body: string
  if (item.kind === 'ovelio') {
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
  } else if (item.kind === 'ovelio-hook') {
    const [firstName, ...last] = contact.name.split(/\s+/)
    body = JSON.stringify({
      email: contact.email,
      firstName,
      lastName: last.join(' '),
      ownveroId: contact.id,
    })
    headers['X-OVELIO-Signature'] = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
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
export async function deliverEvent(c: Ctx, b: any) {
  if (c.demo) return
  const [item] = await c.q(
    "select * from integrations where id=$1 and kind in ('webhook','ovelio','ovelio-hook')",
    [b.integrationId]
  )
  const [event] = await c.q('select * from events where id=$1', [b.eventId])
  if (!item || !event) return
  let contact
  if (item.kind === 'ovelio-hook') {
    ;[contact] = await c.q(
      "select id,name,email from contacts where id=$1 and not suppressed and email<>''",
      [event.payload.contactId]
    )
    if (!contact) return
  }
  const response = await safeFetch(item.url, eventRequest(item, event, unseal(item.secret), contact))
  if (response.status < 200 || response.status > 299) throw Error('Integration rejected delivery')
  if (item.kind === 'ovelio' && JSON.parse(response.body).results?.some((r: any) => r.status === 'failed'))
    throw Error('Analytics event rejected')
}
