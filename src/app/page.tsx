'use client'
import { useState, useEffect, useCallback, useRef, Component, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { Toaster, toast } from 'sonner'
import {
  LayoutDashboard,
  Sprout,
  ShoppingBag,
  Workflow,
  Inbox,
  Users,
  Send,
  Bot,
  BookOpen,
  ChartColumn,
  LayoutTemplate,
  MessagesSquare,
  Blocks,
  Settings,
  Search,
  Moon,
  Sun,
  Bell,
  PanelLeft,
  ChevronDown,
  ChevronsUpDown,
  Check,
  Plus,
  FlaskConical,
  LogOut,
  ArrowRight,
  Menu,
  LifeBuoy,
  ChevronRight,
  X,
  Command,
  Building2,
  WifiOff,
  Eye,
  EyeOff,
  LockKeyhole,
  SendHorizontal,
  MessageCircle,
  Link2,
} from 'lucide-react'
import {
  AppContext,
  Button,
  Loading,
  Modal,
  useData,
  useApp,
  api,
  bindSession,
  clearDrafts,
  Avatar,
  ErrorBox,
  Empty,
} from '@/ui/kit'
import { Finder } from '@/ui/finder'
import { Overview } from '@/ui/overview'
const pages = [
  ['overview', 'Home', LayoutDashboard, Overview],
  [
    'inbox',
    'Inbox',
    Inbox,
    dynamic(() => import('@/ui/inbox').then((m) => m.Inbox), { loading: Loading, ssr: false }),
  ],
  [
    'automations',
    'Automations',
    Workflow,
    dynamic(() => import('@/ui/editor').then((m) => m.Automations), { loading: Loading, ssr: false }),
  ],
  [
    'agents',
    'AI Agents',
    Bot,
    dynamic(() => import('@/ui/ai').then((m) => m.Agents), { loading: Loading, ssr: false }),
  ],
  [
    'contacts',
    'Contacts',
    Users,
    dynamic(() => import('@/ui/crm').then((m) => m.Contacts), { loading: Loading, ssr: false }),
  ],
  [
    'campaigns',
    'Campaigns',
    Send,
    dynamic(() => import('@/ui/crm').then((m) => m.Campaigns), { loading: Loading, ssr: false }),
  ],
  [
    'growth',
    'Growth',
    Sprout,
    dynamic(() => import('@/ui/growth').then((m) => m.Growth), { loading: Loading, ssr: false }),
  ],
  [
    'sales',
    'Sales',
    ShoppingBag,
    dynamic(() => import('@/ui/sales').then((m) => m.Sales), { loading: Loading, ssr: false }),
  ],
  [
    'knowledge',
    'Knowledge',
    BookOpen,
    dynamic(() => import('@/ui/ai').then((m) => m.Knowledge), { loading: Loading, ssr: false }),
  ],
  ['analytics', 'Analytics', ChartColumn, () => <Overview analytics />],
  [
    'templates',
    'Templates',
    LayoutTemplate,
    dynamic(() => import('@/ui/editor').then((m) => m.Templates), { loading: Loading, ssr: false }),
  ],
  [
    'channels',
    'Channels',
    MessagesSquare,
    dynamic(() => import('@/ui/channels').then((m) => m.Channels), { loading: Loading, ssr: false }),
  ],
  [
    'integrations',
    'Integrations',
    Blocks,
    dynamic(() => import('@/ui/settings').then((m) => m.Integrations), { loading: Loading, ssr: false }),
  ],
  [
    'settings',
    'Settings',
    Settings,
    dynamic(() => import('@/ui/settings').then((m) => m.SettingsPage), { loading: Loading, ssr: false }),
  ],
] as const
function Brand() {
  return (
    <div className="brand">
      <svg width="34" height="34" viewBox="0 0 36 36" fill="none" aria-hidden>
        <g transform="rotate(35 18 18)">
          <rect x="4" y="2.6" width="20" height="30.8" rx="10" stroke="var(--primary)" strokeWidth="5.1" />
          <rect x="12" y="2.6" width="20" height="30.8" rx="10" stroke="var(--primary)" strokeWidth="5.1" />
          <path d="M14.55 13v9" stroke="#a7a1ff" strokeWidth="1.35" strokeLinecap="round" />
        </g>
      </svg>
      <span>Ownvero</span>
    </div>
  )
}
function Login({
  error,
  preview,
  load,
  invite,
  reset,
}: {
  error: string
  preview: boolean
  load: () => Promise<void>
  invite?: string
  reset?: string
}) {
  const [show, setShow] = useState(false)
  const [mfaNeeded, setMfaNeeded] = useState(false)
  const [resetDone, setResetDone] = useState(false)
  const [err, setErr] = useState(error),
    [busy, setBusy] = useState(false)
  return (
    <main className="auth-screen ov-login">
      <section className="ov-auth-card">
        <aside className="ov-auth-art" aria-hidden="true">
          <div className="ov-auth-tag">
            <span />
            Ownvero Conversations
          </div>
          <div className="ov-auth-graphic">
            <div className="ov-auth-line" />
            <div className="ov-auth-comment">
              <span>
                <MessageCircle size={20} />
              </span>
              <div>
                Post comment<strong>GUIDE</strong>
              </div>
            </div>
            <div className="ov-auth-link">
              <Link2 size={20} />
            </div>
            <div className="ov-auth-reply">
              <span>
                <SendHorizontal size={18} />
              </span>
              <div>
                Private reply<strong>Here’s your guide</strong>
                <i />
              </div>
            </div>
          </div>
          <div className="ov-auth-caption">
            From the first comment
            <br />
            to the next conversation.
          </div>
        </aside>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy) return
            setBusy(true)
            setErr('')
            try {
              const body = Object.fromEntries(new FormData(e.currentTarget))
              if (reset) {
                await api('auth/reset', { email: body.email, next: body.password, token: reset })
                setResetDone(true)
                location.replace('#overview')
                return
              }
              await api(invite ? 'auth/accept' : 'auth/login', preview ? { demo: true } : { ...body, invite })
              preference('logout', '', true)
              if (invite) location.replace('#channels')
              await load()
            } catch (e: any) {
              if (/authenticator|recovery code/i.test(e.message || '')) setMfaNeeded(true)
              setErr(e.message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <Brand />
          <h1>{reset ? 'Reset your password' : invite ? 'Join your workspace' : 'Welcome back'}</h1>
          <p className="muted">
            {resetDone
              ? 'Your password has been updated and all prior sessions were signed out. Sign in with your new password.'
              : reset
                ? 'Enter your account email and choose a new password of at least 12 characters.'
                : invite
                  ? 'Enter the invited email address and choose a password of at least 12 characters.'
                  : preview
                    ? 'Explore a sample workspace with local delivery.'
                    : 'Sign in to your workspace.'}
          </p>
          <ErrorBox error={err || error} />
          {!preview && (
            <>
              <label className="field">
                Email
                <input type="email" name="email" autoComplete="username" required />
              </label>
              <label className="field">
                {reset ? 'New password' : 'Password'}
                <span className="ov-password">
                  <input
                    type={show ? 'text' : 'password'}
                    name="password"
                    minLength={invite || reset ? 12 : undefined}
                    autoComplete={invite || reset ? 'new-password' : 'current-password'}
                    required
                    aria-label={reset ? 'New password' : 'Password'}
                  />
                  <button
                    type="button"
                    aria-label={show ? 'Hide password' : 'Show password'}
                    onClick={() => setShow(!show)}
                  >
                    {show ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
              </label>
              {!invite && !reset && mfaNeeded && (
                <label className="field">
                  Authenticator or recovery code
                  <input
                    name="totp"
                    autoComplete="one-time-code"
                    placeholder="123456 or A1B2C-3D4E5"
                    required
                  />
                </label>
              )}
            </>
          )}
          <Button type="submit" disabled={busy}>
            {busy
              ? reset
                ? 'Updating…'
                : 'Signing in…'
              : reset
                ? 'Update password'
                : invite
                  ? 'Accept invitation'
                  : preview
                    ? 'Open sample workspace'
                    : 'Sign in'}
            <ArrowRight size={16} />
          </Button>
          {!preview && (
            <small className="ov-access">
              <LockKeyhole size={13} />{' '}
              {reset
                ? 'Password recovery links expire after 1 hour and can only be used once.'
                : invite
                  ? 'This invitation can only be used once.'
                  : 'Need access? Ask your workspace owner for an invitation.'}
            </small>
          )}
        </form>
      </section>
    </main>
  )
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <Empty
        title="Unable to display this view"
        action={<Button onClick={() => location.reload()}>Reload</Button>}
      />
    ) : (
      this.props.children
    )
  }
}
function Workspaces({ close }: { close: () => void }) {
  const { workspace, workspaces, user, preview } = useApp(),
    [error, setError] = useState(''),
    [name, setName] = useState('')
  const switching = useRef(false)
  const [pending, setPending] = useState(false)
  async function change(path: string, data: any) {
    if (switching.current) return
    switching.current = true
    setPending(true)
    try {
      await api(path, data)
      history.replaceState(null, '', '/')
      location.reload()
    } catch (e: any) {
      switching.current = false
      setPending(false)
      setError(e.message)
    }
  }
  return (
    <Modal open onClose={close} title="Workspaces">
      <div className="stack">
        <ErrorBox error={error} />
        {workspaces.map((w) => (
          <button
            key={w.id}
            disabled={pending}
            onClick={() => (w.id === workspace.id ? close() : change('auth/switch', { id: w.id }))}
            className="ov-option"
          >
            <Building2 size={18} />
            {w.name}
            {w.id === workspace.id && <Check size={16} />}
            <small>{w.role}</small>
          </button>
        ))}
        {user.role === 'owner' && !preview && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              change('auth/workspace', { name })
            }}
          >
            <label className="field">
              New client workspace
              <input value={name} required maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
            <Button type="submit" disabled={pending}>
              <Plus size={16} />
              Create workspace
            </Button>
          </form>
        )}
        {preview && (
          <p className="muted">
            {process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1'
              ? 'This is a temporary sample workspace. Changes may reset when the server sleeps. Use fictional information only. No messages leave this demo.'
              : 'This sample workspace stores changes locally. Outbound messages stay here. Live installations support separate client workspaces.'}
          </p>
        )}
      </div>
    </Modal>
  )
}

