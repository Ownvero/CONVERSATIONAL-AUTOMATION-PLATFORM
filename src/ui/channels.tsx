'use client'
import { InstagramRule, KeywordPreview } from './instagram'
import { SocialLinks, Videos, PublicFeed } from './social'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  ListChecks,
  Plus,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  api,
  useApp,
  useData,
  Page,
  Button,
  Modal,
  Badge,
  Loading,
  ErrorBox,
  Empty,
  ChannelIcon,
} from './kit'
import {
  channels,
  metaProviders,
  accountLabels,
  tokenLabels,
  providerRegistry,
  REGISTRY_VERSION,
  resolveChannelState,
  type ChannelLifecycleState,
  type Provider,
} from '../shared/channels'
import './channels.css'

type Channel = Provider | 'webchat'
type Account = {
  unified?: boolean
  granted_scopes?: string[]
  id: string
  channel: Channel
  account: string
  name: string
  status: 'connected' | 'disconnected' | 'error' | ChannelLifecycleState
  lifecycle?: ChannelLifecycleState
  checked_at?: string
  last_hook_at?: string
  expires_at?: string
  subscribed_at?: string
  configured_only?: boolean
  registration_uncertain?: boolean
  verified_name?: string
  pending: number
  questions?: string[]
}
type Choice = {
  id: string
  channel: Provider
  error?: string
  accounts?: { name: string; account: string }[]
}
type Setup = {
  unified: boolean
  instagramReady: boolean
  whatsappEmbeddedSignup: boolean
  instagramRequirements: string[]
  sendsEnabled: boolean
  managed: Partial<Record<Provider, boolean>>
  baseHook: string
  redirectUri: string
  pending: Choice[]
}
type Screen = {
  provider: Provider
  section: 'list' | 'account' | 'connect' | 'templates' | 'starters'
  id?: string
}
const widget = {
  name: 'Website chat',
  product: 'Ownvero Chat widget',
  summary: 'Chat with visitors and hand conversations to your team.',
  inbound: 'Visitor messages on allowed websites',
  outbound: 'Website inbox replies',
  limits: 'Configure your allowed sites and widget appearance in Settings.',
}
const catalog = { ...channels, webchat: widget }
const order: Channel[] = [
  'instagram',
  'messenger',
  'tiktok',
  'whatsapp',
  'webchat',
  'telegram',
  'line',
  'viber',
  'youtube',
  'bluesky',
  'email',
  'sms',
]
const tips: Record<Provider, string> = {
  instagram:
    'Subscribe to comments, messages, postbacks and seen events in your Instagram app dashboard. Register the account after the challenge succeeds.',
  messenger:
    'Add the Page callback in your Meta app. Enable feed, messages, postbacks, referrals, delivery and read events. Then register the Page here.',
  whatsapp:
    'In the WhatsApp product settings, configure this callback and subscribe to messages, account updates and template status updates. Then register your business account.',
  youtube: 'Read published video comments. Reply directly on YouTube.',
  bluesky: 'Read public posts. Open the original to respond.',
  line: 'In the LINE Developers Console, open Messaging API, enter the callback, verify it and enable Use webhook. Disable conflicting auto-replies.',
  viber: 'Registering replaces the webhook on this Viber bot. Enable the bot commercially with Viber first.',
  telegram:
    'Registering replaces the current webhook on this bot. Ownvero Chat supplies the secret token directly to Telegram.',
  email:
    'In Resend, route inbound mail to this address. Add this endpoint for email.received, email.delivered, email.bounced, email.failed and email.complained.',
  sms: 'Set the incoming message URL for this Twilio number to this exact address and choose HTTP POST. Outbound messages include the status callback.',
  tiktok:
    'Add this webhook in your TikTok developer app. Use a signed developer event to confirm receipt. Business messaging is disabled unless partner approval and regional eligibility are verified.',
}
function formatDate(value?: string) {
  return value
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'None yet'
}
function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(fn: () => Promise<void>) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not complete the request. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error('Select the address and copy it manually.')
    }
  }
  return (
    <div className="field">
      <span>{label}</span>
      <div className="row ch-copy">
        <input value={value} readOnly aria-label={label} onFocus={(e) => e.currentTarget.select()} />
        <Button size="icon" variant="outline" aria-label={'Copy ' + label} onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </Button>
      </div>
    </div>
  )
}
function Compare({ close }: { close: () => void }) {
  const registry = useData<{
    instagramAccounts: Array<{
      id: string
      name: string
      state: string
      grantedScopes: string[] | null
      subscriptions: string[]
      canReceiveLiveComments: boolean
    }>
    entitlements: { tiktokBusinessMessaging: boolean }
  }>('channels/registry')
  const live = registry.data?.instagramAccounts.some((a) => a.canReceiveLiveComments)
  return (
    <Modal
      wide
      open
      title="Channel capabilities"
      onClose={close}
      description={`Provider capability registry ${REGISTRY_VERSION}. Adapter tests use local fixtures. Account permissions and messaging windows still apply.`}
    >
      {registry.loading && <Loading />}
      {registry.error && (
        <div>
          <ErrorBox error={registry.error} />
          <Button onClick={registry.reload}>Try again</Button>
        </div>
      )}
      {registry.data && (
        <section className="stack" aria-label="Instagram permission history">
          <h3>Instagram access</h3>
          {!registry.data.instagramAccounts.length && <p>No Instagram accounts in this workspace.</p>}
          {registry.data.instagramAccounts.map((a) => (
            <div key={a.id} style={{ overflowWrap: 'anywhere' }}>
              <strong>
                {a.name} · {a.state}
              </strong>
              <p>
                {a.grantedScopes === null
                  ? 'Scope list unavailable'
                  : a.grantedScopes.length
                    ? 'Last reported grants · ' + a.grantedScopes.join(', ')
                    : 'No reported grants'}
              </p>
              {a.subscriptions.length > 0 && <p>Subscribed fields · {a.subscriptions.join(', ')}</p>}
              {a.canReceiveLiveComments && <small>Live comments subscribed · Active broadcasts only</small>}
            </div>
          ))}
        </section>
      )}
      <div className="ch-comparison">
        {order.map((key) => {
          const data = catalog[key]
          const spec = providerRegistry[key]
          return (
            <section className="ch-compare-row" key={key}>
              <div className="row">
                <ChannelIcon channel={key} size={27} />
                <div>
                  <h3>{data.name}</h3>
                  <small className="muted">{spec.apiVersion}</small>
                </div>
              </div>
              <div>
                <strong>Receive</strong>
                <p>{data.inbound}</p>
                <div className="row" style={{ flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                  {spec.supportedTriggers.map((t) => (
                    <Badge
                      key={t.id}
                      tone={!t.enabled ? 'gray' : t.verification === 'LIVE-VERIFIED' ? 'green' : 'blue'}
                    >
                      {t.label} ·{' '}
                      {t.enabled
                        ? t.verification
                        : (key === 'instagram' && t.id === 'live_comment' && live) ||
                            (key === 'tiktok' &&
                              t.id === 'business_dm' &&
                              registry.data?.entitlements.tiktokBusinessMessaging)
                          ? 'Configured'
                          : 'Disabled'}
                    </Badge>
                  ))}
                </div>
              </div>
              <div>
                <strong>Send</strong>
                <p>{data.outbound}</p>
                <small className="muted">Regions: {spec.regions.eligible}</small>
              </div>
              <p className="ch-limits">{data.limits}</p>
            </section>
          )
        })}
      </div>
    </Modal>
  )
}

function stateLabel(account: Account, demo: boolean) {
  const state = account.lifecycle || resolveChannelState(account)
  if (state === 'disconnected') return <Badge>Disconnected</Badge>
  if (state === 'configured') return <Badge tone="blue">Configured</Badge>
  if (state === 'awaiting_approval') return <Badge tone="amber">Awaiting approval</Badge>
  if (state === 'revoked') return <Badge tone="red">Revoked</Badge>
  if (state === 'degraded') return <Badge tone="red">Degraded</Badge>
  if (demo) return <Badge tone="purple">Demo</Badge>
  if (['youtube', 'bluesky'].includes(account.channel)) return <Badge tone="purple">Read-only</Badge>
  if (account.channel === 'tiktok' && !account.expires_at) return <Badge tone="amber">Events only</Badge>
  return <Badge tone="green">Connected</Badge>
}
function OAuthChoice({ pending, finish }: { pending: Choice; finish: (id?: string) => void }) {
  const { busy, error, run } = useAction()
  const choose = (account?: string) =>
    run(async () => {
      const result = await api('channels/select', { requestId: pending.id, account })
      if (result.id) toast.success('Account connected')
      finish(result.id)
    })
  return (
    <section className="card ch-choice stack">
      <div className="row">
        <ChannelIcon channel={pending.channel} />
        <h3>
          {pending.error ? 'Authorization ended' : 'Choose a ' + channels[pending.channel].name + ' account'}
        </h3>
      </div>
      <ErrorBox error={error || pending.error || ''} />
      {pending.accounts && (
        <small className="muted">
          Selecting an existing account replaces its credentials. Finish within 10 minutes of starting
          authorization.
        </small>
      )}
      {pending.accounts?.map((a) => (
        <Button key={a.account} variant="outline" disabled={busy} onClick={() => choose(a.account)}>
          {a.name} · {a.account}
          <ChevronRight size={14} />
        </Button>
      ))}
      <div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => choose()}>
          Dismiss
        </Button>
      </div>
    </section>
  )
}
function randomSecret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (n) => n.toString(16).padStart(2, '0')).join(
    ''
  )
}
function WhatsAppSignup({
  setup,
  challenge,
  finish,
  manual,
}: {
  setup: Setup
  challenge: string
  finish: (id: string) => void
  manual: () => void
}) {
  const [state, setState] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  const { busy, error, run } = useAction()
  useEffect(() => {
    if (!state) return
    let complete = false
    function receive(event: MessageEvent) {
      // The sandbox has an opaque origin. Pin the WindowProxy as well.
      if (
        complete ||
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        event.origin !== 'null' ||
        event.data?.type !== 'ownvero.whatsapp'
      )
        return
      complete = true
      const { code, phone, waba } = event.data
      setState('')
      run(async () => {
        if (!code || !phone || !waba)
          throw new Error(
            'Signup ended without a Cloud API phone number. Start again or use an access token.'
          )
        const result = await api('channels/whatsapp-finish', {
          state,
          code,
          phone,
          waba,
          verifyToken: challenge,
        })
        if (result.error) throw new Error(result.error)
        toast.success('Number confirmed. Register the webhook and phone to start messaging.')
        finish(result.id)
      })
    }
    window.addEventListener('message', receive)
    const timeout = setTimeout(() => {
      setState('')
      toast.warning('Signup expired. Start again to connect WhatsApp.')
    }, 600000)
    return () => {
      window.removeEventListener('message', receive)
      clearTimeout(timeout)
    }
  }, [state, challenge, finish, run])
  return (
    <div className="stack ch-form">
      <h3>Connect a WhatsApp Cloud API number</h3>
      <p>
        Choose your business and phone number on Meta. Copy the verification token now. You’ll need it to
        register your webhook after signup.
      </p>
      <CopyValue label="Webhook callback URL" value={setup.baseHook + 'meta'} />
      <CopyValue label="Webhook verify token" value={challenge} />
      <ErrorBox error={error} />
      {state ? (
        <>
          <iframe
            ref={frame}
            title="Sign up for WhatsApp on Meta"
            src="/api/v1/channels/whatsapp-launch"
            sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
            style={{ border: 0, width: '100%', height: 48 }}
          />
          <Button variant="outline" onClick={() => setState('')}>
            Cancel signup
          </Button>
        </>
      ) : (
        <Button
          disabled={busy}
          onClick={() =>
            run(async () => {
              const result = await api('channels/whatsapp-signup', {})
              if (!result.eligible) throw new Error(result.reason)
              setState(result.state)
            })
          }
        >
          Start Meta signup <ArrowUpRight size={16} />
        </Button>
      )}
      <Button disabled={busy} variant="ghost" onClick={manual}>
        Use an existing access token
      </Button>
    </div>
  )
}

