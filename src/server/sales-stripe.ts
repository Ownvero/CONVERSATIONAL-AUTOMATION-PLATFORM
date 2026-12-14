import { createHmac, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { type Action, type Ctx, fail, preview, tenant, seal, unseal } from './core'
import { getPerson } from './crm-contacts'
import { recordOutcome } from './sales-outcomes'
import { safeFetch, secureURL } from './safe'

const sessionID = z.string().regex(/^cs_(live|test)_[A-Za-z0-9]{8,200}$/)
const api = 'https://api.stripe.com/v1/checkout/sessions'
const supportedEvents = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.expired',
])
const fields = z.strictObject({
  key: z
    .string()
    .trim()
    .regex(/^rk_(test|live)_[A-Za-z0-9]{16,256}$/, 'Use a restricted Stripe key for Checkout Sessions.'),
  signing: z
    .string()
    .trim()
    .regex(/^whsec_[A-Za-z0-9]{16,256}$/, 'Enter the endpoint signing secret.'),
  success: z.string().trim().max(1024),
})
type Merchant = z.infer<typeof fields> & { revision: string; live: boolean }
type Transport = (
  url: string,
  options: Parameters<typeof safeFetch>[1]
) => Promise<{ status: number; body: string }>
type Order = {
  id: string
  contact_id: string | null
  item_id: string
  price: number
  name: string
  currency: string
  live: boolean
  gateway_revision: string
  session_id: string | null
  created_at: Date
  status: string
  attempts: number
}

async function merchant(c: Ctx): Promise<Merchant | undefined> {
  if (c.demo || preview) return
  const [gateway] = await c.q('select * from sales_gateways for share')
  if (!gateway) return
  return {
    ...fields.parse(JSON.parse(unseal(gateway.secret))),
    revision: gateway.revision,
    live: gateway.live,
  }
}

function validSignature(raw: Buffer, header: string, key: string) {
  const parts = header.split(',').map((x) => x.trim())
  const timestamp = parts.find((x) => x.startsWith('t='))?.slice(2)
  if (!timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300)
    return false
  const expected = createHmac('sha256', key)
    .update(timestamp + '.')
    .update(raw)
    .digest()
  return parts.some(
    (x) => /^v1=[0-9a-f]{64}$/.test(x) && timingSafeEqual(expected, Buffer.from(x.slice(3), 'hex'))
  )
}

// A signed webhook only wakes a read of the authenticated Session. No amount,
// URL, payment state or personal data from a webhook is persisted as evidence.
export function routes(app: FastifyInstance) {
  app.post('/api/v1/stripe/:workspace/events', { bodyLimit: 262144 }, async (req) => {
    const wid = z.uuid().parse((req.params as any).workspace)
    return tenant(wid, async (c) => {
      const m = await merchant(c)
      const raw = (req as any).rawBody
      if (
        !m ||
        !Buffer.isBuffer(raw) ||
        !validSignature(raw, String(req.headers['stripe-signature'] || ''), m.signing)
      )
        fail('Invalid Stripe signature.', 401)
      const event = req.body as any
      if (
        !event ||
        event.livemode !== m.live ||
        !supportedEvents.has(event.type) ||
        !/^evt_[A-Za-z0-9]{4,200}$/.test(event.id)
      )
        return { ignored: true }
      const session = event.data?.object
      const ref = z.uuid().safeParse(session?.client_reference_id)
      if (!ref.success || !sessionID.safeParse(session?.id).success) return { ignored: true }
      const [order] = await c.q(
        `select id from sales_orders where id=$1 and live=$2 and (session_id is null or session_id=$3)
        and status not in ('paid','expired','failed')`,
        [ref.data, m.live, session.id]
      )
      if (!order) return { ignored: true }
      await c.job('sales.checkout', { orderId: order.id, sessionId: session.id }, 'stripe:event:' + event.id)
      return { received: true }
    })
  })
}
function checkoutURL(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 8192) return
  try {
    const u = new URL(value)
    if (!u.username && !u.password && u.origin === 'https://checkout.stripe.com') return u.href
  } catch {}
}

