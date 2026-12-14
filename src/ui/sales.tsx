'use client'

import { useState, type FormEvent } from 'react'
import { CalendarPlus, CreditCard, Plus, Search, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, Empty, ErrorBox, Loading, Modal, Page, useApp, useData } from './kit'
import { Tabs, useAccess, useDebounce, when } from './crm-common'
import './crm.css'
import './sales.css'

type Item = {
  id: string
  kind: 'service' | 'product'
  name: string
  currency: string
  price: number
  available: number | null
  minutes: number | null
  revision: number
}
type Slot = {
  id: string
  item_id: string
  name: string
  starts_at: string
  ends_at: string
  resource: string
  booking_id: string | null
  revision: number
  contact_id: string | null
  customer: string | null
}
type Order = {
  id: string
  name: string
  currency: string
  price: number
  status: string
  live: boolean
  created_at: string
  contact_id: string | null
  customer: string | null
  has_session: boolean
}
type SalesData = {
  items: Item[]
  schedule: Slot[]
  moreSlots: boolean
  orders: Order[]
  moreOrders: boolean
  totals: { currency: string; minor: string; orders: number }[]
  gateway: { live: boolean } | null
}
type Panel =
  | { kind: 'create'; service: boolean }
  | { kind: 'update' | 'order' | 'availability'; item: Item }
  | { kind: 'book' | 'reschedule' | 'cancel' | 'close'; slot: Slot }
  | { kind: 'reconcile' | 'link'; order: Order }
  | { kind: 'connect' | 'disconnect' }
const money = (p: { currency: string; price: number }) =>
  new Intl.NumberFormat(undefined, { currency: p.currency, style: 'currency' }).format(p.price / 100)
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const time = (s: string) =>
  new Date(s).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })

function ContactPicker() {
  const [search, setSearch] = useState('')
  const query = useDebounce(search)
  const result = useData<{ rows: { id: string; name: string; email: string; source: string }[] }>(
    'contacts/list',
    { filters: { q: query, suppressed: false } },
    false
  )
  return (
    <>
      <label className="field">
        Find a contact
        <input
          type="search"
          placeholder="Name, email or channel address"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <ErrorBox error={result.error} />
      <label className="field">
        Contact
        <select key={query} name="contactId" required defaultValue="">
          <option value="">
            {result.loading ? 'Searching…' : result.data?.rows.length ? 'Select a contact' : 'No matches'}
          </option>
          {query === search &&
            result.data?.rows.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.email || c.source + ' · ' + c.id.slice(0, 8)}
              </option>
            ))}
        </select>
      </label>
    </>
  )
}