function RegisterPhone({ account, update }: { account: Account; update: () => void }) {
  const { busy, error, run } = useAction()
  if (account.registration_uncertain)
    return (
      <ErrorBox error="Registration outcome unknown. Verify this number in WhatsApp Manager before reconnecting." />
    )
  if (!account.subscribed_at)
    return (
      <p className="ch-callout">Register your webhook below to continue phone setup. Sending is disabled.</p>
    )
  return (
    <form
      className="ch-sheet stack"
      onSubmit={(event) => {
        event.preventDefault()
        const pin = new FormData(event.currentTarget).get('pin')
        event.currentTarget.reset()
        run(async () => {
          const result = await api('channels/whatsapp-register', { connectionId: account.id, pin })
          update()
          if (result.error) throw new Error(result.error)
          toast.success('WhatsApp phone number registered')
        })
      }}
    >
      <label className="field">
        Set a six-digit WhatsApp two-step verification PIN
        <input
          name="pin"
          type="password"
          required
          autoComplete="new-password"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
        />
      </label>
      <small className="muted">
        Save this PIN securely. Ownvero Chat sends it to Meta once and does not retain a copy.
      </small>
      <ErrorBox error={error} />
      <Button type="submit" disabled={busy}>
        Register phone number
      </Button>
    </form>
  )
}