function preference(key: string, value?: string, tabOnly = false) {
  try {
    const storage = tabOnly ? sessionStorage : localStorage
    if (value !== undefined) storage.setItem(key, value)
    return storage.getItem(key)
  } catch {
    return null
  }
}
function recover() {
  window.dispatchEvent(new Event('ownvero-recover'))
}
function Connectivity({ error }: { error: string }) {
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const check = () => setOffline(!navigator.onLine)
    check()
    window.addEventListener('online', check)
    window.addEventListener('offline', check)
    return () => {
      window.removeEventListener('online', check)
      window.removeEventListener('offline', check)
    }
  }, [])
  if (!offline && !error) return null
  return (
    <div role="status" className="ov-connection">
      <WifiOff size={16} />
      <span>
        {offline
          ? 'You’re offline. Updates will resume when you reconnect.'
          : 'Updates interrupted. Recent changes may be missing.'}
      </span>
      {!offline && (
        <Button variant="outline" size="sm" onClick={recover}>
          Refresh
        </Button>
      )}
    </div>
  )
}
function AccessNotice({
  title,
  detail,
  action,
  children,
}: {
  title: string
  detail: string
  action: ReactNode
  children?: ReactNode
}) {
  return (
    <main className="auth-screen">
      <section className="card stack ov-notice">
        <Brand />
        <h1>{title}</h1>
        <p className="muted" role="alert">
          {detail}
        </p>
        {action}
        {children}
      </section>
    </main>
  )
}