const captions = {
  create: 'Add catalogue item',
  update: 'Edit price and stock',
  availability: 'Add availability',
  book: 'Book appointment',
  order: 'Create checkout',
  reschedule: 'Reschedule appointment',
  cancel: 'Cancel appointment',
  close: 'Remove availability',
  connect: 'Set up Stripe',
  disconnect: 'Disconnect Stripe',
  link: 'Checkout link',
  reconcile: 'Check Stripe status',
}
function SalesDialog({
  panel,
  data,
  close,
  saved,
}: {
  panel: Panel
  data: SalesData
  close: () => void
  saved: (tab?: string) => void
}) {
  const { workspace, origin } = useApp()
  const kind = panel.kind
  const slot = 'slot' in panel ? panel.slot : undefined
  const item = 'item' in panel ? panel.item : undefined
  const order = 'order' in panel ? panel.order : undefined
  const [service, setService] = useState(kind === 'create' ? panel.service : item?.kind === 'service')
  const [requestId] = useState(() => crypto.randomUUID())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const link = useData<{ url: string }>(kind === 'link' ? 'sales/link' : '', { id: order?.id }, false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const form = new FormData(e.currentTarget)
    const value = (key: string) => String(form.get(key) || '')
    const price = Math.round(Number(value('price')) * 100)
    let target: string | undefined
    try {
      switch (panel.kind) {
        case 'create':
          await api('sales/create', {
            name: value('name'),
            currency: value('currency'),
            price,
            ...(service
              ? { kind: 'service', minutes: Number(value('minutes')) }
              : { kind: 'product', available: Number(value('available')) }),
          })
          target = 'Catalogue'
          break
        case 'update':
          await api('sales/update', {
            id: panel.item.id,
            revision: panel.item.revision,
            price,
            available: service ? undefined : Number(value('available')),
          })
          break
        case 'availability': {
          const local = value('start')
          const start = new Date(local)
          if (start.getHours() !== Number(local.slice(11, 13)))
            throw Error('This time falls in a daylight saving gap. Choose a different time.')
          await api('sales/availability', {
            itemId: value('itemId'),
            start: start.toISOString(),
            resource: value('resource'),
            count: Number(value('count')),
          })
          target = 'Calendar'
          break
        }
        case 'book':
          await api('sales/book', { slotId: panel.slot.id, contactId: value('contactId'), requestId })
          break
        case 'close':
          await api('sales/close', { id: panel.slot.id })
          break
        case 'cancel':
        case 'reschedule':
          await api('sales/change', {
            id: panel.slot.booking_id,
            revision: panel.slot.revision,
            action: panel.kind,
            slotId: panel.kind === 'reschedule' ? value('slotId') : undefined,
          })
          break
        case 'order':
          await api('sales/order', {
            itemId: panel.item.id,
            revision: panel.item.revision,
            contactId: value('contactId'),
            requestId,
          })
          target = 'Orders'
          break
        case 'link':
          if (!link.data?.url) return
          await navigator.clipboard.writeText(link.data.url)
          toast.success('Link copied')
          close()
          return
        case 'reconcile':
          await api('sales/reconcile', { id: panel.order.id, sessionId: value('sessionId') || undefined })
          break
        case 'connect':
          await api('sales/connect', {
            key: value('key'),
            signing: value('signing'),
            success: value('success'),
          })
          break
        case 'disconnect':
          await api('sales/disconnect')
      }
      toast.success(
        kind === 'order'
          ? 'Checkout queued'
          : kind === 'connect'
            ? 'Stripe settings saved'
            : kind === 'book'
              ? 'Appointment booked'
              : 'Saved'
      )
      saved(target)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes.')
    } finally {
      setBusy(false)
    }
  }
  const times = slot
    ? data.schedule.filter(
        (s) => !s.booking_id && s.item_id === slot.item_id && new Date(s.starts_at) > new Date()
      )
    : []
  const destructive = ['cancel', 'close', 'disconnect'].includes(kind)
  return (
    <Modal
      title={captions[kind]}
      open
      onClose={() => {
        if (!busy) close()
      }}
    >
      <form className="stack" onSubmit={submit}>
        {slot && (
          <div className="crm-note">
            <strong>{slot.name}</strong> · {slot.resource}
            <br />
            {when(slot.starts_at)} – {time(slot.ends_at)}
            {slot.customer && ' · ' + slot.customer}
          </div>
        )}
        {item && kind !== 'availability' && (
          <div className="crm-note">
            <strong>{item.name}</strong> · {money(item)} {item.currency}
          </div>
        )}
        {kind === 'create' && (
          <>
            <label className="field">
              Type
              <select
                value={service ? 'service' : 'product'}
                onChange={(e) => setService(e.target.value === 'service')}
              >
                <option value="service">Service</option>
                <option value="product">Product</option>
              </select>
            </label>
            <label className="field">
              Name
              <input name="name" required maxLength={100} />
            </label>
          </>
        )}
        {(kind === 'create' || kind === 'update') && (
          <>
            <div className="crm-grid">
              <label className="field">
                Price
                <input
                  type="number"
                  required
                  name="price"
                  min={service ? 0 : 0.01}
                  step="0.01"
                  max="999999.99"
                  defaultValue={item ? (item.price / 100).toFixed(2) : ''}
                />
              </label>
              <label className="field">
                Currency
                <select name="currency" defaultValue={item?.currency || 'GBP'} disabled={!!item}>
                  {['GBP', 'USD', 'EUR', 'CAD', 'AUD', 'NZD'].map((cur) => (
                    <option key={cur}>{cur}</option>
                  ))}
                </select>
              </label>
            </div>
            {service ? (
              <label className="field">
                Duration in minutes
                <input
                  key="duration"
                  name="minutes"
                  type="number"
                  min={5}
                  max={720}
                  defaultValue={item?.minutes || 30}
                  disabled={!!item}
                  required
                />
              </label>
            ) : (
              <label className="field">
                Available units, excluding reservations
                <input
                  key="stock"
                  name="available"
                  type="number"
                  min={0}
                  max={10000000}
                  defaultValue={item?.available ?? 1}
                  required
                />
              </label>
            )}
          </>
        )}
        {kind === 'availability' && (
          <>
            <label className="field">
              Service
              <select name="itemId" defaultValue={item?.id}>
                {data.items
                  .filter((i) => i.kind === 'service')
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {i.minutes} min
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              Calendar name
              <input name="resource" required placeholder="Staff member or room" maxLength={80} />
            </label>
            <label className="field">
              Starts in {zone()}
              <input type="datetime-local" name="start" required />
            </label>
            <label className="field">
              Consecutive slots
              <input name="count" type="number" min={1} max={32} defaultValue={1} required />
            </label>
            <p className="muted">
              Reuse the same calendar name to prevent overlapping availability. At the autumn clock change,
              repeated times use their first occurrence.
            </p>
          </>
        )}
        {(kind === 'book' || kind === 'order') && <ContactPicker />}
        {kind === 'book' && (
          <p className="muted">
            Confirm the agreed time. The contact’s profile will show a booking with no payment recorded. No
            reminder is sent here.
          </p>
        )}
        {kind === 'order' && (
          <p className="muted">
            {data.gateway?.live
              ? 'One unit will be reserved at this price.'
              : 'Test mode leaves inventory and revenue unchanged.'}{' '}
            Share the payment link from Orders only with permission.
          </p>
        )}
        {kind === 'close' && <p>Remove this unbooked time from the calendar?</p>}
        {kind === 'cancel' && (
          <p>
            Release the slot and remove the booking from conversion totals? The contact’s activity will retain
            the cancellation.
          </p>
        )}
        {kind === 'reschedule' && (
          <label className="field">
            New appointment
            <select name="slotId" required defaultValue="">
              <option value="">
                {times.length ? 'Select a new time' : 'Add availability for this service first'}
              </option>
              {times.map((s) => (
                <option value={s.id} key={s.id}>
                  {when(s.starts_at)} · {s.resource}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === 'connect' && (
          <>
            <p>
              Use a restricted key with permission to create and retrieve Checkout Sessions. Use test mode
              first. Saving settings does not verify the account.
            </p>
            <label className="field">
              Webhook endpoint
              <input
                readOnly
                value={origin + '/api/v1/stripe/' + workspace.id + '/events'}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <p className="crm-note">
              Subscribe to checkout.session.completed, checkout.session.async_payment_succeeded and
              checkout.session.expired in Stripe.
            </p>
            <label className="field">
              Restricted key
              <input type="password" autoComplete="new-password" name="key" required />
            </label>
            <label className="field">
              Webhook signing secret
              <input type="password" autoComplete="new-password" name="signing" required />
            </label>
            <label className="field">
              After payment, return to
              <input type="url" name="success" placeholder="https://shop.example.org/thanks" required />
            </label>
          </>
        )}
        {kind === 'disconnect' && (
          <p>
            Remove the local credentials? Existing sessions may still accept payment at Stripe. Expire open
            sessions in Stripe and revoke the key there. Pending orders may need review.
          </p>
        )}
        {kind === 'link' && (
          <>
            {link.loading && <Loading />}
            <ErrorBox error={link.error} />
            {link.data && (
              <label className="field">
                Share only with {order?.customer}
                <input readOnly value={link.data.url} onFocus={(e) => e.target.select()} />
              </label>
            )}
          </>
        )}
        {kind === 'reconcile' && (
          <>
            <p>
              Read the current status from Stripe. The order reference, amount, currency, item and payment
              must match.
            </p>
            <label className="field">
              Order reference
              <input readOnly value={order?.id} onFocus={(e) => e.target.select()} />
            </label>
            {!order?.has_session && (
              <label className="field">
                Stripe Checkout Session ID
                <input name="sessionId" required />
              </label>
            )}
          </>
        )}
        <ErrorBox error={error} />
        <div className="crm-footer">
          <Button disabled={busy} variant="outline" onClick={close}>
            Back
          </Button>
          <Button
            disabled={busy || (kind === 'link' && !link.data) || (kind === 'reschedule' && !times.length)}
            variant={destructive ? 'destructive' : 'default'}
            type="submit"
          >
            {busy
              ? 'Working…'
              : kind === 'link'
                ? 'Copy link'
                : kind === 'create' || kind === 'update' || kind === 'connect'
                  ? 'Save'
                  : captions[kind]}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function Sales() {
  const { go, workspace, preview } = useApp()
  const { admin, agent, edit } = useAccess()
  const [tab, setTab] = useState('Calendar')
  const [panel, show] = useState<Panel>()
  const [date, setDate] = useState('')
  const [offset, setOffset] = useState(0)
  const [query, setQuery] = useState('')
  const { data, loading, error, reload } = useData<SalesData>('sales/list', {
    date: date ? new Date(date + 'T00:00:00').toISOString() : undefined,
    offset,
  })
  const first = data?.items.find((i) => i.kind === 'service')
  const matched = data?.items.filter((i) => i.name.toLowerCase().includes(query.trim().toLowerCase()))
  const change = (next: string) => {
    setTab(next)
    setOffset(0)
    setQuery('')
  }
  return (
    <Page
      title="Sales"
      description="Manage appointment times, inventory and verified payments."
      actions={
        <>
          {tab === 'Calendar' && edit && (
            <Button
              onClick={() =>
                show(first ? { kind: 'availability', item: first } : { kind: 'create', service: true })
              }
            >
              <CalendarPlus size={16} />
              {first ? 'Add availability' : 'Add service'}
            </Button>
          )}
          {tab === 'Catalogue' && edit && (
            <Button onClick={() => show({ kind: 'create', service: false })}>
              <Plus size={16} /> Add item
            </Button>
          )}
          {tab === 'Orders' && admin && !preview && !workspace.demo && (
            <Button variant="outline" onClick={() => show({ kind: 'connect' })}>
              <Settings2 size={16} /> Stripe settings
            </Button>
          )}
        </>
      }
    >
      <Tabs items={['Calendar', 'Catalogue', 'Orders']} active={tab} onChange={change} />
      {error && (
        <div className="stack">
          <ErrorBox error={error} />
          <Button onClick={reload} variant="outline">
            Try again
          </Button>
        </div>
      )}
      {loading && <Loading />}
      {data && (
        <>
          {tab === 'Calendar' && (
            <section className="sales-list">
              <div className="crm-heading">
                <h2>
                  Appointments <span className="crm-muted">· {zone()}</span>
                </h2>
                <div className="crm-inline">
                  <label className="row">
                    From <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                  </label>
                  {date && (
                    <Button size="sm" variant="outline" onClick={() => setDate('')}>
                      Upcoming
                    </Button>
                  )}
                </div>
              </div>
              {!data.schedule.length && (
                <Empty
                  title={first ? 'No times on this calendar' : 'Set up your first appointment'}
                  description={
                    first
                      ? 'Add availability or choose a different start date.'
                      : 'Create a service and add times to start booking contacts.'
                  }
                />
              )}
              {data.schedule.map((s) => {
                const future = new Date(s.starts_at) > new Date()
                return (
                  <article key={s.id}>
                    <div>
                      <strong>{when(s.starts_at)}</strong>
                      <small>Until {time(s.ends_at)}</small>
                    </div>
                    <div>
                      <strong>{s.name}</strong>
                      <small>{s.resource}</small>
                    </div>
                    <div>
                      {s.booking_id ? (
                        <button className="crm-link" onClick={() => go('contacts', s.contact_id!)}>
                          {s.customer || 'Contact'}
                        </button>
                      ) : (
                        <Badge tone={future ? 'green' : 'gray'}>{future ? 'Available' : 'Not booked'}</Badge>
                      )}
                    </div>
                    <div className="crm-actions">
                      {agent &&
                        future &&
                        (s.booking_id ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => show({ kind: 'reschedule', slot: s })}
                            >
                              Reschedule
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => show({ kind: 'cancel', slot: s })}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <>
                            {edit && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => show({ kind: 'close', slot: s })}
                              >
                                Remove
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => show({ kind: 'book', slot: s })}
                            >
                              Book
                            </Button>
                          </>
                        ))}
                    </div>
                  </article>
                )
              })}
              {data.moreSlots && <p className="muted">Showing 250 slots. Select a later date to see more.</p>}
            </section>
          )}
          {tab === 'Catalogue' && (
            <section className="sales-list">
              <div className="crm-heading">
                <h2>Products and services</h2>
                <label className="crm-search sales-search">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label="Search catalogue"
                    placeholder="Search catalogue"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </div>
              {!matched?.length && (
                <Empty
                  title={query ? 'No matching items' : 'Your catalogue is empty'}
                  description={
                    query
                      ? 'Try a shorter name.'
                      : 'Add a service with a duration or a product with stock and a fixed price.'
                  }
                />
              )}
              {matched?.map((item) => (
                <article key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    <small>{item.kind === 'service' ? 'Service' : 'Product'}</small>
                  </div>
                  <div>
                    {money(item)} <small>{item.currency}</small>
                  </div>
                  <div>
                    {item.kind === 'service' ? (
                      item.minutes + ' min'
                    ) : (
                      <Badge tone={item.available ? 'green' : 'amber'}>
                        {item.available ? item.available + ' available' : 'Out of stock'}
                      </Badge>
                    )}
                  </div>
                  <div className="crm-actions">
                    {edit && (
                      <Button size="sm" variant="ghost" onClick={() => show({ kind: 'update', item })}>
                        Edit
                      </Button>
                    )}
                    {edit && item.kind === 'service' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => show({ kind: 'availability', item })}
                      >
                        Add availability
                      </Button>
                    )}
                    {agent && item.kind === 'product' && data.gateway && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!item.available}
                        onClick={() => show({ kind: 'order', item })}
                      >
                        Checkout
                      </Button>
                    )}
                  </div>
                </article>
              ))}
              {data.items.some((i) => i.kind === 'product') && !data.gateway && (
                <div className="crm-heading">
                  <p className="muted">
                    {preview || workspace.demo
                      ? 'Stripe Checkout is disabled in this sample workspace.'
                      : 'Configure Stripe in Orders to create payment links.'}
                  </p>
                  <Button size="sm" variant="outline" onClick={() => change('Orders')}>
                    Orders
                  </Button>
                </div>
              )}
            </section>
          )}
          {tab === 'Orders' && (
            <section className="sales-list">
              <div className="crm-heading">
                <div className="crm-inline">
                  <CreditCard size={18} />
                  <h2>Stripe Checkout</h2>
                  <Badge tone={data.gateway ? 'blue' : 'gray'}>
                    {data.gateway
                      ? data.gateway.live
                        ? 'Live mode configured'
                        : 'Test mode configured'
                      : 'Disconnected'}
                  </Badge>
                </div>
                {admin && data.gateway && (
                  <Button variant="ghost" size="sm" onClick={() => show({ kind: 'disconnect' })}>
                    Disconnect
                  </Button>
                )}
              </div>
              {data.totals.length > 0 && (
                <p>
                  Gross payments before refunds and fees ·{' '}
                  {data.totals
                    .map(
                      (t) =>
                        money({ price: Number(t.minor), currency: t.currency }) +
                        ' ' +
                        t.currency +
                        ' (' +
                        t.orders +
                        ')'
                    )
                    .join(' · ')}
                </p>
              )}
              {!data.orders.length && (
                <Empty
                  title="No checkout activity"
                  description={
                    preview || workspace.demo
                      ? 'Stripe is disabled in sample workspaces.'
                      : data.gateway
                        ? 'Choose a product in the catalogue to prepare a checkout.'
                        : 'Set up Stripe to create payment links and check payment status.'
                  }
                />
              )}
              {data.orders.map((o) => (
                <article key={o.id}>
                  <div>
                    <strong>{o.name}</strong>
                    <small>{when(o.created_at)}</small>
                  </div>
                  <div>
                    {o.contact_id ? (
                      <button className="crm-link" onClick={() => go('contacts', o.contact_id!)}>
                        {o.customer || 'Contact'}
                      </button>
                    ) : (
                      'Contact removed'
                    )}
                    <small>
                      {money(o)} {o.currency}
                    </small>
                  </div>
                  <div>
                    <Badge
                      tone={
                        o.status === 'paid'
                          ? 'green'
                          : ['review', 'failed'].includes(o.status)
                            ? 'amber'
                            : 'gray'
                      }
                    >
                      {o.live ? '' : 'Test · '}
                      {o.status}
                    </Badge>
                  </div>
                  <div className="crm-actions">
                    {agent && data.gateway?.live === o.live && (
                      <>
                        {o.status === 'open' && o.contact_id && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => show({ kind: 'link', order: o })}
                          >
                            View link
                          </Button>
                        )}
                        {['open', 'review', 'pending'].includes(o.status) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => show({ kind: 'reconcile', order: o })}
                          >
                            Check status
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </article>
              ))}
              {(offset > 0 || data.moreOrders) && (
                <div className="crm-actions">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!offset}
                    onClick={() => setOffset(offset - 50)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!data.moreOrders}
                    onClick={() => setOffset(offset + 50)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </section>
          )}
          {panel && (
            <SalesDialog
              panel={panel}
              data={data}
              close={() => show(undefined)}
              saved={(next) => {
                show(undefined)
                if (next) {
                  change(next)
                  setDate('')
                }
                reload()
              }}
            />
          )}
        </>
      )}
    </Page>
  )
}