function ConnectForm({
  provider,
  account,
  setup,
  finish,
}: {
  provider: Provider
  account?: Account
  setup: Setup
  finish: (id: string) => void
}) {
  const { busy, error, run } = useAction()
  const meta = metaProviders.includes(provider)
  const supportsOAuth = ['instagram', 'messenger', 'tiktok'].includes(provider)
  const [oauth, setOAuth] = useState(supportsOAuth)
  const [managed, setManaged] = useState(!!setup.managed[provider])
  const [challenge] = useState(randomSecret)
  const [botSecret] = useState(randomSecret)
  const [manual, setManual] = useState(false)
  const https = setup.baseHook.startsWith('https://')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const values = Object.fromEntries(new FormData(e.currentTarget))
    run(async () => {
      const result = await api(oauth ? 'channels/oauth' : 'channels/connect', {
        channel: provider,
        ...values,
        ...(provider === 'telegram' ? { webhookSecret: botSecret } : {}),
      })
      if (oauth) window.location.assign(result.url)
      else {
        toast.success(provider === 'tiktok' ? 'Webhook configured' : 'Account connected')
        finish(result.id)
      }
    })
  }
  if (provider === 'whatsapp' && setup.whatsappEmbeddedSignup && !manual && !account)
    return (
      <WhatsAppSignup setup={setup} challenge={challenge} finish={finish} manual={() => setManual(true)} />
    )
  if (provider === 'instagram' && setup.unified)
    return (
      <form className="stack ch-form" onSubmit={submit}>
        <div className="ch-sheet stack">
          <h3>Connect an Instagram professional account</h3>
          <p>
            Sign in on Meta and choose the business and Instagram account you manage. Ownvero Chat uses your
            profile to identify the account, reads comments to match the keyword and uses messaging to send
            the link and receive replies.
          </p>
          <p>
            Grant basic Instagram access, comments and messages only. If you see ads or publishing
            permissions, cancel and ask the owner to update the Meta configuration.
          </p>
        </div>
        {!setup.instagramReady && (
          <div className="ch-callout ig-owner" role="status">
            <strong>Finish setup on your server</strong>
            <p>Ask the installation owner to check these settings and restart Ownvero Chat.</p>
            <ul>
              {setup.instagramRequirements?.map((item) => (
                <li key={item}>
                  <code>{item}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ErrorBox error={error} />
        <Button type="submit" disabled={busy || !setup.instagramReady}>
          Connect with Meta <ArrowUpRight size={16} />
        </Button>
        <p>
          Use your Instagram or Facebook login on Meta’s website. Ownvero Chat never asks for your Instagram
          password.
        </p>
        {!setup.sendsEnabled && (
          <p className="ch-callout">Sending is off. You can still connect and draft an automation.</p>
        )}
        <KeywordPreview />
        <CopyValue label="OAuth redirect URI" value={setup.redirectUri} />
        <CopyValue
          label="Webhook callback URL"
          value={new URL(setup.redirectUri).origin + '/api/v1/instagram/webhook'}
        />
      </form>
    )
  return (
    <form className="stack ch-form" onSubmit={submit} autoComplete="off">
      <div className="ch-callout">
        {channels[provider].limits}{' '}
        <a href={channels[provider].docs} target="_blank" rel="noreferrer">
          Provider guide <ExternalLink size={12} />
        </a>
      </div>
      {!https && (
        <ErrorBox error="Your administrator must set APP_ORIGIN to a public HTTPS address before connecting a provider." />
      )}
      {supportsOAuth && (
        <div className="ch-methods">
          <button type="button" aria-pressed={oauth} onClick={() => setOAuth(true)}>
            <ArrowUpRight size={15} />
            Provider login
          </button>
          <button type="button" aria-pressed={!oauth} onClick={() => setOAuth(false)}>
            <KeyRound size={15} />
            {provider === 'tiktok' ? 'Webhook only' : 'Access token'}
          </button>
        </div>
      )}
      {oauth ? (
        <div className="stack" key="oauth">
          {setup.managed[provider] && (
            <label className="row">
              <input type="checkbox" checked={managed} onChange={(e) => setManaged(e.target.checked)} />
              Use the application configured on this server
            </label>
          )}
          {!managed && (
            <>
              <CopyValue label="OAuth redirect URI" value={setup.redirectUri} />
              <small className="muted">
                Add this exact address to your developer app’s valid redirect URIs.
              </small>
              <label className="field">
                {provider === 'tiktok'
                  ? 'TikTok client key'
                  : provider === 'instagram'
                    ? 'Instagram app ID'
                    : 'Facebook app ID'}
                <input
                  name="appId"
                  inputMode={provider === 'tiktok' ? 'text' : 'numeric'}
                  pattern={provider === 'tiktok' ? undefined : '[0-9]+'}
                  required
                />
              </label>
              <label className="field">
                {provider === 'tiktok'
                  ? 'Client secret'
                  : provider === 'instagram'
                    ? 'Instagram app secret'
                    : 'App secret'}
                <input type="password" autoComplete="new-password" minLength={8} name="appSecret" required />
              </label>
              {provider === 'instagram' && (
                <div className="ch-callout">
                  <strong>Use the Instagram app ID, not the Meta app ID.</strong> In the Meta app
                  dashboard open <b>Instagram → API setup with Instagram business login</b>. Copy the{' '}
                  <b>Instagram app ID</b> and <b>Instagram app secret</b> shown there. Under{' '}
                  <b>Set up Instagram business login → Business login settings</b>, add the redirect URI
                  above. The app ID at the top of the dashboard and in <b>App settings → Basic</b> is the
                  Meta app ID. If you enter it here, Instagram shows “Invalid platform app”.
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="stack" key="manual">
          <label className="field">
            Display name
            <input required name="name" defaultValue={account?.name} maxLength={100} />
          </label>
          <label className="field">
            {accountLabels[provider]}
            <input
              name="account"
              required
              defaultValue={account?.account}
              type={provider === 'email' ? 'email' : 'text'}
              inputMode={meta || provider === 'telegram' ? 'numeric' : undefined}
            />
          </label>
          {provider === 'sms' && (
            <label className="field">
              Account SID
              <input name="sid" required pattern="AC[0-9A-Fa-f]{32}" />
            </label>
          )}
          {provider === 'whatsapp' && (
            <label className="field">
              WhatsApp Business account ID
              <input name="waba" required inputMode="numeric" pattern="[0-9]+" />
            </label>
          )}
          {tokenLabels[provider] && (
            <label className="field">
              {tokenLabels[provider]}
              <input type="password" autoComplete="new-password" name="token" minLength={8} required />
            </label>
          )}
          {(meta || provider === 'tiktok' || provider === 'line') && (
            <label className="field">
              {provider === 'tiktok'
                ? 'Client secret'
                : provider === 'line'
                  ? 'Channel secret'
                  : 'App secret'}
              <input type="password" autoComplete="new-password" name="appSecret" minLength={8} required />
            </label>
          )}
          {provider === 'email' && (
            <>
              <CopyValue label="Webhook callback URL" value={setup.baseHook + 'email'} />
              <label className="field">
                Webhook signing secret
                <input
                  type="password"
                  autoComplete="new-password"
                  name="webhookSecret"
                  required
                  minLength={8}
                />
              </label>
              <small className="muted">
                Add this endpoint in Resend and paste the webhook’s signing secret here.
              </small>
            </>
          )}
          <small className="muted">Saving the same account again replaces its credentials.</small>
        </div>
      )}
      {meta && (
        <>
          <CopyValue label="Webhook callback URL" value={setup.baseHook + 'meta'} />
          <label className="field">
            Webhook verify token
            <input
              name="verifyToken"
              defaultValue={challenge}
              required
              pattern="[a-zA-Z0-9_\-]{16,128}"
              autoComplete="off"
            />
          </label>
          <small className="muted">
            Save this token now. Enter it with the callback URL in the Meta dashboard after connecting. You
            won’t see the token again.
          </small>
        </>
      )}
      <ErrorBox error={error} />
      <div className="ch-bottom">
        <span className="row muted">
          <ShieldCheck size={15} />
          Encrypted credentials
        </span>
        <Button type="submit" disabled={busy || !https}>
          {busy
            ? 'Connecting…'
            : oauth
              ? 'Continue to ' + channels[provider].name
              : provider === 'tiktok'
                ? 'Configure webhook'
                : 'Check and connect'}
        </Button>
      </div>
    </form>
  )
}

function Templates({ account, edit }: { account: Account; edit: boolean }) {
  const connectionId = account.id
  const list = useData<any[]>('channels/templates', { connectionId })
  const { busy, error, run } = useAction()
  const [create, setCreate] = useState(false)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    run(async () => {
      const result = await api('channels/submit', { connectionId, ...fields })
      toast.success('Template submitted · ' + result.status)
      setCreate(false)
      list.reload()
    })
  }
  return (
    <div className="stack ch-form">
      <p className="muted">Only approved text templates can be sent. Sending requires recorded opt-in.</p>
      {edit && (
        <div className="ch-controls">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const result = await api('channels/sync', { connectionId })
                toast.success(
                  result.partial
                    ? 'Synced the first 1,000 templates'
                    : 'Synced ' + result.count + ' templates'
                )
                list.reload()
              })
            }
          >
            <RefreshCw size={15} />
            Sync status
          </Button>
          <Button size="sm" disabled={busy} onClick={() => setCreate(!create)}>
            {create ? (
              'Cancel'
            ) : (
              <>
                <Plus size={15} />
                New template
              </>
            )}
          </Button>
        </div>
      )}
      {create && (
        <form onSubmit={submit} className="ch-sheet stack">
          <label className="field">
            Template name
            <input
              name="name"
              required
              maxLength={512}
              pattern="[a-z0-9_]+"
              placeholder="appointment_reminder"
            />
          </label>
          <div className="ch-columns">
            <label className="field">
              Language code
              <input name="language" defaultValue="en_US" pattern="[a-z]{2,3}(_[A-Z]{2})?" required />
            </label>
            <label className="field">
              Category
              <select name="category">
                <option value="UTILITY">Utility</option>
                <option value="MARKETING">Marketing</option>
              </select>
            </label>
          </div>
          <label className="field">
            Plain text
            <textarea
              required
              rows={4}
              maxLength={1024}
              name="body"
              placeholder="Enter the complete text without variables."
            />
          </label>
          <Button type="submit" disabled={busy}>
            {busy ? 'Submitting…' : 'Submit to WhatsApp for review'}
          </Button>
        </form>
      )}
      <ErrorBox error={error || list.error} />
      {list.loading ? (
        <Loading />
      ) : list.data?.length === 0 ? (
        <Empty title="No templates yet" description="Sync existing templates or submit one for review." />
      ) : (
        list.data?.map((t) => (
          <article className="ch-sheet" key={t.id}>
            <div className="ch-bottom">
              <strong>{t.name}</strong>
              <Badge tone={t.status === 'APPROVED' ? 'green' : t.status === 'REJECTED' ? 'red' : 'amber'}>
                {t.status}
              </Badge>
            </div>
            <small className="muted">
              {t.language} · {t.category}
            </small>
            <p className="ch-template-body">{t.body}</p>
            {!t.usable && <small className="muted">This format cannot be sent from Ownvero Chat.</small>}
          </article>
        ))
      )}
    </div>
  )
}
function Starters({ account, finish }: { account: Account; finish: () => void }) {
  const { busy, error, run } = useAction()
  const [items, setItems] = useState(account.questions || [])
  return (
    <form
      className="stack ch-form"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          await api('channels/starters', { connectionId: account.id, questions: items })
          toast.success('Conversation starters updated')
          finish()
        })
      }}
    >
      <p className="muted">
        Add up to four questions people can tap to start a conversation. Match the wording in a keyword
        automation.
      </p>
      {items.map((item, index) => (
        <div key={index} className="row">
          <input
            aria-label={'Question ' + (index + 1)}
            value={item}
            required
            maxLength={80}
            onChange={(e) => setItems(items.map((v, i) => (i === index ? e.target.value : v)))}
          />
          <Button variant="ghost" size="sm" onClick={() => setItems(items.filter((_, i) => i !== index))}>
            Remove
          </Button>
        </div>
      ))}
      {items.length < 4 && (
        <Button variant="outline" onClick={() => setItems([...items, ''])}>
          <Plus size={15} />
          Add question
        </Button>
      )}
      <ErrorBox error={error} />
      <Button type="submit" disabled={busy || (!items.length && !account.questions?.length)}>
        {busy ? 'Updating…' : items.length ? 'Publish questions' : 'Clear conversation starters'}
      </Button>
    </form>
  )
}

