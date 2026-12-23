'use client'
import { useState, type FormEvent, type ReactNode } from 'react'
import {
  KeyRound,
  Webhook,
  FileSignature,
  CalendarDays,
  ShoppingBag,
  CreditCard,
  ArrowRight,
  UserPlus,
  Plus,
  Copy,
  Trash2,
  CloudUpload,
  RefreshCw,
  Check,
  ShieldCheck,
  Users,
  SlidersHorizontal,
  History,
  MessagesSquare,
  Activity,
  ContactRound,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button, api, Avatar, Badge, Modal, Page, useApp, useData, ErrorBox, Empty, Loading } from './kit'
import { NewHandoff, HandoffLog, type Target } from './handoffs'
import { WidgetSettings } from './inbox'
import './settings.css'
function useSubmit() {
  const [busy, wait] = useState(false),
    [error, err] = useState('')
  async function submit(path: string, b: any, done?: (r: any) => void) {
    wait(true)
    err('')
    try {
      const r = await api(path, b)
      toast.success('Changes saved')
      done?.(r)
    } catch (e: any) {
      err(e.message)
      toast.error(e.message)
    } finally {
      wait(false)
    }
  }
  return { busy, error, submit }
}
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget))
}
function Block({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <article className="card ov-block stack">
      <div>
        <h2>{title}</h2>
        {desc && <div className="ov-subheading">{desc}</div>}
      </div>
      {children}
    </article>
  )
}
function SecurityPanels() {
  const { user, preview, refresh } = useApp()
  const { busy, submit } = useSubmit()
  const sessions = useData<{ sessions: any[] }>('auth/sessions')
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; qr: string } | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [disableOpen, setDisableOpen] = useState(false)
  const mfaEnabled = !!(user as any).mfa_enabled

  return (
    <div className="settings-pair">
      <Block
        title="Two-factor authentication"
        desc="Protect your account with an RFC 6238 authenticator app and single-use recovery codes."
      >
        <div className="row">
          <ShieldCheck size={18} />
          <Badge tone={mfaEnabled ? 'green' : 'gray'}>{mfaEnabled ? 'Enabled' : 'Not enabled'}</Badge>
        </div>
        {preview ? (
          <p className="muted">Two-factor authentication is available on live self-hosted installations.</p>
        ) : mfaEnabled ? (
          <div className="row">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setDisableOpen(true)}>
              Disable 2FA
            </Button>
          </div>
        ) : (
          <div>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => submit('auth/mfa/setup', {}, (r) => setSetup(r))}
            >
              <ShieldCheck size={15} />
              Set up authenticator app
            </Button>
          </div>
        )}
        {setup && (
          <Modal open title="Set up two-factor authentication" onClose={() => setSetup(null)}>
            <form
              className="stack"
              onSubmit={(e) => {
                const b = fields(e)
                submit('auth/mfa/enable', { code: b.code }, (r) => {
                  setSetup(null)
                  setRecoveryCodes(r.recoveryCodes || [])
                  refresh()
                })
              }}
            >
              <p className="muted">
                Scan this QR code in your authenticator app or enter the setup key manually, then confirm
                with a 6-digit code.
              </p>
              <div style={{ textAlign: 'center' }}>
                <img src={setup.qr} alt="Authenticator QR code" width={200} height={200} />
              </div>
              <label className="field">
                Manual setup key
                <input readOnly value={setup.secret} onFocus={(e) => e.currentTarget.select()} />
              </label>
              <label className="field">
                6-digit verification code
                <input name="code" required autoComplete="one-time-code" placeholder="123456" maxLength={16} />
              </label>
              <Button type="submit" disabled={busy}>
                Verify and enable 2FA
              </Button>
            </form>
          </Modal>
        )}
        {!!recoveryCodes.length && (
          <Modal
            open
            title="Save your recovery codes"
            description="Each code works once if you lose access to your authenticator app. They will not be shown again."
            onClose={() => setRecoveryCodes([])}
          >
            <div className="stack">
              <pre style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-soft, #f4f4f6)' }}>
                {recoveryCodes.join('\n')}
              </pre>
              <Button
                variant="outline"
                onClick={() =>
                  navigator.clipboard
                    .writeText(recoveryCodes.join('\n'))
                    .then(() => toast.success('Recovery codes copied'))
                    .catch(() => toast.error('Copy the codes manually'))
                }
              >
                <Copy size={14} />
                Copy recovery codes
              </Button>
            </div>
          </Modal>
        )}
        {disableOpen && (
          <Modal open title="Disable two-factor authentication" onClose={() => setDisableOpen(false)}>
            <form
              className="stack"
              onSubmit={(e) => {
                const b = fields(e)
                submit('auth/mfa/disable', { password: b.password, code: b.code }, () => {
                  setDisableOpen(false)
                  refresh()
                })
              }}
            >
              <label className="field">
                Current password
                <input type="password" name="password" required autoComplete="current-password" />
              </label>
              <label className="field">
                Authenticator or recovery code
                <input name="code" required autoComplete="one-time-code" />
              </label>
              <Button type="submit" variant="destructive" disabled={busy}>
                Disable 2FA
              </Button>
            </form>
          </Modal>
        )}
      </Block>
      <Block
        title="Active sessions"
        desc="Review signed-in browsers and revoke any device you do not recognize."
      >
        <ErrorBox error={sessions.error} />
        {!sessions.data ? (
          <Loading />
        ) : !sessions.data.sessions.length ? (
          <p className="muted">No active browser sessions.</p>
        ) : (
          <>
            {sessions.data.sessions.map((s: any) => (
              <div className="ov-rule" key={s.ref}>
                <div>
                  <strong>
                    {s.workspace_name} {s.current && <Badge tone="green">Current</Badge>}
                  </strong>
                  <p className="muted">
                    {s.user_agent ? s.user_agent.slice(0, 64) : 'Browser session'} · Expires{' '}
                    {new Date(s.expires_at).toLocaleString()}
                  </p>
                </div>
                {!s.current && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => submit('auth/revoke-session', { ref: s.ref }, sessions.reload)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
            {sessions.data.sessions.length > 1 && (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => submit('auth/revoke-others', {}, sessions.reload)}
                >
                  Sign out all other sessions
                </Button>
              </div>
            )}
          </>
        )}
      </Block>
    </div>
  )
}
function General() {
  const { workspace, user, preview, refresh } = useApp(),
    { busy, submit } = useSubmit()
  return (
    <div className="stack">
      <div className="settings-pair">
        {['owner', 'admin'].includes(user.role) && (
          <Block
            title="Workspace preferences"
            desc="Manage how your workspace appears to everyone on the team."
          >
            <form
              className="stack"
              onSubmit={(e) => {
                const b = fields(e)
                submit('account/settings', { ...b, retention: Number(b.retention) }, refresh)
              }}
            >
              <label className="field">
                Workspace name
                <input required name="name" defaultValue={workspace.name} maxLength={80} />
              </label>
              <label className="field">
                Message retention in days
                <input
                  type="number"
                  name="retention"
                  required
                  min={0}
                  max={3650}
                  defaultValue={workspace.settings.retention || 0}
                />
              </label>
              <small className="muted">
                Zero retains history indefinitely. A positive value permanently deletes older messages and their
                attachments during maintenance. Contact retention is managed in Contacts.
              </small>
              <div>
                <Button disabled={busy} type="submit">
                  Save preferences
                </Button>
              </div>
            </form>
          </Block>
        )}
        <Block title="Your account">
          <div className="row">
            <Avatar name={user.name} size={42} />
            <div>
              <strong>{user.name}</strong>
              <p className="muted">{user.email}</p>
            </div>
          </div>
          <Badge tone="purple">{user.role}</Badge>
          {preview ? (
            <p className="muted">
              In this sample workspace, credentials and external sends are disabled. Set up a live installation
              to manage users and passwords.
            </p>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => submit('auth/password', fields(e), () => location.reload())}
            >
              <label className="field">
                Current password
                <input name="existing" type="password" autoComplete="current-password" required />
              </label>
              <label className="field">
                New password
                <input name="next" type="password" minLength={12} autoComplete="new-password" required />
              </label>
              <div>
                <Button disabled={busy} type="submit" variant="outline">
                  Change password and sign out
                </Button>
              </div>
            </form>
          )}
        </Block>
      </div>
      <SecurityPanels />
    </div>
  )
}
function Team() {
  const { user, workspace } = useApp(),
    { data, error, reload } = useData('team/list'),
    { busy, submit } = useSubmit()
  const [edit, set] = useState<any>(null)
  const [invite, setInvite] = useState('')
  const roles = user.role === 'owner' ? ['admin', 'editor', 'agent', 'viewer'] : ['editor', 'agent', 'viewer']
  return (
    <Block
      title="Team members"
      desc="Agents handle conversations. Editors can also publish automations and campaigns. Administrators manage connections and team access."
    >
      <ErrorBox error={error} />
      {data?.map((m: any) => (
        <div className="ov-rule" key={m.id}>
          <Avatar name={m.name} />
          <div>
            <strong>{m.name}</strong>
            <p className="muted">
              {m.team || 'No team'} · {m.available ? 'Available' : 'Away'}
            </p>
          </div>
          <Badge>{m.role}</Badge>
          {!workspace.demo && roles.includes(m.role) && user.id !== m.id && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => submit('team/reset-password', { id: m.id }, (r) => setInvite(r.url))}
            >
              Reset password
            </Button>
          )}
          {roles.includes(m.role) && user.id !== m.id && (
            <Button size="sm" variant="outline" onClick={() => set(m)}>
              Edit
            </Button>
          )}
        </div>
      ))}
      {workspace.demo ? (
        <p className="muted">Member changes are restricted in the sample workspace.</p>
      ) : (
        <div className="row">
          {user.role === 'owner' && (
            <Button onClick={() => set({ inviting: true })}>
              <UserPlus size={16} />
              Invite by link
            </Button>
          )}
          <Button variant="outline" onClick={() => set({})}>
            <UserPlus size={16} />
            Add member
          </Button>
        </div>
      )}
      {invite && (
        <Modal open title="Share this private invitation" onClose={() => setInvite('')}>
          <div className="stack">
            <p>
              Share this link privately with the invited person. It works once for the email address you
              entered and expires in 24 hours. Creating a new link for the same email cancels this one.
            </p>
            <label className="field">
              Invitation link
              <input readOnly value={invite} onFocus={(e) => e.target.select()} />
            </label>
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(invite)
                  toast.success('Invitation copied')
                } catch {
                  toast.error('Select the link and copy it manually.')
                }
              }}
            >
              <Copy size={15} />
              Copy link
            </Button>
          </div>
        </Modal>
      )}
      {edit && (
        <Modal
          title={edit.inviting ? 'Invite a new member' : edit.id ? edit.name : 'Add member'}
          open
          onClose={() => set(null)}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              const b = fields(e)
              if (!b.password) delete b.password
              submit(
                edit.inviting ? 'team/invite' : edit.id ? 'team/change' : 'team/add',
                { id: edit.id, ...b },
                (result) => {
                  if (edit.inviting) setInvite(result.url)
                  set(null)
                  reload()
                }
              )
            }}
          >
            {!edit.id && (
              <>
                <label className="field">
                  Full name
                  <input name="name" required />
                </label>
                <label className="field">
                  Email
                  <input type="email" name="email" required />
                </label>
                {edit.inviting ? (
                  <small className="muted">Your teammate will choose their password.</small>
                ) : (
                  <>
                    <label className="field">
                      Initial password
                      <input name="password" type="password" minLength={12} autoComplete="new-password" />
                    </label>
                    <small className="muted">
                      New accounts need at least 12 characters. Leave blank for an existing account. Share
                      access through a secure channel.
                    </small>
                  </>
                )}
              </>
            )}
            <label className="field">
              Role
              <select name="role" defaultValue={edit.role || 'agent'}>
                {roles.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Team
              <input name="team" defaultValue={edit.team} placeholder="Support" />
            </label>
            <div className="row">
              <Button type="submit" disabled={busy}>
                {edit.inviting ? 'Create invitation' : 'Save member'}
              </Button>
              {edit.id && (
                <Button
                  variant="destructive"
                  onClick={() => {
                    if (confirm('Remove this member and revoke their API keys?'))
                      submit('team/change', { id: edit.id, role: 'remove' }, () => {
                        set(null)
                        reload()
                      })
                  }}
                >
                  Remove
                </Button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </Block>
  )
}
function Operations() {
  const { data, error, reload } = useData('ops/list'),
    { submit, busy } = useSubmit()
  const [row, set] = useState<any>()
  if (!data) return error ? <ErrorBox error={error} /> : <Loading />
  return (
    <div className="stack">
      <Block
        title="Delivery checks"
        desc="Check the provider’s own records before marking an interrupted delivery as sent or failed. Reconciliation never resends a message."
      >
        {data.uncertain.length ? (
          data.uncertain.map((r: any) => (
            <div className="ov-rule" key={r.id}>
              <span>
                {new Date(r.created_at).toLocaleString()} · {r.id}
              </span>
              <Button size="sm" onClick={() => set(r)}>
                Review
              </Button>
            </div>
          ))
        ) : (
          <p className="muted">No uncertain deliveries.</p>
        )}
      </Block>
      <Block
        title="Interrupted workflow requests"
        desc="Use the idempotency key to check the receiving system. Record a confirmed result before replaying. This review sends no request."
      >
        {data.requests.length ? (
          data.requests.map((r: any) => (
            <div className="ov-rule" key={r.id}>
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>{r.name}</strong>
                <p className="muted">
                  {new Date(r.created_at).toLocaleString()} · Run {r.run_id}
                </p>
                <small>Idempotency key · {r.key}</small>
              </div>
              <Button size="sm" onClick={() => set({ ...r, http: true })}>
                Review
              </Button>
            </div>
          ))
        ) : (
          <p className="muted">No unresolved workflow requests.</p>
        )}
      </Block>
      <Block
        title="Background jobs"
        desc="Jobs stop after five failed attempts. Review a failed automation in its execution history before replaying it."
      >
        <div className="row">
          <Button size="sm" variant="outline" onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </Button>
          {data.counts.map((x: any) => (
            <Badge tone={x.status === 'dead' ? 'red' : 'gray'} key={x.status}>
              {x.count} {x.status}
            </Badge>
          ))}
        </div>
        <p className="muted">
          Ready now · {data.pressure.ready} · Expired leases · {data.pressure.expired} · Oldest overdue job ·{' '}
          {data.pressure.lag}s
        </p>
        {data.failed.map((r: any) => (
          <div className="ov-rule" key={r.id}>
            <div>
              <strong>{r.kind}</strong>
              <p className="muted">
                {r.id} · {r.last_error}
              </p>
            </div>
            {!['send', 'instagram.public', 'flow.step', 'flow.http'].includes(r.kind) && (
              <Button size="sm" variant="outline" onClick={() => submit('ops/retry', { id: r.id }, reload)}>
                <RefreshCw size={14} />
                Retry
              </Button>
            )}
          </div>
        ))}
      </Block>
      {row && (
        <Modal open title="Record the confirmed outcome" onClose={() => set(null)}>
          <form
            className="stack"
            onSubmit={(e) =>
              submit(row.http ? 'ops/reconcile-http' : 'ops/reconcile', { id: row.id, ...fields(e) }, () => {
                set(null)
                reload()
              })
            }
          >
            {row.http && (
              <small style={{ overflowWrap: 'anywhere' }}>
                {row.name} · {row.key}
              </small>
            )}
            <label className="field">
              Confirmed result
              <select name="status" required defaultValue="">
                <option value="" disabled>
                  Choose a result
                </option>
                {row.http ? (
                  <>
                    <option value="applied">Applied at destination</option>
                    <option value="not_applied">Confirmed no effect</option>
                  </>
                ) : (
                  <>
                    <option value="sent">Sent</option>
                    <option value="failed">Failed</option>
                  </>
                )}
              </select>
            </label>
            <label className="field">
              Provider reference
              <input name="reference" required maxLength={300} />
            </label>
            <Button type="submit" disabled={busy}>
              Confirm
            </Button>
          </form>
        </Modal>
      )}
    </div>
  )
}
function Audit() {
  const { data, error } = useData('account/audit')
  return (
    <Block title="Audit log" desc="Recent authenticated changes and sign-ins.">
      <ErrorBox error={error} />
      {!data?.length ? (
        <p className="muted">No recent entries.</p>
      ) : (
        data.map((x: any) => (
          <div className="ov-rule" key={x.id}>
            <div>
              <strong>{x.topic.slice(6).replaceAll('/', ' · ')}</strong>
              <p className="muted">{x.name || 'System'}</p>
            </div>
            <time>{new Date(x.created_at).toLocaleString()}</time>
          </div>
        ))
      )}
    </Block>
  )
}
export function SettingsPage() {
  const tabs = [
    ['general', 'General', SlidersHorizontal, General],
    ['team', 'Team', Users, Team],
    ['widget', 'Website chat', MessagesSquare, WidgetSettings],
    ['ops', 'Delivery & jobs', Activity, Operations],
    ['audit', 'Audit log', History, Audit],
  ] as const
  const { selectedId, go, user } = useApp()
  const visible = ['admin', 'owner'].includes(user.role) ? tabs : tabs.slice(0, 1)
  const [active, , , Panel] = visible.find((t) => t[0] === selectedId) || tabs[0]
  return (
    <Page title="Settings" description="Manage workspace preferences, access and delivery.">
      <div className="ov-tabs">
        {visible.map(([key, title, Icon]) => (
          <button key={key} aria-pressed={key === active} onClick={() => go('settings', key)}>
            <Icon size={16} />
            {title}
          </button>
        ))}
      </div>
      <Panel />
    </Page>
  )
}
const catalogue = [
  ['key', 'API key', KeyRound, 'Grant selected API permissions for this workspace.'],
  ['webhook', 'Signed webhook', Webhook, 'Send workspace events to an HTTPS endpoint.'],
  ['ownvero_crm', 'Ownvero CRM Analytics', Activity, 'Send contact, conversion, campaign and automation events.'],
  [
    'ownvero-crm-hook',
    'Ownvero CRM Contacts',
    CloudUpload,
    'Sync contact names and emails to an inbound journey hook.',
  ],
  [
    'ownvero-crm-suppression',
    'Ownvero CRM opt-outs',
    ShieldCheck,
    'Forward confirmed email unsubscribe requests to Ownvero CRM.',
  ],
  ['ownvero_sign', 'Ownvero Sign', FileSignature, 'Browse templates, prepare drafts and check signing status.'],
  [
    'service',
    'Customer Service OS',
    MessagesSquare,
    'Create a case for an existing customer and check open commitments.',
  ],
  ['workforce', 'Ownvero Automate', Users, 'Delegate a CRM record check and review the returned result.'],
  ['ownvero_rank', 'Ownvero Rank', Activity, 'Send signed form enquiries and linked, settled GBP orders.'],
  ['product', 'Product recommendation', ShoppingBag, 'Save a product URL as an inbox reply.'],
  ['booking', 'Booking link', CalendarDays, 'Share your calendar provider’s booking page.'],
  ['payment', 'Payment link', CreditCard, 'Save a hosted checkout link for your team.'],
] as const
export function Integrations() {
  const { workspace, user, go } = useApp(),
    { data, error, reload } = useData('integrations/list'),
    { submit, busy } = useSubmit()
  const [target, choose] = useState<Target | null>(null)
  const [kind, set] = useState(''),
    [token, setToken] = useState(''),
    [templates, show] = useState<any[]>([])
  const item = catalogue.find((x) => x[0] === kind),
    admin = ['owner', 'admin'].includes(user.role),
    links = ['booking', 'payment', 'product']
  function save(e: FormEvent<HTMLFormElement>) {
    const form = new FormData(e.currentTarget)
    const b: Record<string, any> = fields(e)
    if (!b.expiresInDays) delete b.expiresInDays
    submit(
      kind === 'key' ? 'integrations/key' : 'integrations/add',
      { kind, ...b, scopes: form.getAll('scopes') },
      (r) => {
        set('')
        setToken(r.key || '')
        reload()
      }
    )
  }
  return (
    <Page title="Integrations" description="Connect your stack and save reusable links for your team.">
      <ErrorBox error={error} />
      {data && !!(data.items.length + data.keys.length) && (
        <Block title="Configured">
          {[...data.items, ...data.keys.map((x: any) => ({ ...x, kind: 'key' }))].map((x: any) => (
            <div key={x.id} className="ov-rule">
              <div>
                <strong>{x.name}</strong>
                <p className="muted">
                  {catalogue.find((t) => t[0] === x.kind)?.[1]} {x.scopes?.join(', ')}
                  {x.expires_at ? ` · Expires ${new Date(x.expires_at).toLocaleDateString()}` : ''}
                  {x.last_used_at ? ` · Last used ${new Date(x.last_used_at).toLocaleDateString()}` : ''}
                </p>
              </div>
              {x.url && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(x.url)
                      .then(() => toast.success('Link copied'))
                      .catch(() => toast.error('Allow clipboard access to copy this link.'))
                  }
                >
                  <Copy size={14} />
                  Copy
                </Button>
              )}
              {admin && x.kind === 'key' && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('Rotate ' + x.name + '? The previous key will stop working immediately.'))
                      submit('integrations/rotate-key', { id: x.id }, (r) => {
                        setToken(r.key || '')
                        reload()
                      })
                  }}
                >
                  <RefreshCw size={14} />
                  Rotate
                </Button>
              )}
              {admin && ['ownvero_sign', 'workforce', 'service'].includes(x.kind) && (
                <Button variant="outline" size="sm" onClick={() => choose(x)}>
                  New handoff
                </Button>
              )}
              {admin && x.kind === 'ownvero_sign' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      show(await api('integrations/templates', { id: x.id }))
                      set('templates')
                    } catch (e: any) {
                      toast.error(e.message)
                    }
                  }}
                >
                  View templates
                </Button>
              )}
              {admin && (
                <Button
                  aria-label={'Remove ' + x.name}
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    if (confirm('Remove ' + x.name + ' from this workspace?'))
                      submit(
                        x.kind === 'key' ? 'integrations/revoke' : 'integrations/remove',
                        { id: x.id },
                        reload
                      )
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              )}
            </div>
          ))}
        </Block>
      )}
      {target && (
        <NewHandoff
          target={target}
          close={() => choose(null)}
          done={() => {
            choose(null)
            reload()
          }}
        />
      )}
      {admin && !!data?.handoffs?.length && (
        <Block
          title="Recent handoffs"
          desc="The latest 50 requests. Check status to read the current provider record."
        >
          <HandoffLog rows={data.handoffs} reload={reload} />
        </Block>
      )}
      <div className="int-grid">
        {catalogue.map(([key, title, Icon, desc]) => {
          const disabled = !admin || (workspace.demo && !links.includes(key) && key !== 'key')
          return (
            <article key={key} className="card ov-block stack">
              <div className="ov-int-icon">
                <Icon size={21} />
              </div>
              <h2>{title}</h2>
              <p className="muted">{desc}</p>
              <div>
                {disabled ? (
                  <Badge>{!admin ? 'Admin access required' : 'Live workspace only'}</Badge>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => set(key)}>
                    <Plus size={15} />
                    {key === 'key' ? 'Create key' : links.includes(key) ? 'Add link' : 'Configure'}
                  </Button>
                )}
              </div>
            </article>
          )
        })}
        <article className="card ov-block stack">
          <div className="row">
            <ContactRound size={18} />
            <h2>Ownvero Leads and Ownvero CRM CSV</h2>
          </div>
          <p className="muted">
            Import contact data in Contacts. Marketing consent requires a separate record.
          </p>
          <div>
            <Button variant="outline" onClick={() => go('contacts')}>
              Open contacts <ArrowRight size={15} />
            </Button>
          </div>
        </article>
      </div>
      {item && (
        <Modal open title={item[1]} description={item[3]} onClose={() => set('')}>
          <form className="stack" onSubmit={save}>
            <label className="field">
              Name
              <input name="name" required maxLength={80} />
            </label>
            {kind === 'key' ? (
              <>
                <label className="field">
                  Expires in days (1–365, defaults to 90)
                  <input type="number" name="expiresInDays" min={1} max={365} placeholder="90" />
                </label>
                <fieldset className="stack">
                  <legend>Permissions</legend>
                  {data?.scopes.map((s: string) => (
                    <label className="row" key={s}>
                      <input name="scopes" type="checkbox" value={s} />
                      {s.replace('/', ' · ')}
                    </label>
                  ))}
                </fieldset>
              </>
            ) : (
              <>
                <label className="field">
                  {['ownvero_sign', 'ownvero_crm', 'workforce', 'service', 'ownvero-crm-suppression'].includes(kind)
                    ? 'Instance URL'
                    : 'HTTPS URL'}
                  <input name="url" type="url" required placeholder="https://" />
                </label>
                {kind === 'ownvero_crm' && (
                  <label className="field">
                    Website ID
                    <input name="websiteId" required />
                  </label>
                )}
                {!links.includes(kind) && (
                  <label className="field">
                    {kind.includes('hook') || kind === 'ownvero_rank' ? 'Signing secret' : 'API key'}
                    <input type="password" name="secret" autoComplete="off" required minLength={16} />
                  </label>
                )}
                {kind === 'ownvero-crm-suppression' && (
                  <p className="muted">
                    Use the dedicated suppression webhook secret. This forwards the unsubscribed address only,
                    without granting marketing permission.
                  </p>
                )}
                {kind === 'workforce' && (
                  <>
                    <label className="field">
                      CRM agent ID
                      <input name="agentId" required />
                    </label>
                    <label className="field">
                      Webhook signing key
                      <input type="password" name="signingKey" autoComplete="off" required minLength={32} />
                    </label>
                    <p className="muted">
                      Use an owner-bound service key. The CRM check runs on the Workforce test connector.
                    </p>
                  </>
                )}
                {kind === 'ownvero_rank' && (
                  <p className="muted">
                    Paste the project’s full /api/webhooks/ownvero-crm/… URL. Future form URLs, event references
                    and eligible order values are shared automatically.
                  </p>
                )}
                {kind === 'ownvero_sign' && (
                  <p className="muted">
                    Use a read key for templates or read and write access for draft requests.
                  </p>
                )}
                {kind === 'ownvero-crm-hook' && (
                  <p className="muted">
                    New or changed contacts with an email can be sent to this endpoint. Configure email,
                    firstName and lastName in Ownvero CRM. Consent is never transferred.
                  </p>
                )}
              </>
            )}
            <Button disabled={busy} type="submit">
              Save
            </Button>
          </form>
        </Modal>
      )}
      {token && (
        <Modal
          title="Save your key"
          description="This is the only time the full key will appear."
          open
          onClose={() => setToken('')}
        >
          <input
            aria-label="New API key"
            className="w-full"
            readOnly
            value={token}
            onFocus={(e) => e.currentTarget.select()}
          />
        </Modal>
      )}
      {kind === 'templates' && (
        <Modal open title="Signing templates" onClose={() => set('')}>
          {templates.length ? (
            templates.map((t) => (
              <div className="ov-rule" key={t.id || t.name}>
                {t.name}
                <span>{t.roles.join(', ')}</span>
              </div>
            ))
          ) : (
            <Empty title="No templates" />
          )}
        </Modal>
      )}
    </Page>
  )
}