function Shell({
  page,
  modal,
  setModal,
  dark,
  setDark,
  logout,
}: {
  page: string
  modal: string
  setModal: (s: string) => void
  dark: boolean
  setDark: (v: boolean) => void
  logout: () => void
}) {
  const { user, workspace, go } = useApp()
  const [collapsed, collapse] = useState(false),
    [mobile, setMobile] = useState(false)
  const { data: feed, error: feedError } = useData('dashboard/feed')
  const [read, markRead] = useState(() => preference('read-' + user.id + workspace.id))
  const current = pages.find((p) => p[0] === page) || pages[0],
    Screen = current[3]
  const unread = feed?.items?.length && read !== feed.items[0].id
  useEffect(() => {
    setMobile(false)
    document.getElementById('main')?.scrollTo(0, 0)
  }, [page])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault()
        setModal('search')
      }
      if (e.key === 'Escape') {
        setMobile(false)
        setModal('')
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [setModal])
  const close = () => setModal('')
  return (
    <div className={'ov-app' + (collapsed ? ' compact' : '') + (mobile ? ' mobile-open' : '')}>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main')?.focus()
        }}
      >
        Skip to content
      </a>
      {mobile && (
        <button className="ov-backdrop" aria-label="Close navigation" onClick={() => setMobile(false)} />
      )}
      <aside className="ov-rail">
        <div className="brandline">
          <button onClick={() => go('overview')} aria-label="Ownvero home">
            <Brand />
          </button>
          <button className="mobile" aria-label="Close sidebar" onClick={() => setMobile(false)}>
            <X size={20} />
          </button>
        </div>
        <button className="workspace-select" onClick={() => setModal('workspace')} title="Switch workspace">
          <span aria-hidden="true" className="ws-logo">
            {workspace.name.charAt(0).toUpperCase()}
          </span>
          <span>
            {workspace.name}
            <span className="sr-only"> · Switch workspace</span>
          </span>
          <ChevronsUpDown size={15} />
        </button>
        <nav aria-label="Workspace">
          {pages.map(([key, title, Icon], idx) => (
            <div key={key}>
              {[0, 4, 10].includes(idx) && (
                <div className="nav-label">
                  {idx === 0 ? 'Workspace' : idx === 4 ? 'Customers' : 'Manage'}
                </div>
              )}
              <a
                href={'#' + key}
                title={title}
                aria-current={key === current[0] ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault()
                  go(key)
                  setMobile(false)
                }}
              >
                <Icon size={18} strokeWidth={1.85} />
                <span>{title}</span>
                {key === 'inbox' && !!feed?.unread && <b>{feed.unread > 99 ? '99+' : feed.unread}</b>}
              </a>
            </div>
          ))}
        </nav>
        <div className="rail-end">
          <button className="user-card" onClick={() => setModal('user')} title="Profile">
            <Avatar name={user.name} size={34} />
            <span>
              <strong>{user.name}</strong>
              <small>{user.role}</small>
            </span>
            <ChevronsUpDown size={15} />
          </button>
        </div>
      </aside>
      <div className="ov-body">
        <header className="ov-top">
          <button
            className="ov-icon desktop"
            aria-label="Toggle sidebar"
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft size={19} />
          </button>
          <button className="ov-icon mobile" aria-label="Open navigation" onClick={() => setMobile(true)}>
            <Menu size={21} />
          </button>
          <div className="ov-divider desktop" />
          <button
            className="global-search"
            aria-label="Search workspace... K"
            onClick={() => setModal('search')}
          >
            <Search size={17} />
            <span>Search workspace...</span>
            <kbd aria-hidden>
              <Command size={11} /> K
            </kbd>
          </button>
          <div style={{ flex: 1 }} />
          {workspace.demo && (
            <button className="demo" onClick={() => setModal('workspace')}>
              <FlaskConical size={14} />
              {process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1' ? 'Temporary demo' : 'Demo data'}
            </button>
          )}
          <div className="top-tools">
            <button
              title="Help"
              aria-label="Help"
              className="ov-icon desktop"
              onClick={() => setModal('help')}
            >
              <LifeBuoy size={19} />
            </button>
            <button
              className="ov-icon"
              title={dark ? 'Light mode' : 'Dark mode'}
              aria-label="Toggle color theme"
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <button
              className="ov-icon"
              title="Notifications"
              aria-label="Notifications"
              onClick={() => {
                setModal('feed')
                if (unread) {
                  preference('read-' + user.id + workspace.id, feed.items[0].id)
                  markRead(feed.items[0].id)
                }
              }}
            >
              <Bell size={19} />
              {!!unread && <i />}
            </button>
          </div>
        </header>
        <Connectivity error={feedError} />
        <main tabIndex={-1} id="main" className="main">
          <Boundary key={page}>
            <Screen />
          </Boundary>
        </main>
      </div>
      {modal === 'search' && <Finder routes={pages} close={close} />}
      {modal === 'workspace' && <Workspaces close={close} />}
      {modal === 'user' && (
        <Modal open title={user.name} onClose={close}>
          <p className="muted">{user.email}</p>
          <div className="stack" style={{ marginTop: 20 }}>
            <Button variant="outline" onClick={() => go('settings')}>
              <Settings size={16} />
              Settings
            </Button>
            <Button variant="outline" onClick={logout}>
              <LogOut size={16} />
              Sign out
            </Button>
          </div>
        </Modal>
      )}
      {modal === 'help' && (
        <Modal open title="Getting started" onClose={close}>
          <div className="stack">
            <p className="muted">
              Choose a channel, publish a workflow, then watch for replies in your inbox. You can test a draft
              without contacting anyone.
            </p>
            {(
              [
                ['channels', 'Connect a channel'],
                ['templates', 'Start from a template'],
                ['automations', 'Build and test automations'],
                ['settings', 'Configure your website chat'],
              ] as const
            ).map(([route, title]) => (
              <button
                className="ov-option"
                key={route}
                onClick={() => go(route, route === 'settings' ? 'widget' : '')}
              >
                {title}
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {modal === 'feed' && (
        <Modal open title="Notifications" onClose={close}>
          {feedError ? (
            <ErrorBox error={feedError} />
          ) : !feed ? (
            <Loading />
          ) : !feed.items?.length ? (
            <Empty title="You’re all caught up" />
          ) : (
            feed.items.map((x: any) => {
              const [entity, action] = x.topic.split('.')
              return (
                <button
                  className="ov-option"
                  key={x.id}
                  onClick={() =>
                    go(
                      (
                        {
                          message: 'inbox',
                          campaign: 'campaigns',
                          flow: 'automations',
                          contact: 'contacts',
                          outbox: 'settings',
                        } as any
                      )[entity] || 'analytics',
                      entity === 'outbox'
                        ? 'ops'
                        : entity === 'conversion'
                          ? ''
                          : x.payload.conversationId || x.payload.contactId || x.payload.id
                    )
                  }
                >
                  <Bell size={16} />
                  <span style={{ textTransform: 'capitalize' }}>
                    {entity} {action}
                  </span>
                  <small>{new Date(x.created_at).toLocaleString()}</small>
                </button>
              )
            })
          )}
        </Modal>
      )}
    </div>
  )
}
export default function Home() {
  const [account, setAccount] = useState<any>(),
    [preview, setPreview] = useState(false),
    [error, setError] = useState(''),
    [modal, setModal] = useState(''),
    [route, setRoute] = useState('overview'),
    [dark, setDark] = useState(false)
  const busy = useRef(false)
  const [changed, setChanged] = useState(false)
  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    setError('')
    try {
      let next
      try {
        next = await api('account/me')
      } catch (e: any) {
        if (e.status !== 401) throw e
        clearDrafts()
        const response = await fetch('/api/v1/auth/config', {
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        })
        if (!response.ok) throw new Error('Check the connection to your server.')
        const cfg = await response.json()
        setPreview(!!cfg.preview)
        if (!cfg.preview || preference('logout', undefined, true)) {
          setAccount(null)
          return
        }
        await api('auth/login', { demo: true })
        next = await api('account/me')
      }
      bindSession(next)
      setAccount(next)
    } catch (e: any) {
      if (!e.sessionChanged) setError(e.message || 'Please retry in a moment.')
    } finally {
      busy.current = false
    }
  }, [])
  useEffect(() => {
    function read() {
      setRoute(location.hash.slice(1) || 'overview')
      setModal('')
    }
    read()
    setDark(preference('theme') === 'dark')
    void load()
    const reset = () => {
      clearDrafts()
      bindSession()
      setAccount(null)
      setModal('')
    }
    const stale = () => {
      clearDrafts()
      setChanged(true)
    }
    window.addEventListener('hashchange', read)
    window.addEventListener('signedout', reset)
    window.addEventListener('ownvero-session-changed', stale)
    return () => {
      window.removeEventListener('hashchange', read)
      window.removeEventListener('signedout', reset)
      window.removeEventListener('ownvero-session-changed', stale)
    }
  }, [load])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    if (!account || changed) return
    const events =
      process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1' || !window.EventSource
        ? null
        : new EventSource('/api/v1/live')
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      if (!timer && !document.hidden && navigator.onLine)
        timer = setTimeout(() => {
          window.dispatchEvent(new Event('ownvero-change'))
          timer = undefined
        }, 500)
    }
    if (events) {
      events.onmessage = update
      let interrupted = false
      events.onerror = () => {
        interrupted = true
      }
      events.onopen = () => {
        if (interrupted) update()
        interrupted = false
      }
    }
    // Recover notifications lost while a browser was suspended or LISTEN was disconnected.
    let tick = 0
    const fallback = setInterval(() => {
      if (events?.readyState !== 1 || ++tick % 4 === 0) update()
    }, 15000)
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('online', recover)
    return () => {
      clearInterval(fallback)
      clearTimeout(timer)
      events?.close()
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('online', recover)
    }
  }, [account?.workspace?.id, changed])
  const go = useCallback((p: string, id?: string) => {
    setModal('')
    const v = p + (id ? '/' + id : '')
    location.hash = v
    setRoute(v)
  }, [])
  const [page, selectedId = ''] = route.split('/')
  const logout = async () => {
    try {
      await api('auth/logout')
      preference('logout', '1', true)
      bindSession()
      setModal('')
      setAccount(null)
    } catch (e: any) {
      toast.error(e.message)
    }
  }
  return (
    <>
      {changed ? (
        <AccessNotice
          title="Your workspace changed"
          detail="Another tab switched workspaces or signed in with a different account. Reload to see the active workspace."
          action={
            <Button
              onClick={() => {
                history.replaceState(null, '', '/')
                location.reload()
              }}
            >
              Open active workspace
            </Button>
          }
        />
      ) : error && account === undefined ? (
        <AccessNotice
          title="Can’t reach your workspace"
          detail={error}
          action={<Button onClick={load}>Try again</Button>}
        />
      ) : account && page === 'invite' && !account.preview ? (
        <AccessNotice
          title="Open your invitation"
          detail="Sign out of the current account to join with the invited email address."
          action={<Button onClick={logout}>Sign out and continue</Button>}
        >
          <Button variant="outline" onClick={() => go('overview')}>
            Return to workspace
          </Button>
        </AccessNotice>
      ) : account === undefined ? (
        <div className="auth-screen">
          <Loading />
        </div>
      ) : !account ? (
        <Login
          error={error}
          preview={preview}
          load={load}
          invite={!preview && page === 'invite' ? selectedId : undefined}
          reset={!preview && page === 'reset' ? selectedId : undefined}
        />
      ) : (
        <AppContext.Provider value={{ ...account, go, selectedId, refresh: load }}>
          {error && (
            <div className="ov-connection" role="alert">
              {error}
              <Button onClick={load}>Retry</Button>
            </div>
          )}
          <Shell
            page={page}
            dark={dark}
            setDark={(v) => {
              preference('theme', v ? 'dark' : 'light')
              setDark(v)
            }}
            modal={modal}
            setModal={setModal}
            logout={logout}
          />
        </AppContext.Provider>
      )}
      <Toaster theme={dark ? 'dark' : 'light'} position="bottom-right" richColors />
    </>
  )
}
