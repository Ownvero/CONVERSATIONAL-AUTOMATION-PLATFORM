'use client'
import { useState } from 'react'
import { Download, Link2, MessageSquare, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  api,
  Avatar,
  Badge,
  Button,
  ChannelIcon,
  Empty,
  ErrorBox,
  Loading,
  Modal,
  useApp,
  useData,
} from './kit'
import { download, Tabs, useAccess, useDebounce, useTask, when } from './crm-common'

export function PersonFields({
  initial,
  close,
  saved,
}: {
  initial?: any
  close: () => void
  saved: (id: string) => void
}) {
  const { busy, run } = useTask()
  const [person, set] = useState(
    initial || { name: '', email: '', phone: '', score: 0, stage: 'Lead', source: 'Manual' }
  )
  const [tags, setTags] = useState<string>(initial?.tags.join(', ') || '')
  const [fields, setFields] = useState<[string, any][]>(Object.entries(initial?.fields || {}))
  function update(i: number, k: number, v: string) {
    setFields(fields.map((f, j) => (i === j ? (k === 0 ? [v, f[1]] : [f[0], v]) : f)))
  }
  const submit = () =>
    run(async () => {
      const keys = fields.map(([k]) => k.trim())
      if (new Set(keys).size !== keys.length) throw Error('Use a different name for each custom field')
      const { id } = await api(initial ? 'contacts/update' : 'contacts/add', {
        ...person,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        fields: Object.fromEntries(fields),
      })
      toast.success(initial ? 'Profile saved' : 'Contact created')
      saved(id)
    })
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="crm-grid">
        <label className="field crm-wide">
          Full name
          <input
            required
            maxLength={120}
            value={person.name}
            onChange={(e) => set({ ...person, name: e.target.value })}
          />
        </label>
        <label className="field">
          Email
          <input
            type="email"
            value={person.email}
            onChange={(e) => set({ ...person, email: e.target.value })}
          />
        </label>
        <label className="field">
          Phone
          <input
            type="tel"
            value={person.phone}
            onChange={(e) => set({ ...person, phone: e.target.value })}
            placeholder="+442071234567"
          />
        </label>
        <label className="field">
          Lifecycle stage
          <input
            required
            list="crm-stages"
            value={person.stage}
            onChange={(e) => set({ ...person, stage: e.target.value })}
          />
          <datalist id="crm-stages">
            {['Lead', 'Qualified', 'Opportunity', 'Customer', 'Churned'].map((x) => (
              <option value={x} key={x} />
            ))}
          </datalist>
        </label>
        <label className="field">
          Lead score
          <input
            type="number"
            min={-1000000}
            max={1000000}
            value={person.score}
            onChange={(e) => set({ ...person, score: Number(e.target.value) })}
          />
        </label>
        <label className="field">
          Source
          <input value={person.source} onChange={(e) => set({ ...person, source: e.target.value })} />
        </label>
        <label className="field">
          Tags, separated by commas
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Workshop, VIP" />
        </label>
      </div>
      <div className="crm-heading">
        <h3>Custom fields</h3>
        <Button variant="outline" size="sm" onClick={() => setFields([...fields, ['', '']])}>
          <Plus size={14} />
          Add field
        </Button>
      </div>
      {fields.map(([key, value], i) => (
        <div key={i} className="crm-fields">
          <label className="field">
            Field name
            <input value={key} onChange={(e) => update(i, 0, e.target.value)} required />
          </label>
          <label className="field">
            Value
            <input value={String(value)} onChange={(e) => update(i, 1, e.target.value)} />
          </label>
          <Button
            variant="ghost"
            size="icon"
            aria-label={'Remove field ' + (key || i + 1)}
            onClick={() => setFields(fields.filter((_, j) => i !== j))}
          >
            <Trash2 size={15} />
          </Button>
        </div>
      ))}
      <div className="crm-note">
        Profile details are separate from messaging identities. Changing an email or phone here leaves linked
        addresses and permissions unchanged.
      </div>
      <div className="crm-footer">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {initial ? 'Save changes' : 'Create contact'}
        </Button>
      </div>
    </form>
  )
}

