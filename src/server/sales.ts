import { z } from 'zod'
import { type Ctx, type Action, fail } from './core'
import { getPerson, activity } from './crm-contacts'
import { recordOutcome } from './sales-outcomes'
import { pipelines } from './sales-pipeline'
import { stripe } from './sales-stripe'
export { routes } from './sales-stripe'

const item = {
  name: z.string().trim().min(1).max(100),
  currency: z.enum(['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'NZD']),
}
const price = z.int().min(0).max(99999999)
const stock = z.int().min(0).max(10000000)
const revision = z.int().positive()
const ref = { id: z.uuid(), revision }
const catalog = z.discriminatedUnion('kind', [
  z.strictObject({ ...item, kind: z.literal('product'), price: price.min(1), available: stock }),
  z.strictObject({ ...item, kind: z.literal('service'), price, minutes: z.int().min(5).max(720) }),
])

async function openSlot(c: Ctx, slotId: string) {
  const [slot] = await c.q(
    `select s.*,i.name,i.currency from sales_slots s join sales_catalog i on i.id=s.item_id and i.workspace_id=s.workspace_id
      where s.id=$1 and s.active and s.starts_at>clock_timestamp() for update of s`,
    [slotId]
  )
  if (
    !slot ||
    (await c.q('select 1 from sales_bookings where slot_id=$1 and not cancelled', [slotId])).length
  )
    fail('That time is no longer available. Refresh the calendar.', 409)
  return slot
}
async function checkOverlap(
  c: Ctx,
  contact: string,
  slot: { starts_at: Date; ends_at: Date },
  omit?: string
) {
  // The caller holds the contact lock, including when different resources are booked concurrently.
  if (
    (
      await c.q(
        `select 1 from sales_bookings b join sales_slots s on s.workspace_id=b.workspace_id and s.id=b.slot_id
    where b.contact_id=$1 and not b.cancelled and s.starts_at<$3 and s.ends_at>$2 and b.id is distinct from $4::uuid limit 1`,
        [contact, slot.starts_at, slot.ends_at, omit]
      )
    ).length
  )
    fail('This contact already has an appointment during that time.', 409)
}
const describe = (s: any) => [s.name, s.resource, s.starts_at.toISOString()].join(' · ')

export const actions: Record<string, Action> = {
  ...stripe,
  ...pipelines,
  'sales/list': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const { date, offset } = z
        .object({ date: z.iso.datetime().optional(), offset: z.int().min(0).max(1000000).default(0) })
        .parse(b)
      const [gateway] = await c.q('select revision,live from sales_gateways')
      const items = await c.q(
        'select id,kind,name,price,currency,available,minutes,revision from sales_catalog order by name'
      )
      const schedule = await c.q(
        `select s.id,s.resource,s.starts_at,s.ends_at,s.item_id,i.name,
            b.id booking_id,b.revision,b.contact_id,p.name customer
          from sales_slots s join sales_catalog i on i.id=s.item_id and i.workspace_id=s.workspace_id
          left join sales_bookings b on b.slot_id=s.id and b.workspace_id=s.workspace_id and not b.cancelled
          left join contacts p on p.id=b.contact_id and p.workspace_id=s.workspace_id
          where s.active and s.starts_at>=coalesce($1,now()) order by s.starts_at,s.id limit 251`,
        [date]
      )
      const orders = await c.q(
        `select o.id,o.name,o.price,o.currency,o.status,o.live,o.created_at,o.settled_at,o.contact_id,p.name customer,
          o.session_id is not null as has_session
          from sales_orders o left join contacts p on p.id=o.contact_id and p.workspace_id=o.workspace_id
          order by o.created_at desc,o.id limit 51 offset $1`,
        [offset]
      )
      const totals = await c.q(`select currency,count(*)::int orders,sum(price)::text minor from sales_orders
          where live and status='paid' group by currency order by currency`)
      return {
        items,
        schedule: schedule.slice(0, 250),
        moreSlots: schedule.length > 250,
        orders: orders.slice(0, 50),
        moreOrders: orders.length > 50,
        totals,
        gateway: gateway || null,
      }
    },
  },
  'sales/create': {
    role: 'editor',
    run: async (c, b) => {
      const p = catalog.parse(b)
      const [row] = await c.q(
        `insert into sales_catalog(kind,name,currency,price,minutes,available)
        values($1,$2,$3,$4,$5,$6) returning *`,
        [
          p.kind,
          p.name,
          p.currency,
          p.price,
          p.kind === 'service' ? p.minutes : null,
          p.kind === 'product' ? p.available : null,
        ]
      )
      return row
    },
  },
  'sales/update': {
    role: 'editor',
    run: async (c, b) => {
      const p = z.strictObject({ ...ref, price, available: stock.optional() }).parse(b)
      const [row] = await c.q(
        `update sales_catalog set price=$2,available=$3,revision=revision+1
        where id=$1 and revision=$4 and ((kind='product' and $3::int is not null and $2::int>0)
          or (kind='service' and $3::int is null)) returning *`,
        [p.id, p.price, p.available, p.revision]
      )
      if (!row) fail('Price or inventory changed. Check the latest figures before editing.', 409)
      return row
    },
  },
  'sales/availability': {
    role: 'editor',
    run: async (c, b) => {
      const p = z
        .strictObject({
          itemId: z.uuid(),
          resource: z.string().trim().min(1).max(80),
          start: z.iso.datetime(),
          count: z.int().min(1).max(32).default(1),
        })
        .parse(b)
      const [service] = await c.q("select minutes from sales_catalog where id=$1 and kind='service'", [
        p.itemId,
      ])
      if (!service) fail('Select a service from this workspace.', 404)
      const start = Date.parse(p.start)
      const duration = service.minutes * 60000
      if (start <= Date.now() || start + duration * p.count > Date.now() + 2 * 366 * 86400000)
        fail('Choose future times within the next two years.')
      // One short advisory lock per workspace serializes availability changes.
      await c.q('select pg_advisory_xact_lock(hashtextextended($1,123))', [c.wid])
      if (
        (
          await c.q(
            `select 1 from sales_slots where active and lower(resource)=lower($1)
        and starts_at<$3 and ends_at>$2 limit 1`,
            [p.resource, p.start, new Date(start + duration * p.count)]
          )
        ).length
      )
        fail('This calendar already has availability during those hours.', 409)
      return c.q(
        `insert into sales_slots(item_id,resource,starts_at,ends_at)
        select $1,$2,$3::timestamptz+n*make_interval(mins=>$4),$3::timestamptz+(n+1)*make_interval(mins=>$4)
        from generate_series(0,$5::int-1) n returning id,starts_at,ends_at`,
        [p.itemId, p.resource, p.start, service.minutes, p.count]
      )
    },
  },
  'sales/close': {
    role: 'editor',
    run: async (c, b) => {
      const slot = await openSlot(c, z.uuid().parse(b.id))
      await c.q('update sales_slots set active=false where id=$1', [slot.id])
      return { closed: true }
    },
  },
  'sales/book': {
    role: 'agent',
    run: async (c, b) => {
      const p = z.strictObject({ contactId: z.uuid(), slotId: z.uuid(), requestId: z.uuid() }).parse(b)
      const person = await getPerson(c, p.contactId, true)
      const [prior] = await c.q('select * from sales_bookings where request_id=$1', [p.requestId])
      if (prior) {
        if (prior.contact_id !== p.contactId || prior.original_slot_id !== p.slotId)
          fail('Use a new booking request ID.', 409)
        return prior
      }
      if (person.suppressed) fail('This contact is suppressed.', 409)
      const slot = await openSlot(c, p.slotId)
      await checkOverlap(c, p.contactId, slot)
      const [booking] = await c.q(
        `insert into sales_bookings(request_id,contact_id,slot_id,original_slot_id)
        values($1,$2,$3,$3) returning *`,
        [p.requestId, p.contactId, p.slotId]
      )
      await recordOutcome(c, 'calendar', booking.id, p.contactId, describe(slot), slot.currency, 0)
      return booking
    },
  },
  'sales/change': {
    role: 'agent',
    run: async (c, b) => {
      const p = z
        .discriminatedUnion('action', [
          z.strictObject({ ...ref, action: z.literal('reschedule'), slotId: z.uuid() }),
          z.strictObject({ ...ref, action: z.literal('cancel') }),
        ])
        .parse(b)
      const [original] = await c.q('select contact_id from sales_bookings where id=$1', [p.id])
      if (!original) fail('Appointment not found.', 404)
      const person = await getPerson(c, original.contact_id, true)
      const [current] = await c.q(
        `select s.*,i.name from sales_bookings b
        join sales_slots s on s.workspace_id=b.workspace_id and s.id=b.slot_id
        join sales_catalog i on i.workspace_id=b.workspace_id and i.id=s.item_id
        where b.id=$1 and not b.cancelled and b.revision=$2 and s.starts_at>clock_timestamp() for update of b`,
        [p.id, p.revision]
      )
      if (!current) fail('The appointment changed or already started. Refresh the calendar.', 409)
      if (p.action === 'cancel') {
        await c.q('update sales_bookings set cancelled=true, revision=revision+1 where id=$1', [p.id])
        await c.q("delete from conversions where id=$1 and evidence='calendar'", [p.id])
        await c.emit('conversion.cancelled', { id: p.id, contactId: person.id, evidence: 'calendar' })
        await activity(c, person.id, 'Appointment cancelled', describe(current), true)
      } else {
        if (person.suppressed) fail('This contact is suppressed.', 409)
        const next = await openSlot(c, p.slotId)
        if (next.item_id !== current.item_id) fail('Choose another slot for the same service.')
        await checkOverlap(c, person.id, next, p.id)
        await c.q('update sales_bookings set slot_id=$2, revision=revision+1 where id=$1', [p.id, next.id])
        await activity(c, person.id, 'Appointment rescheduled', describe(next), true)
      }
      return { id: p.id, revision: p.revision + 1 }
    },
  },
}
