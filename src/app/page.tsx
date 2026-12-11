'use client'
import { useState, useEffect, useCallback, useRef, Component, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { Toaster, toast } from 'sonner'
import {
  LayoutDashboard,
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
} from 'lucide-react'
import { AppContext, Button, Loading, Modal, useData, useApp, api, Avatar, ErrorBox, Empty } from '@/ui/kit'
import { Overview } from '@/ui/overview'
const pages = [
  ['overview', 'Overview', LayoutDashboard, Overview],
  [
    'automations',
    'Automations',
    Workflow,
    dynamic(() => import('@/ui/editor').then((m) => m.Automations), { loading: Loading, ssr: false }),
  ],
  [
    'inbox',
    'Inbox',
    Inbox,
    dynamic(() => import('@/ui/inbox').then((m) => m.Inbox), { loading: Loading, ssr: false }),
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
    'agents',
    'AI Agents',
    Bot,
    dynamic(() => import('@/ui/ai').then((m) => m.Agents), { loading: Loading, ssr: false }),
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
        <defs>
          <linearGradient id="vio" x1="0" y1="0" x2="35" y2="29" gradientUnits="userSpaceOnUse">
            <stop stopColor="#9175ff" />
            <stop offset="1" stopColor="#5040eb" />
          </linearGradient>
        </defs>
        <g transform="rotate(35 18 18)">
          <rect x="4" y="2.6" width="20" height="30.8" rx="10" stroke="url(#vio)" strokeWidth="5.1" />
          <rect x="12" y="2.6" width="20" height="30.8" rx="10" stroke="url(#vio)" strokeWidth="5.1" />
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
}: {
  error: string
  preview: boolean
  load: () => Promise<void>
  invite?: string
}) {
  const [err, setErr] = useState(error),
    [busy, setBusy] = useState(false)
  return (
    <main className="auth-screen">
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            await api(
              invite ? 'auth/accept' : 'auth/login',
              preview ? { demo: true } : { ...Object.fromEntries(new FormData(e.currentTarget)), invite }
            )
            if (invite) location.replace('#channels')
            await load()
          } catch (e: any) {
            setErr(e.message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <Brand />
        <h1>{invite ? 'Join your workspace' : 'Welcome back'}</h1>
        <p className="muted">
          {invite
            ? 'Enter the invited email address and choose a password of at least 12 characters.'
            : preview
              ? 'Explore a sample workspace with local delivery.'
              : 'Sign in to your workspace.'}
        </p>
        <ErrorBox error={err} />
        {!preview && (
          <>
            <label className="field">
              Email
              <input type="email" name="email" autoComplete="username" required />
            </label>
            <label className="field">
              Password
              <input
                type="password"
                name="password"
                minLength={invite ? 12 : undefined}
                autoComplete={invite ? 'new-password' : 'current-password'}
                required
              />
            </label>
          </>
        )}
        <Button type="submit" disabled={busy}>
          {busy
            ? 'Signing in…'
            : invite
              ? 'Accept invitation'
              : preview
                ? 'Open sample workspace'
                : 'Sign in'}
          <ArrowRight size={16} />
        </Button>
      </form>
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
function Finder({ close }: { close: () => void }) {
  const [q, setQ] = useState(''),
    { go } = useApp()
  const { data, error } = useData<any[]>('dashboard/search', { query: q })
  const results = [
    ...pages
      .filter((p) => p[1].toLowerCase().includes(q.trim().toLowerCase()))
      .map(([page, name]) => ({ page, name, id: '' })),
    ...(data || []),
  ]
  const [index, setIndex] = useState(0)
  return (
    <Modal title="Search workspace" open onClose={close}>
      <div
        className="stack"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setIndex(Math.min(results.length - 1, Math.max(0, index + (e.key === 'ArrowDown' ? 1 : -1))))
          }
          if (e.key === 'Enter' && results[index]) {
            e.preventDefault()
            go(results[index].page, results[index].id)
          }
        }}
      >
        <input
          aria-label="Search"
          autoFocus
          placeholder="Search pages, contacts and automations"
          maxLength={100}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setIndex(0)
          }}
        />
        <ErrorBox error={error} />
        <div className="search-items">
          {results.map((item, i) => {
            const route = pages.find((x) => x[0] === item.page)!,
              Icon = route[2]
            return (
              <button
                key={item.page + item.id}
                className={'ov-option ' + (index === i ? 'focused' : '')}
                onClick={() => go(item.page, item.id)}
              >
                <Icon size={17} />
                <span>{item.name}</span>
                <small>{item.id ? route[1] : 'Page'}</small>
              </button>
            )
          })}
          {!results.length && <p className="muted">No matches found.</p>}
        </div>
      </div>
    </Modal>
  )
}
function Workspaces({ close }: { close: () => void }) {
  const { workspace, workspaces, user, preview } = useApp(),
    [error, setError] = useState(''),
    [name, setName] = useState('')
  async function change(path: string, data: any) {
    try {
      await api(path, data)
      location.replace('/')
      location.reload()
    } catch (e: any) {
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
            <Button type="submit">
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
  const { data: feed } = useData('dashboard/feed')
  const [read, markRead] = useState(() => localStorage.getItem('read-' + workspace.id))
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
              {[0, 5, 8].includes(idx) && (
                <div className="nav-label">
                  {idx === 0 ? 'Workspace' : idx === 5 ? 'Intelligence' : 'Manage'}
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
                  localStorage.setItem('read-' + workspace.id, feed.items[0].id)
                  markRead(feed.items[0].id)
                }
              }}
            >
              <Bell size={19} />
              {!!unread && <i />}
            </button>
          </div>
        </header>
        <main tabIndex={-1} id="main" className="main">
          <Boundary key={page}>
            <Screen />
          </Boundary>
        </main>
      </div>
      {modal === 'search' && <Finder close={close} />}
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
          {!feed?.items?.length ? (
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
                      x.payload.conversationId || x.payload.contactId || x.payload.id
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
  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      setAccount(await api('account/me'))
      setError('')
    } catch (e: any) {
      try {
        const cfg = await (await fetch('/api/v1/auth/config')).json()
        setPreview(!!cfg.preview)
        if (cfg.preview && e.status === 401 && !sessionStorage.getItem('logout')) {
          await api('auth/login', { demo: true })
          setAccount(await api('account/me'))
          return
        }
      } catch {
        setError('Unable to reach the workspace. Please retry.')
      }
      if (e.status !== 401) setError(e.message)
      setAccount(null)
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
    setDark(localStorage.getItem('theme') === 'dark')
    void load()
    const reset = () => setAccount(null)
    window.addEventListener('hashchange', read)
    window.addEventListener('signedout', reset)
    return () => {
      window.removeEventListener('hashchange', read)
      window.removeEventListener('signedout', reset)
    }
  }, [load])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    if (!account) return
    const events = process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1' ? null : new EventSource('/api/v1/live')
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      if (!timer)
        timer = setTimeout(() => {
          window.dispatchEvent(new Event('ownvero-change'))
          timer = undefined
        }, 500)
    }
    if (events) events.onmessage = update
    const fallback = setInterval(() => {
      if (events?.readyState !== 1 && !document.hidden) update()
    }, 15000)
    window.addEventListener('focus', update)
    return () => {
      clearInterval(fallback)
      clearTimeout(timer)
      events?.close()
      window.removeEventListener('focus', update)
    }
  }, [account?.workspace?.id])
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
      sessionStorage.setItem('logout', '1')
      setModal('')
      setAccount(null)
    } catch (e: any) {
      toast.error(e.message)
    }
  }
  return (
    <>
      {account === undefined ? (
        <div className="auth-screen">
          <Loading />
        </div>
      ) : !account ? (
        <Login
          error={error}
          preview={preview}
          load={load}
          invite={!preview && page === 'invite' ? selectedId : undefined}
        />
      ) : (
        <AppContext.Provider value={{ ...account, go, selectedId, refresh: load }}>
          <Shell
            page={page}
            dark={dark}
            setDark={(v) => {
              localStorage.setItem('theme', v ? 'dark' : 'light')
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