function Merge({
  person,
  duplicate,
  close,
  saved,
}: {
  person: any
  duplicate?: any
  close: () => void
  saved: () => void
}) {
  const [search, setSearch] = useState('')
  const [other, setOther] = useState<any>(duplicate)
  const [confirm, setConfirm] = useState('')
  const q = useDebounce(search)
  const { busy, run } = useTask()
  const { data, error } = useData('contacts/list', { filters: { q } })
  return (
    <div className="stack">
      <div className="crm-note">
        Keep {person.name} as the primary contact. This moves identities, conversations and history, combines
        tags and fills missing details. The primary profile wins conflicts. Active workflows on the second
        contact will stop. Queued handoffs on both contacts will be cancelled. Suppression on either profile
        applies to both.
      </div>
      <label className="field">
        Find a second contact
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setOther(null)
            setConfirm('')
          }}
          placeholder="Name, email or phone"
        />
      </label>
      {error && <ErrorBox error={error} />}
      {!other &&
        data?.rows
          .filter((d: any) => d.id !== person.id)
          .slice(0, 6)
          .map((d: any) => (
            <button type="button" className="crm-link" key={d.id} onClick={() => setOther(d)}>
              <Avatar name={d.name} />
              <span>
                <strong>{d.name}</strong>
                <small>{d.email || d.phone || d.id}</small>
              </span>
            </button>
          ))}
      {other && (
        <>
          <div className="crm-box">
            <strong>{other.name}</strong>
            <p>
              {other.email} {other.phone}
            </p>
            <small>{other.id}</small>
          </div>
          <label className="field">
            Type “{other.name}” to confirm you verified both identities
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
        </>
      )}
      <div className="crm-footer">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          disabled={busy || !other || confirm !== other.name}
          onClick={() =>
            run(async () => {
              await api('contacts/merge', {
                id: person.id,
                from: other.id,
                confirm,
                updatedAt: person.updated_at,
                fromUpdatedAt: other.updated_at,
              })
              toast.success('Contacts merged')
              saved()
            })
          }
        >
          Merge permanently
        </Button>
      </div>
    </div>
  )
}
function Permission({
  person,
  mode,
  accounts,
  close,
  saved,
}: {
  person: any
  mode: any
  accounts: any[]
  close: () => void
  saved: () => void
}) {
  const [source, set] = useState('')
  const [connectionId, setAccount] = useState('')
  const { busy, run } = useTask()
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          await api('contacts/' + mode.action, {
            id: person.id,
            identityId: mode.identity?.id,
            status: mode.status,
            connectionId,
            source,
          })
          toast.success('Permission record saved')
          saved()
        })
      }}
    >
      <p className="crm-note">{mode.text}</p>
      {mode.identity && (
        <div className="row">
          <ChannelIcon channel={mode.identity.channel} />
          {mode.identity.address}
        </div>
      )}
      {mode.action === 'link' && (
        <label className="field">
          Select a verified address
          <select required value={connectionId} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Choose a connected account</option>
            {accounts
              .filter((x) => (x.channel === 'email' && person.email) || (x.channel === 'sms' && person.phone))
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.channel === 'email' ? person.email : person.phone}
                </option>
              ))}
          </select>
        </label>
      )}
      <label className="field">
        Evidence or reason
        <textarea
          rows={3}
          value={source}
          minLength={3}
          maxLength={500}
          required
          onChange={(e) => set(e.target.value)}
          placeholder="Where and when was permission verified or withdrawn?"
        />
      </label>
      <div className="crm-footer">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button disabled={busy} type="submit">
          {mode.title}
        </Button>
      </div>
    </form>
  )
}
function Conversion({ id, close, saved }: { id: string; close: () => void; saved: () => void }) {
  const { busy, run } = useTask()
  const [v, set] = useState({ name: '', currency: 'USD', value: 0, attribute: true })
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          await api('contacts/convert', { ...v, id })
          saved()
          toast.success('Conversion recorded')
        })
      }}
    >
      <label className="field">
        Event name
        <input
          required
          value={v.name}
          onChange={(e) => set({ ...v, name: e.target.value })}
          placeholder="Workshop signup"
        />
      </label>
      <div className="crm-grid">
        <label className="field">
          Amount
          <input
            type="number"
            required
            min={0}
            step=".01"
            value={v.value}
            onChange={(e) => set({ ...v, value: Number(e.target.value) })}
          />
        </label>
        <label className="field">
          Currency
          <input
            value={v.currency}
            required
            minLength={3}
            maxLength={3}
            onChange={(e) => set({ ...v, currency: e.target.value.toUpperCase() })}
          />
        </label>
      </div>
      <label className="crm-check">
        <input
          type="checkbox"
          checked={v.attribute}
          onChange={(e) => set({ ...v, attribute: e.target.checked })}
        />
        Credit the most recent campaign sent in the last 30 days
      </label>
      <div className="crm-footer">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Record conversion
        </Button>
      </div>
    </form>
  )
}