async function lockOrder(c: Ctx, id: string): Promise<Order | undefined> {
  const [target] = await c.q('select contact_id from sales_orders where id=$1', [id])
  if (!target) return
  if (target.contact_id) await c.q('select id from contacts where id=$1 for update', [target.contact_id])
  return (await c.q('select * from sales_orders where id=$1 for update', [id]))[0]
}
async function release(c: Ctx, o: Order, status: 'expired' | 'failed') {
  await c.q("update sales_orders set status=$2,checkout='' where id=$1", [o.id, status])
  if (o.live)
    await c.q('update sales_catalog set available=available+1,revision=revision+1 where id=$1', [o.item_id])
  await c.emit('sales.' + status, { id: o.id })
}
async function applySession(c: Ctx, o: Order, s: any, revision: string, requestedId?: string) {
  if (
    !sessionID.safeParse(s?.id).success ||
    s.object !== 'checkout.session' ||
    s.mode !== 'payment' ||
    s.livemode !== o.live ||
    s.client_reference_id !== o.id ||
    s.metadata?.ownvero_item !== o.item_id ||
    s.amount_total !== o.price ||
    s.currency !== o.currency.toLowerCase() ||
    (requestedId && s.id !== requestedId) ||
    (o.session_id && s.id !== o.session_id)
  )
    return false
  if (s.status === 'open' && s.payment_status === 'unpaid') {
    const url = checkoutURL(s.url)
    const expiry = s.expires_at * 1000
    if (
      !url ||
      o.status === 'pending' ||
      !Number.isSafeInteger(expiry) ||
      expiry <= Date.now() ||
      expiry > Date.now() + 25 * 3600000
    )
      return false
    await c.q(
      "update sales_orders set status='open',session_id=$2,checkout=$3,gateway_revision=$4 where id=$1",
      [o.id, s.id, seal(JSON.stringify({ url, expiry })), revision]
    )
    // If the expiry webhook is lost, read Stripe before releasing any stock.
    await c.job(
      'sales.checkout',
      { orderId: o.id, sessionId: s.id },
      'stripe:expiry:' + o.id,
      new Date(expiry + 60000)
    )
    await c.emit('sales.open', { id: o.id })
    return true
  }
  if (s.status === 'expired' && s.payment_status === 'unpaid' && o.status !== 'pending') {
    await c.q('update sales_orders set session_id=$2 where id=$1', [o.id, s.id])
    await release(c, o, 'expired')
    return true
  }
  if (s.status !== 'complete') return false
  if (s.payment_status === 'unpaid') {
    await c.q("update sales_orders set status='pending',session_id=$2,checkout='' where id=$1", [o.id, s.id])
    await c.emit('sales.pending', { id: o.id })
    return true
  }
  if (
    s.payment_status !== 'paid' ||
    typeof s.payment_intent !== 'string' ||
    !/^pi_[a-zA-Z0-9]{4,200}$/.test(s.payment_intent)
  )
    return false
  await c.q(
    "update sales_orders set status='paid',session_id=$2,payment_id=$3,settled_at=now(),checkout='' where id=$1",
    [o.id, s.id, s.payment_intent]
  )
  if (o.contact_id && o.live)
    await recordOutcome(c, 'stripe', o.id, o.contact_id, o.name, o.currency, o.price)
  await c.emit('sales.paid', { id: o.id, live: o.live })
  return true
}

async function stripeRequest(m: Merchant, o: Order, sessionId: string | undefined, send: Transport) {
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + m.key,
    'Stripe-Version': '2026-11-18.endive',
  }
  let body: string | undefined
  if (!sessionId) {
    // Immutable order snapshots keep every retry byte-identical. Stripe retains
    // v1 idempotency results for at least 24 hours. We stop before that boundary.
    headers['Idempotency-Key'] = 'ownvero-checkout-' + o.id
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams({
      mode: 'payment',
      success_url: m.success,
      client_reference_id: o.id,
      'metadata[ownvero_item]': o.item_id,
      'payment_method_types[0]': 'card',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][product_data][name]': o.name,
      'line_items[0][price_data][currency]': o.currency.toLowerCase(),
      'line_items[0][price_data][unit_amount]': String(o.price),
    }).toString()
  }
  const res = await send(sessionId ? api + '/' + sessionID.parse(sessionId) : api, {
    method: sessionId ? 'GET' : 'POST',
    headers,
    body,
    timeout: 8000,
    limit: 262144,
  })
  const json = JSON.parse(res.body)
  if (res.status === 200) return { session: json }
  // Validation errors are pre-execution, unlike timeouts or Stripe 5xx errors.
  return { rejected: res.status === 400 && json?.error?.type === 'invalid_request_error' }
}

async function quarantine(c: Ctx, o: Order) {
  await c.q("update sales_orders set status='review',checkout='' where id=$1", [o.id])
  await c.emit('sales.review', { id: o.id })
}

export async function handleCheckout(
  c: Ctx,
  b: { orderId: string; sessionId?: string },
  send: Transport = safeFetch
) {
  const o = await lockOrder(c, b.orderId)
  if (!o || ['paid', 'expired', 'failed'].includes(o.status)) return
  const m = await merchant(c)
  const sid = b.sessionId || o.session_id || undefined
  if (o.session_id && o.session_id !== sid) return
  if (!sid) {
    if (o.status !== 'queued') return
    const [contact] = await c.q('select id from contacts where id=$1 and not suppressed', [o.contact_id])
    if (
      !m ||
      o.gateway_revision !== m.revision ||
      !contact ||
      Date.now() - o.created_at.getTime() > 23 * 3600000
    ) {
      // The first request may have reached Stripe before an earlier DB rollback.
      return quarantine(c, o)
    }
  }
  if (!m || m.live !== o.live) fail('Reconnect the matching Stripe account.', 409)
  const result = await stripeRequest(m, o, sid, send).catch(() => null)
  if (result?.session && (await applySession(c, o, result.session, m.revision, sid))) return
  if (sid) fail('Unable to verify this Stripe session. Check the account, amount and session ID.', 409)
  if (result?.rejected && !o.attempts) return release(c, o, 'failed')
  if (result?.session || o.attempts >= 3) return quarantine(c, o)
  await c.q('update sales_orders set attempts=attempts+1 where id=$1', [o.id])
  return new Date(Date.now() + 15000 * 2 ** o.attempts)
}

