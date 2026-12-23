'use client'
import { useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Filter, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  api,
  Avatar,
  Badge,
  Button,
  channelNames,
  ChannelIcon,
  Empty,
  ErrorBox,
  Loading,
  Modal,
  Page,
  useApp,
  useData,
} from './kit'
import { download, Pager, Narrow, useAccess, useDebounce, useTask, when } from './crm-common'
import { PersonFields, ProfileDialog } from './crm-profile'
import { type Filters } from '../shared/crm'
import './crm.css'
export { Campaigns } from './crm-campaigns'

function FilterDialog({
  initial,
  apply,
  close,
}: {
  initial: Filters
  apply: (f: Filters) => void
  close: () => void
}) {
  const [v, set] = useState(initial)
  const [name, label] = useState('')
  const { edit } = useAccess()
  const { busy, run } = useTask()
  function clean() {
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x != null))
  }
  return (
    <Modal
      title="Filter contacts"
      wide
      open
      onClose={close}
      description="Contacts must meet every condition. Saved segments update as your audience changes."
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          apply(clean())
        }}
      >
        <div className="crm-grid">
          <label className="field">
            Channel
            <select value={v.channel || ''} onChange={(e) => set({ ...v, channel: e.target.value })}>
              <option value="">Any channel</option>
              {Object.entries(channelNames).map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Inbound activity within days
            <input
              type="number"
              min={1}
              max={36500}
              value={v.recentDays ?? ''}
              onChange={(e) => set({ ...v, recentDays: e.target.value ? Number(e.target.value) : undefined })}
              placeholder="30"
            />
          </label>
          <label className="field">
            Tag
            <input value={v.tag || ''} onChange={(e) => set({ ...v, tag: e.target.value })} />
          </label>
          <label className="field">
            Source
            <input value={v.source || ''} onChange={(e) => set({ ...v, source: e.target.value })} />
          </label>
          <label className="field">
            Lifecycle stage
            <input value={v.stage || ''} onChange={(e) => set({ ...v, stage: e.target.value })} />
          </label>
          <label className="field">
            Minimum lead score
            <input
              type="number"
              value={v.minScore ?? ''}
              onChange={(e) => set({ ...v, minScore: e.target.value ? Number(e.target.value) : undefined })}
            />
          </label>
          <label className="field">
            Custom field
            <input value={v.field || ''} onChange={(e) => set({ ...v, field: e.target.value })} />
          </label>
          <label className="field">
            Equals
            <input
              value={v.equals || ''}
              disabled={!v.field}
              onChange={(e) => set({ ...v, equals: e.target.value })}
            />
          </label>
          <label className="field">
            Conversion event
            <input value={v.conversion || ''} onChange={(e) => set({ ...v, conversion: e.target.value })} />
          </label>
          <label className="field">
            Suppression
            <select
              value={String(v.suppressed ?? '')}
              onChange={(e) =>
                set({ ...v, suppressed: e.target.value ? e.target.value === 'true' : undefined })
              }
            >
              <option value="">Any status</option>
              <option value="true">Suppressed</option>
              <option value="false">Unsuppressed</option>
            </select>
          </label>
        </div>
        <label className="crm-check">
          <input
            type="checkbox"
            checked={!!v.duplicates}
            onChange={(e) => set({ ...v, duplicates: e.target.checked || undefined })}
          />
          Show only possible duplicates by email or phone
        </label>
        {edit && (
          <div className="crm-box stack">
            <label className="field">
              Save as a segment
              <input
                placeholder="Segment name"
                value={name}
                onChange={(e) => label(e.target.value)}
                maxLength={120}
              />
            </label>
            <div>
              <Button
                variant="outline"
                disabled={!name.trim() || busy}
                onClick={() =>
                  run(async () => {
                    await api('contacts/segment', { name, filters: clean() })
                    toast.success('Segment saved')
                    apply(clean())
                  })
                }
              >
                Save segment and apply
              </Button>
            </div>
          </div>
        )}
        <div className="crm-footer">
          <Button variant="ghost" onClick={() => apply({})}>
            Reset all
          </Button>
          <Button type="submit">Apply filters</Button>
        </div>
      </form>
    </Modal>
  )
}
function CsvImport({ close, saved }: { close: () => void; saved: () => void }) {
  const { busy, run } = useTask()
  const [csv, set] = useState('')
  const [dedupe, setDedupe] = useState('skip')
  const [v, preview] = useState<any>()
  return (
    <Modal
      open
      onClose={close}
      title="Import contacts"
      description="Choose a UTF-8 CSV file up to 5 MB and 5,000 rows."
    >
      <div className="stack">
        <span className="crm-muted">
          Use name, email, phone, source, stage, score, tags and custom columns. Ownvero Leads and Ownvero CRM contact
          headers are recognized.
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            download('contacts-template.csv', 'name,email,phone,source,stage,score,tags,company\r\n')
          }
        >
          Download CSV template
        </Button>
        <label className="field">
          Contact file
          <input
            type="file"
            disabled={busy}
            accept=".csv,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0]
              preview(null)
              set('')
              if (file)
                run(async () => {
                  if (file.size > 5000000) throw Error('Choose a file under 5 MB')
                  const raw = await file.text()
                  set(raw)
                  preview(await api('contacts/import', { csv: raw, dedupe }))
                })
            }}
          />
        </label>
        {csv && (
          <label className="field">
            Existing contacts
            <select
              value={dedupe}
              disabled={busy}
              onChange={(e) => {
                const mode = e.target.value
                setDedupe(mode)
                preview(null)
                run(async () => preview(await api('contacts/import', { csv, dedupe: mode })))
              }}
            >
              <option value="skip">Skip existing contacts</option>
              <option value="update">Update unique matches</option>
            </select>
          </label>
        )}
        {busy && <Loading />}
        {v && (
          <div className="crm-box stack">
            <strong>
              {v.count} new contacts · {v.updated} updates · {v.skipped} skipped
            </strong>
            {!!v.ambiguous && (
              <p>
                {v.ambiguous} ambiguous matches skipped. Review duplicate profiles before importing these
                rows.
              </p>
            )}
            {v.sample.map((p: any, i: number) => (
              <div key={i}>
                {p.name} <span className="muted">{p.email || p.phone}</span>
              </div>
            ))}
          </div>
        )}
        <p className="crm-note">
          Imports never grant messaging permission or create channel identities.
          {dedupe === 'update' &&
            ' Updates replace supplied names and stages, combine tags and overwrite matching custom fields.'}
        </p>
        <div className="crm-footer">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={(!v?.count && !v?.updated) || busy}
            onClick={() =>
              run(async () => {
                const res = await api('contacts/import', {
                  csv,
                  dedupe,
                  previewHash: v.previewHash,
                  confirm: true,
                })
                toast.success(res.count + ' imported · ' + res.updated + ' updated')
                saved()
              })
            }
          >
            Import contacts
          </Button>
        </div>
      </div>
    </Modal>
  )
}
function CsvExport({ filters, close }: { filters: Filters; close: () => void }) {
  const [format, set] = useState('ownvero')
  const { busy, run } = useTask()
  const [offset, advance] = useState(0)
  return (
    <Modal
      open
      onClose={close}
      title="Export contacts"
      description="Export matching profiles in batches of 5,000."
    >
      <div className="stack">
        <label className="field">
          CSV format
          <select
            value={format}
            onChange={(e) => {
              set(e.target.value)
              advance(0)
            }}
          >
            <option value="ownvero">Ownvero profiles and custom fields</option>
            <option value="ownvero_crm">Ownvero CRM contacts</option>
          </select>
        </label>
        <span className="crm-note">
          The export contains contact information. Keep the file private. Consent is omitted from CSV
          transfers.
        </span>
        <div className="crm-footer">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const res = await api('contacts/export', { filters, format, offset })
                download(format + '-contacts-' + (offset / 5000 + 1) + '.csv', res.csv)
                if (res.more) advance(offset + 5000)
                else close()
              })
            }
          >
            {offset ? 'Download next batch' : 'Download CSV'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
function Retention({ close, saved }: { close: () => void; saved: () => void }) {
  const [days, set] = useState(365)
  const [ids, preview] = useState<string[]>()
  const [confirm, type] = useState('')
  const { busy, run } = useTask()
  return (
    <Modal
      open
      onClose={close}
      title="Review inactive contacts"
      description="Review and delete up to 500 profiles at a time."
    >
      <div className="stack">
        <p className="crm-note">
          This checks the age of each profile, closed conversations, permission changes and contact activity.
          Open conversations and active campaigns or automations are excluded.
        </p>
        <label className="field">
          Days of inactivity
          <input
            type="number"
            value={days}
            min={30}
            max={36500}
            onChange={(e) => {
              preview(undefined)
              type('')
              set(Number(e.target.value))
            }}
          />
        </label>
        <div>
          <Button
            variant="outline"
            disabled={busy || days < 30}
            onClick={() =>
              run(async () => {
                preview((await api('contacts/retention', { days })).ids)
                type('')
              })
            }
          >
            Preview deletion
          </Button>
        </div>
        {ids && <strong>{ids.length} matching profiles</strong>}
        {!!ids?.length && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => download('retention.csv', 'contact_id\r\n' + ids.join('\r\n'))}
            >
              Download affected contact IDs
            </Button>
            <label className="field">
              Type DELETE to erase these profiles and their history
              <input value={confirm} onChange={(e) => type(e.target.value)} />
            </label>
            <div className="crm-footer">
              <Button
                variant="destructive"
                disabled={busy || confirm !== 'DELETE'}
                onClick={() =>
                  run(async () => {
                    const result = await api('contacts/retention', { days, ids, confirm })
                    toast.success('Deleted ' + result.deleted + ' contacts')
                    saved()
                  })
                }
              >
                Delete permanently
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

export function Contacts() {
  const { go, selectedId } = useApp()
  const { edit, admin, agent } = useAccess()
  const [dialog, open] = useState('')
  const [active, setActive] = useState('')
  const [offset, page] = useState(0)
  const [search, setSearch] = useState('')
  const q = useDebounce(search)
  const [filters, set] = useState<Filters>({})
  const selected = q ? { ...filters, q } : filters
  const { data, error, loading, reload } = useData('contacts/list', { filters: selected, offset })
  const options = useData('contacts/options')
  const { busy, run } = useTask()
  const close = () => open('')
  const refresh = () => {
    reload()
    options.reload()
    close()
  }
  function apply(f: Filters, key = '') {
    const { q, ...other } = f
    setSearch(q || '')
    set(other)
    page(0)
    setActive(key)
    refresh()
  }
  const filtered = !!Object.keys(filters).length || !!q
  const segment = options.data?.segments.find((s: any) => s.id === active)
  return (
    <Page
      title="Contacts"
      description="Organize your audience and review individual journeys."
      actions={
        <>
          {admin && (
            <Button variant="outline" onClick={() => open('export')}>
              <ArrowDownToLine size={16} />
              Export
            </Button>
          )}
          {edit && (
            <Button variant="outline" onClick={() => open('import')}>
              <ArrowUpFromLine size={16} />
              Import
            </Button>
          )}
          {agent && (
            <Button onClick={() => open('add')}>
              <Plus size={16} />
              New contact
            </Button>
          )}
        </>
      }
    >
      <div className="stack">
        {options.error && <ErrorBox error={options.error} />}
        <div className="card crm-card">
          <div className="crm-tools">
            <div className="crm-search">
              <Search size={16} />
              <input
                aria-label="Search contacts"
                placeholder="Find a name, email or phone"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  page(0)
                }}
              />
            </div>
            <select
              aria-label="Audience segment"
              value={active}
              onChange={(e) => {
                const k = e.target.value
                apply(
                  k === 'suppressed'
                    ? { suppressed: true }
                    : k === 'duplicates'
                      ? { duplicates: true }
                      : options.data?.segments.find((s: any) => s.id === k)?.filters || {},
                  k
                )
              }}
            >
              <option value="">All contacts</option>
              <option value="suppressed">Suppression list</option>
              <option value="duplicates">Possible duplicates</option>
              {options.data?.segments.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {segment && edit && (
              <Button aria-label="Delete segment" size="icon" variant="ghost" onClick={() => open('segment')}>
                <Trash2 size={15} />
              </Button>
            )}
            <Button variant="outline" onClick={() => open('filters')}>
              <Filter size={15} />
              Filters{Object.keys(filters).length > 0 ? ' · ' + Object.keys(filters).length : ''}
            </Button>
            {filtered && (
              <Button variant="ghost" size="sm" onClick={() => apply({})}>
                <X size={14} />
                Clear
              </Button>
            )}
          </div>
          {error ? (
            <ErrorBox error={error} />
          ) : loading || !data ? (
            <Loading />
          ) : !data.count ? (
            <Empty
              title={filtered ? 'No matching contacts' : 'Start your contact list'}
              description={
                filtered
                  ? 'Change your search or remove a filter.'
                  : 'Contacts will appear here as messages and forms arrive.'
              }
              action={
                filtered ? (
                  <Button variant="outline" onClick={() => apply({})}>
                    Reset filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <Narrow>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Contact</th>
                      <th>Channels</th>
                      <th>Stage</th>
                      <th>Score</th>
                      <th>Tags</th>
                      <th>Last inbound</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((p: any) => (
                      <tr key={p.id}>
                        <td>
                          <button className="crm-link" type="button" onClick={() => go('contacts', p.id)}>
                            <Avatar name={p.name} size={36} />
                            <span>
                              <strong>{p.name}</strong>
                              <small>{p.email || p.phone || p.source || 'No address'}</small>
                            </span>
                          </button>
                        </td>
                        <td>
                          <div className="row">
                            {p.channels.length ? (
                              p.channels.map((ch: string) => <ChannelIcon channel={ch} key={ch} size={21} />)
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <Badge
                            tone={
                              p.suppressed
                                ? 'red'
                                : p.stage === 'Customer'
                                  ? 'green'
                                  : p.stage === 'Qualified'
                                    ? 'purple'
                                    : 'blue'
                            }
                          >
                            {p.suppressed ? 'Suppressed' : p.stage}
                          </Badge>
                        </td>
                        <td className="crm-score">{p.score}</td>
                        <td>
                          <div className="crm-inline">
                            {p.tags.length ? (
                              <>
                                {p.tags.slice(0, 2).map((t: string) => (
                                  <Badge key={t}>{t}</Badge>
                                ))}
                                {p.tags.length > 2 && <small>+{p.tags.length - 2}</small>}
                              </>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className="crm-muted">{p.last_inbound ? when(p.last_inbound) : '—'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Narrow>
              <Pager offset={offset} setOffset={page} more={data.count > offset + 30} count={data.count} />
            </>
          )}
        </div>
        {admin && (
          <div>
            <Button variant="ghost" size="sm" onClick={() => open('retention')}>
              <ShieldCheck size={15} />
              Review inactive contacts
            </Button>
          </div>
        )}
      </div>
      {dialog === 'filters' && <FilterDialog initial={selected} close={close} apply={apply} />}
      {dialog === 'add' && (
        <Modal open wide title="New contact" onClose={close}>
          <PersonFields
            close={close}
            saved={(id) => {
              refresh()
              go('contacts', id)
            }}
          />
        </Modal>
      )}
      {dialog === 'import' && <CsvImport close={close} saved={refresh} />}
      {dialog === 'export' && <CsvExport filters={selected} close={close} />}
      {dialog === 'retention' && <Retention close={close} saved={refresh} />}
      {dialog === 'segment' && segment && (
        <Modal
          open
          title="Delete saved segment?"
          description={
            'This removes “' +
            segment.name +
            '” from saved filters. Contacts and existing campaigns stay unchanged.'
          }
          onClose={close}
        >
          <div className="crm-footer">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api('contacts/removeSegment', { id: active })
                  apply({})
                })
              }
            >
              Delete segment
            </Button>
          </div>
        </Modal>
      )}
      {selectedId && (
        <ProfileDialog
          key={selectedId}
          id={selectedId}
          accounts={options.data?.accounts || []}
          close={() => go('contacts')}
          refresh={refresh}
        />
      )}
    </Page>
  )
}
