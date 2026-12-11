'use client'
import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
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
export async function api<T = any>(path: string, b: any = {}): Promise<T> {
  const res = await fetch('/api/v1/' + path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'x-ownvero': '1' },
    body: JSON.stringify(b),
  })
  const json = await res.json().catch(() => ({ error: 'Service unavailable. Please try again.' }))
  if (!res.ok) {
    if (res.status === 401 && path !== 'account/me' && path !== 'auth/login')
      window.dispatchEvent(new Event('signedout'))
    throw Object.assign(new Error(json.error || 'Unable to complete the request.'), { status: res.status })
  }
  return json
}
export function useData<T = any>(path: string, b: any = {}) {
  const [state, setState] = useState<{ data?: T; error: string; loading: boolean }>({
      error: '',
      loading: true,
    }),
    version = useRef(0)
  const body = JSON.stringify(b)
  const reload = useCallback(() => {
    if (!path) {
      setState({ error: '', loading: false })
      return
    }
    const v = ++version.current
    api<T>(path, JSON.parse(body))
      .then((data) => {
        if (v === version.current) setState({ data, error: '', loading: false })
      })
      .catch((e) => {
        if (v === version.current) setState((prev) => ({ ...prev, error: e.message, loading: false }))
      })
  }, [path, body])
  useEffect(() => {
    setState({ error: '', loading: !!path })
    reload()
    window.addEventListener('ownvero-change', reload)
    return () => {
      version.current++
      window.removeEventListener('ownvero-change', reload)
    }
  }, [reload, path])
  return { ...state, data: state.data, reload }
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
  tiktok: '#292c40',
}
export function ChannelIcon({ channel, size = 24 }: { channel: string; size?: number }) {
  const bg =
    channel === 'instagram'
      ? 'radial-gradient(circle at 28% 103%,#ffd953 1%,#fd7434 23%,#fc2459 46%,#b52bc8 70%,#5245ff 100%)'
      : channel === 'messenger'
        ? 'linear-gradient(20deg,#0789ff 10%,#7952ff 55%,#f941ad 82%,#fe8666)'
        : channelColors[channel] || '#707890'
  const Icon = ({ webchat: MessagesSquare, sms: MessageSquare, email: Mail } as any)[channel] || Globe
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
      {['instagram', 'whatsapp', 'messenger', 'telegram', 'tiktok'].includes(channel) ? (
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="white">
          {channel === 'instagram' ? (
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
