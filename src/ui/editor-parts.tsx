import {
  ArrowLeftRight,
  BellRing,
  Braces,
  CircleStop,
  Contact,
  FolderTree,
  GitBranch,
  Globe,
  Hourglass,
  MessageCircle,
  MessagesSquare,
  Sparkles,
  Star,
  Tag,
  UserRoundCheck,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Badge, ChannelIcon } from './kit'
import type { Block, Kind } from '../shared/graph'

export const events: Record<string, string> = {
  message: 'New message',
  keyword: 'Keyword',
  comment: 'Post or reel comment',
  story: 'Story reply',
  mention: 'Story mention',
  referral: 'Referral',
  form: 'Form submission',
  contact: 'Contact change',
  schedule: 'Schedule',
  webhook: 'Webhook',
  subflow: 'Called by another flow',
}
export const channelNames: Record<string, string> = {
  '': 'Any channel',
  instagram: 'Instagram',
  messenger: 'Facebook Messenger',
  whatsapp: 'WhatsApp',
  line: 'LINE',
  viber: 'Viber',
  telegram: 'Telegram',
  webchat: 'Web chat',
  email: 'Email',
  sms: 'SMS',
}
export const operators: Record<string, string> = {
  eq: 'equals',
  neq: 'does not equal',
  contains: 'contains',
  gt: 'greater than',
  lt: 'less than',
  exists: 'has a value',
  tag: 'has tag',
  business_hours: 'within business hours',
}
export const info: Record<Kind, [string, LucideIcon, string, string]> = {
  trigger: ['Trigger', Zap, 'orange', 'Choose when to start'],
  message: ['Send message', MessageCircle, 'blue', 'Text, media and replies'],
  condition: ['Condition', GitBranch, 'purple', 'Branch on a value'],
  delay: ['Delay', Hourglass, 'amber', 'Pause for a duration'],
  wait: ['Wait for reply', MessagesSquare, 'amber', 'Capture an answer'],
  split: ['A/B split', ArrowLeftRight, 'purple', 'Test two paths'],
  subflow: ['Run automation', FolderTree, 'purple', 'Call a reusable workflow'],
  update: ['Update contact', Contact, 'green', 'Write to a contact field'],
  tag: ['Tag contact', Tag, 'green', 'Add or remove a tag'],
  score: ['Lead score', Star, 'green', 'Increase or decrease points'],
  http: ['HTTP request', Globe, 'slate', 'Call an HTTPS endpoint'],
  notify: ['Internal note', BellRing, 'blue', 'Leave a note in the inbox'],
  assign: ['Assign conversation', UserRoundCheck, 'blue', 'Route to a person or team'],
  approval: ['Approval gate', UserRoundCheck, 'amber', 'Pause for teammate approval'],
  ai: ['AI task', Sparkles, 'purple', 'Reply, classify or extract'],
  set: ['Set variable', Braces, 'slate', 'Store a reusable value'],
  end: ['End', CircleStop, 'slate', 'Stop this path'],
}
export const title = (b: Block) => b.data.label || info[b.type][0]
export const portName = (port: string, n: Block) =>
  ({
    next: 'Next',
    reply: 'Replied',
    timeout: 'Timed out',
    approved: 'Approved',
    rejected: 'Rejected',
    yes: 'Yes',
    no: 'No',
    a: 'A · ' + n.data.percent + '%',
    b: 'B · ' + (100 - n.data.percent) + '%',
  })[port] || port

export function duration(seconds: number) {
  for (const [factor, name] of [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'min'],
    [1, 'sec'],
  ] as const) {
    if (seconds % factor === 0)
      return seconds / factor + ' ' + name + (seconds / factor === 1 || factor <= 60 ? '' : 's')
  }
  return ''
}
export function summary(n: Block): string {
  const d = n.data
  switch (n.type) {
    case 'trigger':
      return [
        events[d.event],
        d.keyword && '“' + d.keyword + '”',
        d.source,
        d.event === 'schedule' && d.at && new Date(d.at).toLocaleString(),
      ]
        .filter(Boolean)
        .join(' · ')
    case 'condition':
      return [d.op === 'tag' ? 'Contact' : d.field, operators[d.op], d.op !== 'exists' && d.value]
        .filter(Boolean)
        .join(' ')
    case 'message':
      return d.text || d.media?.url || d.carousel?.[0]?.title || 'Write your message'
    case 'delay':
      return 'Wait ' + duration(d.seconds)
    case 'wait':
      return 'Save to ' + d.variable + ' · ' + duration(d.seconds)
    case 'assign':
      return [d.team || (d.userId ? 'Teammate' : 'Unassigned'), d.human && 'Human takeover']
        .filter(Boolean)
        .join(' · ')
    case 'approval':
      return d.prompt || 'Require teammate approval'
    case 'score':
      return (d.amount > 0 ? '+' : '') + d.amount + ' points'
    case 'tag':
      return (d.remove ? 'Remove ' : 'Add ') + (d.tag || 'a tag')
    case 'update':
      return d.field + ' ← ' + d.value
    case 'set':
      return d.variable + ' ← ' + d.value
    case 'notify':
      return d.text
    case 'http':
      return d.method + ' ' + d.url
    case 'ai':
      return d.task + ' → ' + d.variable
    case 'split':
      return d.sticky ? 'Consistent per contact' : 'Random per run'
    default:
      return info[n.type][3]
  }
}
export function BlockIcon({ kind }: { kind: Kind }) {
  const [, Icon, tone] = info[kind]
  return (
    <span className={'ed-icon ed-' + tone}>
      <Icon size={17} />
    </span>
  )
}
export function Channel({ id }: { id?: string }) {
  if (id && !Object.hasOwn(channelNames, id)) return <span className="ed-channel">{id}</span>
  return (
    <span className="ed-channel">
      {id ? <ChannelIcon channel={id} size={17} /> : <Globe size={15} />}
      {channelNames[id || ''] || id}
    </span>
  )
}
export function Status({ status }: { status: string }) {
  return (
    <Badge
      tone={
        ['live', 'completed'].includes(status)
          ? 'green'
          : status === 'failed'
            ? 'red'
            : ['paused', 'waiting', 'sleeping'].includes(status)
              ? 'amber'
              : status === 'running'
                ? 'blue'
                : 'gray'
      }
    >
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </Badge>
  )
}
export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))
export const canEdit = (role: string) => ['editor', 'admin', 'owner'].includes(role)