type Open = (section: Screen['section'], id?: string) => void
function AccountPanel({
  provider,
  account,
  setup,
  open,
  update,
  edit,
}: {
  provider: Provider
  account: Account
  setup?: Setup
  open: Open
  update: () => void
  edit: boolean
}) {
  const { workspace, user } = useApp()
  const { busy, error, run } = useAction()
  const [disconnect, setDisconnect] = useState(false)
  const meta = metaProviders.includes(provider)
  const publicFeed = provider === 'youtube' || provider === 'bluesky'
  const live = account.status !== 'disconnected'
  const change = (action: string, message: string) =>
    run(async () => {
      const result = await api('channels/' + action, { connectionId: account.id })
      if (result.error) {
        update()
        throw new Error(result.error)
      }
      if (result.revocationFailed)
        toast.warning('Disconnected locally. Revoke this app in TikTok settings as well.')
      else toast.success(message)
      setDisconnect(false)
      update()
    })
  return (
    <div className="stack ch-form">
      <div className="ch-sheet">
        <div className="ch-bottom">
          <strong>{account.name}</strong>
          {stateLabel(account, workspace.demo)}
        </div>
        <span className="muted">
          {account.verified_name && account.verified_name !== account.account
            ? account.verified_name + ' · '
            : ''}
          {account.account}
        </span>
        {!workspace.demo && live && (
          <dl className="ch-health">
            {(provider !== 'tiktok' || !!account.expires_at) && (
              <>
                <dt>Last credential check</dt>
                <dd>{formatDate(account.checked_at)}</dd>
              </>
            )}
            {!publicFeed && (
              <>
                <dt>Last webhook event</dt>
                <dd>{formatDate(account.last_hook_at)}</dd>
              </>
            )}
            {account.expires_at && (
              <>
                <dt>Token expiry</dt>
                <dd>{formatDate(account.expires_at)}</dd>
              </>
            )}
            {account.pending > 0 && (
              <>
                <dt>Events awaiting processing</dt>
                <dd>{account.pending}</dd>
              </>
            )}
          </dl>
        )}
      </div>
      {account.unified && edit ? (
        <InstagramRule
          key={account.id}
          connectionId={account.id}
          lastHook={account.last_hook_at}
          reconnect={() => open('connect', account.id)}
        />
      ) : workspace.demo && provider === 'instagram' ? (
        <KeywordPreview />
      ) : (
        <p className="muted">{channels[provider].limits}</p>
      )}
      {publicFeed && edit && account.status === 'connected' && (
        <PublicFeed id={account.id} network={channels[provider].name} />
      )}
      {provider === 'tiktok' && account.expires_at && edit && live && <Videos id={account.id} />}
      {provider === 'whatsapp' && account.configured_only && edit && live && (
        <RegisterPhone account={account} update={update} />
      )}
      {provider === 'whatsapp' && live && user.role !== 'viewer' && (
        <Button variant="outline" onClick={() => open('templates', account.id)}>
          Message templates
          <ChevronRight size={16} />
        </Button>
      )}
      {edit && setup && (
        <>
          {live && (
            <>
              <div className="ch-controls">
                {(provider !== 'tiktok' || !!account.expires_at) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => change('check', 'Account access confirmed')}
                  >
                    <ShieldCheck size={15} />
                    Check access
                  </Button>
                )}
                {((provider === 'instagram' &&
                  (!account.unified ||
                    (account.status === 'connected' &&
                      account.granted_scopes?.includes('business_management')))) ||
                  (provider === 'tiktok' && !!account.expires_at)) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => change('refresh', 'Token refreshed')}
                  >
                    <RefreshCw size={15} />
                    Refresh token
                  </Button>
                )}
                {['messenger', 'instagram'].includes(provider) && (
                  <Button size="sm" variant="outline" onClick={() => open('starters', account.id)}>
                    Conversation starters
                  </Button>
                )}
              </div>
              {!publicFeed && (
                <CopyValue
                  label="Webhook callback URL"
                  value={
                    account.unified
                      ? new URL(setup.redirectUri).origin + '/api/v1/instagram/webhook'
                      : setup.baseHook + (meta ? 'meta' : provider === 'email' ? 'email' : account.id)
                  }
                />
              )}
              <p className="ch-callout">
                {account.unified
                  ? 'Login registers comments and messages. To use starters, referral links and seen receipts, select messaging_postbacks, messaging_referral and messaging_seen in Meta, then register again below.'
                  : tips[provider]}{' '}
                <a
                  href={
                    account.unified
                      ? 'https://developers.facebook.com/documentation/instagram-platform/webhooks/setup'
                      : channels[provider].docs
                  }
                  rel="noreferrer"
                  target="_blank"
                >
                  Provider guide <ExternalLink size={12} />
                </a>
              </p>
              {(meta || provider === 'telegram' || provider === 'viber') && (
                <div className="ch-controls">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => change('subscribe', 'Webhook subscription accepted')}
                  >
                    {account.unified
                      ? 'Register extended fields'
                      : account.subscribed_at
                        ? 'Register again'
                        : 'Register webhook'}
                  </Button>
                  {account.subscribed_at && (
                    <small className="muted">Registered {formatDate(account.subscribed_at)}</small>
                  )}
                </div>
              )}
            </>
          )}
          <ErrorBox error={error} />
          {disconnect ? (
            <div className="ch-sheet stack">
              <p>
                Disconnecting erases credentials and discards unprocessed events. Conversation history stays
                here. Remove the webhook and revoke access in your provider dashboard as well.
              </p>
              <div className="ch-controls">
                <Button variant="outline" size="sm" onClick={() => setDisconnect(false)}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => change('disconnect', 'Disconnected from Ownvero Chat')}
                >
                  Confirm disconnect
                </Button>
              </div>
            </div>
          ) : (
            <div className="ch-bottom ch-divider">
              <Button size="sm" variant="outline" onClick={() => open('connect', account.id)}>
                {account.unified ? 'Reconnect with Meta' : live ? 'Replace credentials' : 'Reconnect'}
              </Button>
              {live && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDisconnect(true)}>
                  <Unplug size={15} />
                  Disconnect
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function Channels() {
  const { workspace, user, go, selectedId } = useApp()
  const admin = ['admin', 'owner'].includes(user.role)
  const edit = admin && !workspace.demo
  const accounts = useData<Account[]>('channels/list')
  const setup = useData<Setup>(edit ? 'channels/setup' : '')
  const [screen, setScreen] = useState<Screen>()
  const [social, setSocial] = useState(false)
  const [compare, setCompare] = useState(false)
  const [filter, setFilter] = useState<'All channels' | 'Connected' | 'Available'>('All channels')
  const byChannel = (key: Channel) => (accounts.data || []).filter((a) => a.channel === key)
  const isActive = (account: Account) =>
    account.status === 'connected' && (!account.expires_at || Date.parse(account.expires_at) > Date.now())
  const connected = (key: Channel) => byChannel(key).some(isActive)
  const displayed = order.filter(
    (key) => filter === 'All channels' || connected(key) === (filter === 'Connected')
  )
  const active = order.filter(connected).length
  const heading = {
    list: 'Accounts',
    account: 'Account details',
    connect: 'Connect',
    templates: 'Message templates',
    starters: 'Conversation starters',
  }
  function show(key: Channel) {
    if (key === 'webchat') {
      go('settings', 'widget')
      return
    }
    const rows = byChannel(key)
    setScreen({
      provider: key,
      section: rows.length === 1 ? 'account' : rows.length || !edit ? 'list' : 'connect',
      id: rows.length === 1 ? rows[0].id : undefined,
    })
  }
  // Open a deep link once. Live account refreshes must not reset the active panel.
  const linked = useRef(false)
  useEffect(() => {
    if (selectedId !== 'instagram') {
      if (linked.current) setScreen(undefined)
      linked.current = false
      return
    }
    if (!accounts.data || linked.current) return
    linked.current = true
    show('instagram')
  }, [selectedId, accounts.data, edit])
  const provider = screen?.provider
  const selected = accounts.data?.find((a) => a.id === screen?.id)
  const open: Open = (section, id) => {
    if (provider) setScreen({ provider, section, id })
  }
  const finish = (id: string) => {
    accounts.reload()
    open('account', id)
  }
  const backToAccount = !!screen?.id && screen.section !== 'account'
  return (
    <Page
      title="Channels"
      description="Connect the accounts your customers use and manage how messages reach your inbox."
      actions={
        <>
          <Button variant="outline" onClick={() => setCompare(true)}>
            <ListChecks size={17} />
            Compare capabilities
          </Button>
          <Button onClick={() => setSocial(true)}>
            <Link2 size={16} /> Social lead links
          </Button>
        </>
      }
    >
      {social && <SocialLinks close={() => setSocial(false)} />}
      {compare && <Compare close={() => setCompare(false)} />}
      {setup.data?.pending.map((p) => (
        <OAuthChoice
          key={p.id}
          pending={p}
          finish={(id) => {
            setup.reload()
            accounts.reload()
            if (id) setScreen({ provider: p.channel, section: 'account', id })
          }}
        />
      ))}
      <ErrorBox error={accounts.error || setup.error} />
      {accounts.loading ? (
        <Loading />
      ) : (
        <>
          <div className="ch-filters">
            {(['All channels', 'Connected', 'Available'] as const).map((name) => (
              <button key={name} aria-pressed={name === filter} onClick={() => setFilter(name)}>
                {name}
                <span>
                  {name === 'All channels'
                    ? order.length
                    : name === 'Connected'
                      ? active
                      : order.length - active}
                </span>
              </button>
            ))}
          </div>
          {!displayed.length && (
            <Empty
              title={filter === 'Connected' ? 'No connected accounts' : 'All channels configured'}
              action={
                <Button variant="outline" onClick={() => setFilter('All channels')}>
                  Show all channels
                </Button>
              }
            />
          )}
          <div className="ch-grid">
            {displayed.map((key) => {
              const data = catalog[key],
                rows = byChannel(key),
                live = rows.filter(isActive)
              const status = rows.find((a) => a.status === 'error') || live[0] || rows[0]
              const button =
                key === 'webchat'
                  ? 'Widget settings'
                  : rows.length
                    ? 'Manage'
                    : !edit
                      ? 'View details'
                      : 'Connect'
              return (
                <article className="card ch-card" key={key}>
                  <div className="ch-top">
                    <ChannelIcon channel={key} size={42} />
                    {status ? (
                      stateLabel(status, workspace.demo)
                    ) : ['youtube', 'bluesky'].includes(key) ? (
                      <Badge tone="purple">Read-only</Badge>
                    ) : key === 'tiktok' ? (
                      <Badge tone="purple">Video insights</Badge>
                    ) : (
                      <Badge>Available</Badge>
                    )}
                  </div>
                  <div>
                    <h2>{data.name}</h2>
                    <p>{data.summary}</p>
                  </div>
                  <div className="ch-card-footer">
                    <span title={live.map((a) => a.name).join(', ')}>
                      {live.length > 1
                        ? live.length + ' accounts'
                        : live[0]?.name ||
                          (key === 'instagram' && setup.data?.unified ? 'Meta Unified Login' : data.product)}
                    </span>
                    <Button
                      aria-label={button + ' · ' + data.name}
                      variant={rows.length ? 'ghost' : 'outline'}
                      size="sm"
                      onClick={() => show(key)}
                    >
                      {button === 'Connect' && <Plus size={14} />}
                      {button}
                      {button !== 'Connect' && <ChevronRight size={14} />}
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
          <div className="ch-footnote">
            <ShieldCheck size={16} />
            <span>
              {workspace.demo
                ? 'Demo accounts stay local. Connect your own accounts in a live workspace.'
                : !admin
                  ? 'Ask a workspace administrator to manage connections.'
                  : 'Connection checks confirm account access. Test each channel with an authorized recipient before sending to customers.'}
            </span>
          </div>
        </>
      )}
      {screen && provider && (
        <Modal
          open
          onClose={() => {
            setScreen(undefined)
            if (selectedId === 'instagram') go('channels')
          }}
          title={
            screen.section === 'connect'
              ? 'Connect ' + channels[provider].name
              : channels[provider].name + ' · ' + heading[screen.section]
          }
        >
          <div className="stack ch-detail">
            {screen.section !== 'list' && (
              <div className="ch-bottom">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    open(backToAccount ? 'account' : 'list', backToAccount ? screen.id : undefined)
                  }
                >
                  <ArrowLeft size={14} />
                  {backToAccount ? 'Account details' : 'All accounts'}
                </Button>
                {screen.section === 'account' && edit && (
                  <Button variant="outline" size="sm" onClick={() => open('connect')}>
                    <Plus size={14} />
                    Add account
                  </Button>
                )}
              </div>
            )}
            {screen.section === 'list' && (
              <>
                <p>{channels[provider].limits}</p>
                {workspace.demo && provider === 'instagram' && <KeywordPreview />}
                {byChannel(provider).map((row) => (
                  <button key={row.id} className="ch-list-row" onClick={() => open('account', row.id)}>
                    <ChannelIcon channel={provider} />
                    <span>{row.name}</span>
                    {stateLabel(row, workspace.demo)}
                    <ChevronRight size={15} />
                  </button>
                ))}
                {edit ? (
                  <Button onClick={() => open('connect')}>
                    <Plus size={16} />
                    Add account
                  </Button>
                ) : (
                  <p className="ch-callout">
                    {workspace.demo
                      ? 'Account setup is disabled in the demo.'
                      : 'Only administrators can add accounts.'}
                  </p>
                )}
              </>
            )}
            {screen.section === 'connect' &&
              (setup.data ? (
                <ConnectForm provider={provider} account={selected} setup={setup.data} finish={finish} />
              ) : setup.error ? (
                <ErrorBox error={setup.error} />
              ) : (
                <Loading />
              ))}
            {screen.section === 'account' &&
              (selected ? (
                <AccountPanel
                  provider={provider}
                  account={selected}
                  setup={setup.data}
                  open={open}
                  update={accounts.reload}
                  edit={edit}
                />
              ) : accounts.error ? (
                <ErrorBox error={accounts.error} />
              ) : (
                <Loading />
              ))}
            {screen.section === 'templates' && selected && <Templates account={selected} edit={edit} />}
            {screen.section === 'starters' && selected && (
              <Starters account={selected} finish={() => finish(selected.id)} />
            )}
          </div>
        </Modal>
      )}
    </Page>
  )
}