export const stripe: Record<string, Action> = {
  'sales/connect': {
    role: 'admin',
    run: async (c, b) => {
      if (c.demo || preview) fail('Stripe is disabled on demo installations.', 403)
      const p = fields.parse(b)
      p.success = secureURL(p.success).href
      const live = p.key.startsWith('rk_live_')
      await c.q(
        `insert into sales_gateways(live,secret) values ($1,$2)
        on conflict(workspace_id) do update set revision=gen_random_uuid(),live=excluded.live,secret=excluded.secret`,
        [live, seal(JSON.stringify(p))]
      )
      return { live }
    },
  },
  'sales/disconnect': {
    role: 'admin',
    run: async (c) => {
      await c.q('delete from sales_gateways')
      return { disconnected: true }
    },
  },
  'sales/order': {
    role: 'agent',
    run: async (c, b) => {
      const p = z
        .strictObject({
          requestId: z.uuid(),
          gatewayRevision: z.uuid(),
          itemId: z.uuid(),
          revision: z.int().positive(),
          contactId: z.uuid(),
        })
        .parse(b)
      const person = await getPerson(c, p.contactId, true)
      const [prior] = await c.q('select id,contact_id,item_id from sales_orders where request_id=$1', [
        p.requestId,
      ])
      if (prior) {
        if (prior.item_id !== p.itemId || prior.contact_id !== p.contactId) fail('Use a new request ID.', 409)
        return { id: prior.id }
      }
      if (person.suppressed) fail('This contact is suppressed.', 409)
      const m = await merchant(c)
      if (!m) fail('Set up Stripe for this workspace.', 409)
      if (m.revision !== p.gatewayRevision)
        fail('Stripe settings changed. Review the payment mode again.', 409)
      if (
        (
          await c.q(
            `select id from sales_orders where contact_id=$1 and item_id=$2 and live=$3
        and status not in ('expired','failed','paid')`,
            [p.contactId, p.itemId, m.live]
          )
        ).length
      )
        fail('There is an existing checkout for this contact and item.', 409)
      const [item] = await c.q(
        "select * from sales_catalog where id=$1 and kind='product' and revision=$2 and available>0 for update",
        [p.itemId, p.revision]
      )
      if (!item) fail('Inventory or price changed. Review the current catalogue.', 409)
      if (m.live)
        await c.q('update sales_catalog set available=available-1,revision=revision+1 where id=$1', [
          p.itemId,
        ])
      const [order] = await c.q(
        `insert into sales_orders(request_id,contact_id,item_id,price,currency,name,live,gateway_revision)
        values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [p.requestId, p.contactId, p.itemId, item.price, item.currency, item.name, m.live, m.revision]
      )
      await c.job('sales.checkout', { orderId: order.id }, 'stripe:create:' + order.id)
      return order
    },
  },
  'sales/link': {
    role: 'agent',
    read: true,
    run: async (c, b) => {
      const [row] = await c.q(
        `select checkout from sales_orders o join contacts p on p.workspace_id=o.workspace_id and p.id=o.contact_id
        join sales_gateways g on g.workspace_id=o.workspace_id and g.live=o.live and g.revision=o.gateway_revision
        where o.id=$1 and o.status='open' and not p.suppressed`,
        [z.uuid().parse(b.id)]
      )
      const sealed = row && unseal(row.checkout)
      const link = sealed?.startsWith('{') && JSON.parse(sealed)
      const url = link?.expiry > Date.now() && checkoutURL(link.url)
      if (!url || c.demo || preview) fail('This checkout is no longer available.', 409)
      return { url }
    },
  },
  'sales/reconcile': {
    role: 'agent',
    run: async (c, b) => {
      const p = z.strictObject({ id: z.uuid(), sessionId: sessionID.optional() }).parse(b)
      const [order] = await c.q('select session_id from sales_orders where id=$1', [p.id])
      if (!order) fail('Order not found.', 404)
      const sessionId = order.session_id || p.sessionId
      if (!sessionId) fail('Enter the Stripe Checkout Session ID to check this order.')
      await handleCheckout(c, { orderId: p.id, sessionId })
      return { ok: true }
    },
  },
}
