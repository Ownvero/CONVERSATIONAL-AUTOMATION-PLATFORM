'use client'
import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  forwardRef,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { cva, type VariantProps } from 'class-variance-authority'
import { X, AlertCircle, LoaderCircle, Inbox, Mail, MessageSquare, Globe, MessagesSquare } from 'lucide-react'
export type AppState = {
  user: { id: string; name: string; email: string; role: string }
  workspace: { id: string; name: string; demo: boolean; settings: any }
  workspaces: any[]
  go: (page: string, id?: string) => void
  selectedId: string
  refresh: () => void
  origin: string
  preview: boolean
}
export const AppContext = createContext<AppState>(null!)
export const useApp = () => useContext(AppContext)
type Identity = Pick<AppState, 'workspace' | 'user'>
let session: Record<string, string> | undefined
export function bindSession(account?: Identity) {
  if (
    account &&
    session?.['x-ownvero-user'] === account.user.id &&
    session?.['x-ownvero-workspace'] === account.workspace.id
  )
    return
  session = account && { 'x-ownvero-workspace': account.workspace.id, 'x-ownvero-user': account.user.id }
}
export function clearDrafts() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith('ownvero:inbox-draft:')) sessionStorage.removeItem(key)
  } catch {
    /* Storage can be unavailable in private windows. */
  }
}

export async function api<T = any>(path: string, b: any = {}, signal?: AbortSignal): Promise<T> {
  const context = session
  const timeout = AbortSignal.timeout(signal ? 30000 : 60000)
  const scope = signal ? AbortSignal.any([signal, timeout]) : timeout
  const publicRequest = path === 'auth/login' || path === 'auth/accept'
  let res: Response, json: any
  try {
    res = await fetch('/api/v1/' + path, {
      method: 'POST',
      credentials: 'same-origin',
      signal: scope,
      headers: { 'Content-Type': 'application/json', 'x-ownvero': '1', ...(!publicRequest && context) },
      body: JSON.stringify(b),
    })
    json = await res.json()
  } catch (e) {
    if (signal?.aborted) throw e
    const info = timeout.aborted ? 'The request timed out.' : 'The service did not respond.'
    throw new Error(
      info +
        (signal || publicRequest || path === 'account/me'
          ? ' Check your connection and retry.'
          : ' Check the result before trying again.')
    )
  }
  if (context !== session && !publicRequest) throw new Error('Your session changed. Please reload.')
  if (!res.ok) {
    if (json?.sessionChanged) window.dispatchEvent(new Event('ownvero-session-changed'))
    if (res.status === 401 && context && !publicRequest) window.dispatchEvent(new Event('signedout'))
    throw Object.assign(new Error(json?.error || 'Unable to complete the request.'), {
      status: res.status,
      sessionChanged: !!json?.sessionChanged,
    })
  }
  if (path === 'auth/password' || path === 'auth/logout') clearDrafts()
  return json
}