function Timeline({ data }: any) {
  const events = [
    ...data.history,
    ...data.messages.map((m: any) => ({
      ...m,
      action:
        m.direction === 'note'
          ? 'Internal note'
          : m.direction === 'in'
            ? 'Incoming message'
            : 'Outgoing message · ' + m.status,
      detail: m.body || 'Attachment',
    })),
    ...data.consents.map((s: any) => ({ ...s, action: 'Permission · ' + s.status, detail: s.source })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at))
  return events.length ? (
    <div className="crm-timeline">
      {events.map((e: any) => (
        <div key={e.id} className="crm-event">
          <div className="crm-heading">
            <strong>{e.action}</strong>
            <time>{when(e.created_at)}</time>
          </div>
          {e.detail && <p>{e.detail}</p>}
        </div>
      ))}
    </div>
  ) : (
    <Empty
      title="No activity yet"
      description="Messages, permission changes and conversions will appear here."
    />
  )
}

export function ProfileDialog({
  id,
  accounts,
  close,
  refresh,
}: {
  id: string
  accounts: any[]
  close: () => void
  refresh: () => void
}) {
  const { data, error, reload } = useData('contacts/detail', { id })
  const { agent, admin } = useAccess()
  const { go } = useApp()
  const { busy, run } = useTask()
  const [tab, setTab] = useState('Profile')
  const [mode, setMode] = useState<any>(null)
  const [confirm, setConfirm] = useState('')
  const back = () => {
    setMode(null)
    setConfirm('')
  }
  const saved = () => {
    reload()
    refresh()
    back()
  }
  const p = data?.person
  const channels = data?.identities || []
  const addresses = accounts.some(
    (x) => (x.channel === 'email' && p?.email) || (x.channel === 'sms' && p?.phone)
  )
  return (
    <Modal open onClose={mode ? back : close} wide title={mode?.title || 'Contact details'}>
      {error ? (
        <ErrorBox error={error} />
      ) : !p ? (
        <Loading />
      ) : mode?.action === 'edit' ? (
        <PersonFields initial={p} close={back} saved={saved} />
      ) : mode?.action === 'convert' ? (
        <Conversion id={p.id} close={back} saved={saved} />
      ) : mode?.action === 'merge' ? (
        <Merge person={p} duplicate={mode.duplicate} close={back} saved={saved} />
      ) : mode?.action === 'delete' ? (
        <div className="stack">
          <div className="crm-note">
            This permanently removes the contact, identities, conversations, consent history, form entries,
            conversions and workflow runs. Opt-out fingerprints remain to prevent accidental recontact.
          </div>
          <label className="field">
            Type “{p.name}” to confirm
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          <div className="crm-footer">
            <Button variant="ghost" onClick={back}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || confirm !== p.name}
              onClick={() =>
                run(async () => {
                  await api('contacts/delete', { id: p.id, confirm })
                  toast.success('Contact deleted')
                  refresh()
                  close()
                })
              }
            >
              Delete permanently
            </Button>
          </div>
        </div>
      ) : mode ? (
        <Permission person={p} mode={mode} accounts={accounts} close={back} saved={saved} />
      ) : (
        <>
          <div className="crm-profile">
            <Avatar name={p.name} size={50} />
            <div>
              <h3>{p.name}</h3>
              <span className="crm-muted">{p.email || p.phone || 'Added ' + when(p.created_at)}</span>
            </div>
            {p.suppressed && <Badge tone="red">Suppressed</Badge>}
            {agent && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setMode({ action: 'edit', title: 'Edit contact' })}
              >
                Edit profile
              </Button>
            )}
          </div>
          <Tabs items={['Profile', 'Activity', 'Permissions', 'Privacy']} active={tab} onChange={setTab} />
          {tab === 'Profile' && (
            <div className="stack">
              <div className="crm-data">
                {Object.entries({
                  'Lifecycle stage': p.stage,
                  'Lead score': p.score,
                  Source: p.source,
                  Phone: p.phone,
                  Added: when(p.created_at),
                }).map(([k, v]) => (
                  <div key={k}>
                    <span>{k}</span>
                    <strong>{v === '' ? '—' : String(v)}</strong>
                  </div>
                ))}
              </div>
              {p.tags.length > 0 && (
                <div className="crm-inline">
                  {p.tags.map((t: string) => (
                    <Badge key={t} tone="purple">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
              {Object.keys(p.fields).length > 0 && (
                <div className="crm-data crm-box">
                  {Object.entries(p.fields).map(([k, v]) => (
                    <div key={k}>
                      <span>{k}</span>
                      <strong>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</strong>
                    </div>
                  ))}
                </div>
              )}
              <div className="crm-heading">
                <h3>Channel identities</h3>
                <Button size="sm" variant="ghost" onClick={() => setTab('Permissions')}>
                  View permissions
                </Button>
              </div>
              {!channels.length && <span className="crm-muted">No identities linked</span>}
              {channels.map((x: any) => {
                const conversation = data.conversations.find((v: any) => v.identity_id === x.id)
                return (
                  <div key={x.id} className="crm-heading">
                    <div className="row">
                      <ChannelIcon channel={x.channel} />
                      <span>
                        {x.address}
                        <small className="crm-sub">{x.account || x.channel}</small>
                      </span>
                    </div>
                    {conversation && (
                      <Button size="sm" variant="outline" onClick={() => go('inbox', conversation.id)}>
                        <MessageSquare size={14} />
                        Conversation
                      </Button>
                    )}
                  </div>
                )
              })}
              <div className="crm-heading">
                <h3>Conversions</h3>
                {agent && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setMode({ action: 'convert', title: 'Record conversion' })}
                  >
                    <Plus size={15} />
                    Record conversion
                  </Button>
                )}
              </div>
              {!data.conversions.length && <span className="crm-muted">No conversions recorded</span>}
              {data.conversions.map((x: any) => (
                <div key={x.id} className="crm-heading">
                  <div>
                    {x.name}
                    <small className="crm-sub">
                      {x.evidence === 'calendar'
                        ? 'Calendar booking'
                        : x.evidence === 'stripe'
                          ? 'Verified Stripe payment'
                          : 'Recorded outcome'}
                      {' · '}
                      {x.campaign || x.source} · {when(x.created_at)}
                    </small>
                  </div>
                  <strong>
                    {x.evidence === 'calendar' ? 'No payment recorded' : x.currency + ' ' + x.value}
                  </strong>
                </div>
              ))}
              {admin && !!data.duplicates.length && (
                <div className="crm-box stack">
                  <h3>Possible duplicates</h3>
                  {data.duplicates.map((x: any) => (
                    <div className="crm-heading" key={x.id}>
                      <span>
                        {x.name} · {x.email || x.phone}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setMode({ action: 'merge', title: 'Review merge', duplicate: x })}
                      >
                        Review
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {tab === 'Activity' && <Timeline data={data} />}
          {tab === 'Permissions' && (
            <div className="stack">
              <div className="crm-heading">
                <h3>Marketing permission</h3>
                {admin && addresses && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setMode({
                        action: 'link',
                        title: 'Link identity',
                        text: 'Verify ownership before linking this email or phone. New identities need a separate consent record.',
                      })
                    }
                  >
                    <Link2 size={14} />
                    Link identity
                  </Button>
                )}
              </div>
              {!channels.length && (
                <p className="crm-note">
                  Link a verified email or phone to a connected account, or wait for an inbound message. An
                  administrator can link verified addresses.
                </p>
              )}
              {channels.map((x: any) => (
                <div key={x.id} className="crm-box crm-heading">
                  <div className="row">
                    <ChannelIcon channel={x.channel} />
                    <div>
                      {x.address}
                      <small className="crm-sub">{x.account || x.channel}</small>
                    </div>
                  </div>
                  <div className="crm-inline">
                    <Badge
                      tone={x.consent === 'granted' ? 'green' : x.consent === 'revoked' ? 'red' : 'gray'}
                    >
                      {x.consent}
                    </Badge>
                    {admin &&
                      !p.suppressed &&
                      ['granted', 'revoked']
                        .filter((s) => s !== x.consent)
                        .map((s) => (
                          <Button
                            variant="outline"
                            size="sm"
                            key={s}
                            onClick={() =>
                              setMode({
                                action: 'consent',
                                identity: x,
                                status: s,
                                title: s === 'granted' ? 'Grant consent' : 'Revoke consent',
                                text:
                                  s === 'granted'
                                    ? 'Record explicit, verifiable permission for marketing on this channel. This clears any earlier opt-out for this address.'
                                    : 'This stops messages to this address across providers.',
                              })
                            }
                          >
                            {s === 'granted' ? 'Grant' : 'Revoke'}
                          </Button>
                        ))}
                  </div>
                </div>
              ))}
              <h3>Consent history</h3>
              {!data.consents.length && <span className="crm-muted">No records yet</span>}
              {data.consents.map((v: any) => (
                <div key={v.id} className="crm-box">
                  <div className="crm-heading">
                    <strong>
                      {v.status} · {channels.find((x: any) => x.id === v.identity_id)?.address || 'Contact'}
                    </strong>
                    <span className="crm-muted">{when(v.created_at)}</span>
                  </div>
                  <p>{v.source}</p>
                </div>
              ))}
            </div>
          )}
          {tab === 'Privacy' && (
            <div className="stack">
              <div className="crm-note">
                Contact ID
                <br />
                {p.id}
              </div>
              <div className="crm-heading">
                <h3>{p.suppressed ? 'Suppressed across all channels' : 'Global suppression'}</h3>
                {p.suppressed
                  ? admin && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setMode({
                            action: 'restore',
                            title: 'Restore contact',
                            text: 'Review and document the new authorization first. Each identity remains revoked until explicitly granted permission.',
                          })
                        }
                      >
                        Restore contact
                      </Button>
                    )
                  : agent && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setMode({
                            action: 'suppress',
                            title: 'Suppress contact',
                            text: 'This revokes consent on all linked identities and stops outgoing messages.',
                          })
                        }
                      >
                        Suppress contact
                      </Button>
                    )}
              </div>
              {admin && (
                <div className="crm-actions">
                  <Button
                    variant="outline"
                    onClick={() =>
                      run(async () =>
                        download(
                          'contact-' + id + '.json',
                          JSON.stringify(await api('contacts/portable', { id }), null, 2),
                          'application/json'
                        )
                      )
                    }
                    disabled={busy}
                  >
                    <Download size={15} />
                    Export JSON
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setMode({ action: 'merge', title: 'Merge contacts' })}
                  >
                    Merge contacts
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => setMode({ action: 'delete', title: 'Delete contact' })}
                  >
                    Delete contact
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