export function useData<T = any>(path: string, b: any = {}, live = true) {
  // Give each selection its own refresh function. A delayed callback belonging
  // to a previous selection must never refetch or replace the current record.
  const body = JSON.stringify(b)
  const scope = useMemo(() => ({ run: () => {} }), [path, body, live])
  const reload = useCallback(() => scope.run(), [scope])
  const [state, setState] = useState<{ scope: typeof scope; data?: T; error: string; loading: boolean }>()
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    const signal = controller.signal
    let pending = false,
      again = false
    const read = async () => {
      if (signal.aborted) return
      if (pending) {
        again = true
        return
      }
      pending = true
      try {
        const data = await api<T>(path, JSON.parse(body), signal)
        if (!signal.aborted) setState({ scope, data, error: '', loading: false })
      } catch (error: any) {
        if (!signal.aborted)
          setState((prev) => ({
            scope,
            data: prev?.scope === scope ? prev.data : undefined,
            error: error.message,
            loading: false,
          }))
      } finally {
        pending = false
        if (again && !signal.aborted) {
          again = false
          void read()
        }
      }
    }
    scope.run = () => {
      void read()
    }
    reload()
    if (live) window.addEventListener('ownvero-change', reload)
    window.addEventListener('ownvero-recover', reload)
    return () => {
      controller.abort()
      scope.run = () => {}
      window.removeEventListener('ownvero-change', reload)
      window.removeEventListener('ownvero-recover', reload)
    }
  }, [body, live, path, scope, reload])
  return state?.scope === scope
    ? { data: state.data, error: state.error, loading: state.loading, reload }
    : { data: undefined, error: '', loading: !!path, reload }
}
const buttonVariants = cva('btn', {
  variants: {
    variant: {
      default: 'btn-main',
      outline: 'btn-line',
      ghost: 'btn-ghost',
      secondary: 'btn-soft',
      destructive: 'btn-danger',
    },
    size: { default: '', sm: 'btn-sm', icon: 'btn-icon' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
})
export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>
>(({ variant, size, className, type = 'button', ...props }, ref) => (
  <button ref={ref} type={type} className={buttonVariants({ variant, size, className })} {...props} />
))
Button.displayName = 'Button'
export function Page({
  title,
  description,
  actions,
  children,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="ov-page">
      <header className="ov-heading">
        <div>
          <h1>{title}</h1>
          {description && <div className="ov-subheading">{description}</div>}
        </div>
        {actions && <div className="ov-actions">{actions}</div>}
      </header>
      {children}
    </section>
  )
}
export function Modal({
  title,
  description,
  open,
  onClose,
  wide,
  children,
}: {
  title: string
  description?: ReactNode
  open: boolean
  onClose: () => void
  wide?: boolean
  children: ReactNode
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="ov-overlay" />
        <Dialog.Content className={'ov-modal' + (wide ? ' wide' : '')} aria-describedby={undefined}>
          <div className="ov-modal-top">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close">
                <X size={18} />
              </Button>
            </Dialog.Close>
          </div>
          {description && <Dialog.Description className="ov-subheading">{description}</Dialog.Description>}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Badge({
  children,
  tone = 'gray',
}: {
  children: ReactNode
  tone?: 'green' | 'blue' | 'amber' | 'red' | 'gray' | 'purple'
}) {
  return <span className={'ov-badge ' + tone}>{children}</span>
}
export function Loading() {
  return (
    <div className="ov-loading" role="status">
      <LoaderCircle className="ov-spin" size={22} />
      Loading…
    </div>
  )
}
export function ErrorBox({ error }: { error: string }) {
  return error ? (
    <div className="ov-error" role="alert">
      <AlertCircle size={17} />
      {error}
    </div>
  ) : null
}
export function Empty({
  title,
  description,
  action,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="ov-empty">
      <div className="ov-empty-icon">
        <Inbox size={24} />
      </div>
      <h3>{title}</h3>
      {description && <p className="muted">{description}</p>}
      {action}
    </div>
  )
}
const avatarPalette = [
  ['#eee8ff', '#6446a8'],
  ['#ffe6dc', '#a04427'],
  ['#d0f1e9', '#086856'],
  ['#ffe2ed', '#ad3565'],
  ['#d9e8fc', '#205caa'],
  ['#fff0c6', '#905708'],
]
export function Avatar({ name, size = 34 }: { name: string; size?: number }) {
  const [background, color] =
    avatarPalette[Array.from(name || 'A').reduce((a, b) => a + b.charCodeAt(0), 0) % avatarPalette.length]
  return (
    <span
      aria-hidden
      className="ov-avatar"
      style={{ width: size, height: size, background, color, fontSize: size * 0.36 }}
    >
      {(name || '?')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((x) => x[0])
        .join('')
        .toUpperCase()}
    </span>
  )
}
export const channelNames: Record<string, string> = {
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
  messenger: 'Messenger',
  webchat: 'Website chat',
  telegram: 'Telegram',
  sms: 'SMS',
  email: 'Email',
  youtube: 'YouTube',
  bluesky: 'Bluesky',
  line: 'LINE',
  viber: 'Viber',
  tiktok: 'TikTok',
}
export const channelColors: Record<string, string> = {
  instagram: '#e34c98',
  whatsapp: '#25bf71',
  messenger: '#3b82f6',
  webchat: '#7462eb',
  telegram: '#28a8e9',
  sms: '#119eaa',
  email: '#ef9551',
  youtube: '#ff0033',
  bluesky: '#1683f5',
  line: '#06b954',
  viber: '#7661c7',
  tiktok: '#292c40',
}
export function ChannelIcon({ channel, size = 24 }: { channel: string; size?: number }) {
  const bg =
    channel === 'instagram'
      ? 'radial-gradient(circle at 28% 103%,#ffd953 1%,#fd7434 23%,#fc2459 46%,#b52bc8 70%,#5245ff 100%)'
      : channel === 'messenger'
        ? 'linear-gradient(20deg,#0789ff 10%,#7952ff 55%,#f941ad 82%,#fe8666)'
        : channelColors[channel] || '#707890'
  const Icon =
    (
      {
        line: MessageSquare,
        viber: MessagesSquare,
        webchat: MessagesSquare,
        sms: MessageSquare,
        email: Mail,
      } as any
    )[channel] || Globe
  return (
    <span
      role="img"
      aria-label={channelNames[channel] || channel}
      className="ov-channel"
      style={{
        width: size,
        height: size,
        background: bg,
        borderRadius: channel === 'instagram' ? size * 0.27 : '50%',
      }}
    >
      {[
        'instagram',
        'whatsapp',
        'messenger',
        'telegram',
        'tiktok',
        'line',
        'viber',
        'youtube',
        'bluesky',
      ].includes(channel) ? (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="white">
          {channel === 'youtube' ? (
            <>
              <rect x="3" y="6" rx="3.3" width="18" height="12" />
              <path d="M10 9l5 3-5 3z" fill="#ff0033" />
            </>
          ) : channel === 'bluesky' ? (
            <path d="M12 11c-1.2-2.4-4.1-5.7-6.7-7Q3 3 3 6l.5 4.1q.4 2.8 5 2.7-5.1 1.3-2.2 4.7 3.5 3.9 5.7-2.5 2.2 6.4 5.7 2.5 2.9-3.4-2.2-4.7 4.6.1 5-2.7L21 6q0-3-2.3-2c-2.6 1.3-5.5 4.6-6.7 7" />
          ) : channel === 'line' ? (
            <>
              <path d="M21 10.8c0 4.9-5.3 8.1-9.3 10q-.7.25-.45-.7l.27-1.59C6 18.2 3 15 3 10.8 3 6.65 7.1 3.7 12 3.7s9 2.95 9 7.1" />
              <text x="12" y="13" textAnchor="middle" fontSize="5.4" fill="#059d47" fontWeight="900">
                LINE
              </text>
            </>
          ) : channel === 'viber' ? (
            <g stroke="white" strokeWidth="1.25" strokeLinecap="round" fill="none">
              <path d="M5 16Q2 3 12 3T20 16Q19 19 11 19L7 21V18Z" />
              <path d="M13 7q4 0 4 4m-4-2q2 0 2 2" />
              <path
                fill="white"
                stroke="none"
                d="M8 7q1-.5 2.4 2l-.5 1.5 3.3 3 1.8-.8 2.2 2q-1 3.8-6.5-.5Q5 9 8 7"
              />
            </g>
          ) : channel === 'instagram' ? (
            <>
              <rect
                x="4.3"
                y="4.3"
                width="15.4"
                height="15.4"
                rx="4.6"
                fill="none"
                stroke="white"
                strokeWidth="1.9"
              />
              <circle cx="12" cy="12" r="3.7" fill="none" stroke="white" strokeWidth="1.8" />
              <circle cx="17" cy="7.2" r="1.1" />
            </>
          ) : channel === 'whatsapp' ? (
            <>
              <path d="M5.1 15.9a8 8 0 1 1 3 3L4.1 20Z" fill="none" stroke="white" strokeWidth="1.45" />
              <path d="M9 7.8q.5-.3 1 .2l1.1 2.4q0 .4-1.1 1.4c.8 1.5 1.7 2.1 3.1 2.7l1-1.2q.2-.2.6-.1l2.1 1.1c.4 1.6-1.6 2.7-3.2 2.2-3.3-1-6-4.3-6-6.5Q7.6 8.6 9 7.8" />
            </>
          ) : channel === 'messenger' ? (
            <path d="m3.8 15.1 5.6-6q.7-.8 1.4-.3l3.6 2.5L20.3 8 15 14.8q-.6.6-1.4.1l-3.7-2.6Z" />
          ) : channel === 'telegram' ? (
            <path d="M4 11.6 19 5.8q1.1-.3.8.9l-2.5 11.6q-.1 1-1.4.3l-5.4-4.2 6.1-5.8q.3-.4-.2-.25l-8 5.1-4.4-1.1q-.85-.35 0-.75" />
          ) : (
            <path
              d="M14 4v10q0 4-4 4a3.5 3.5 0 1 1 1-6.9M14 4q1.2 5 5 5"
              fill="none"
              stroke="white"
              strokeWidth="2.7"
            />
          )}
        </svg>
      ) : (
        <Icon size={size * 0.6} strokeWidth={2.3} />
      )}
    </span>
  )
}
