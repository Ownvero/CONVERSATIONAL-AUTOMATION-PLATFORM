export const taskLabels = {
  reply: 'Draft reply',
  knowledge: 'Retrieve knowledge',
  classify: 'Classify',
  extract: 'Extract fields',
  qualify: 'Qualify lead',
  summary: 'Summarize',
  sentiment: 'Sentiment',
  intent: 'Identify intent',
  translate: 'Translate',
} as const
export type Task = keyof typeof taskLabels
export const tasks = Object.keys(taskLabels) as [Task, ...Task[]]

export const providerLabels = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  xai: 'xAI',
  local: 'Local',
} as const
export type Provider = keyof typeof providerLabels
export const providers = Object.keys(providerLabels) as [Provider, ...Provider[]]

export type Agent = {
  id: string
  name: string
  purpose: string
  channels: AgentChannel[] | null
  monthly_limit: number | null
  revision: number
  instructions: string
  tasks: Task[]
  keywords: string[]
  grounded: boolean
  source_ids: string[] | null
}
export type Source = {
  id: string
  revision: number
  kind: 'faq' | 'document' | 'website'
  title: string
  url: string
  updated_at: string
  chunks: number
  semantic: number
  characters: number
}
export type Hit = Pick<Source, 'id' | 'title' | 'url' | 'revision'> & { excerpt: string }
export type Answer = { text: string; sources: Hit[]; handoff?: boolean; provider: string }
export type ProviderConfig = {
  provider: Provider
  model: string
  compact: string
  embedding?: string
  hasKey: boolean
  key?: string
}
export type Overview = {
  agents: Agent[]
  agentUsage: Record<string, number>
  sources: Source[]
  enabled: boolean
  monthlyLimit: number
  used: number
  local: boolean
  vector: boolean
  providers: ProviderConfig[]
  usage: {
    provider: Provider
    model: string
    task: string
    requests: number
    tokens: number
    failures: number
  }[]
}

export const agentChannels = {
  instagram: 'Instagram',
  messenger: 'Messenger',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  tiktok: 'TikTok',
  line: 'LINE',
  viber: 'Viber',
  email: 'Email',
  sms: 'SMS',
  webchat: 'Website chat',
} as const
export type AgentChannel = keyof typeof agentChannels
export const channelIds = Object.keys(agentChannels) as [AgentChannel, ...AgentChannel[]]

export const specialists: Pick<Agent, 'name' | 'purpose' | 'instructions' | 'tasks' | 'keywords'>[] = [
  {
    name: 'Sales adviser',
    purpose: 'Match buyers to an offer and identify the next step.',
    instructions: 'Ask about goals and timeframe. Cite only reviewed offers. Refer bespoke pricing to sales.',
    tasks: ['intent', 'qualify', 'reply', 'summary'],
    keywords: ['discount', 'custom quote', 'contract'],
  },
  {
    name: 'Lead qualifier',
    purpose: 'Identify buying intent and collect stated requirements.',
    instructions:
      'Use only details volunteered by the customer. Flag missing budget, timing or decision maker for follow-up.',
    tasks: ['qualify', 'extract', 'intent', 'summary'],
    keywords: ['procurement', 'legal review'],
  },
  {
    name: 'Support specialist',
    purpose: 'Answer support questions and triage unresolved issues.',
    instructions:
      'Use the approved troubleshooting steps. Ask for one detail at a time. Never ask for a secret.',
    tasks: ['reply', 'knowledge', 'sentiment', 'summary', 'translate'],
    keywords: ['complaint', 'fraud', 'outage'],
  },
  {
    name: 'Booking assistant',
    purpose: 'Explain appointment options and collect preferences.',
    instructions:
      'Ask for service, preferred day and time zone. Only a confirmed calendar record proves a reservation.',
    tasks: ['reply', 'knowledge', 'intent', 'extract'],
    keywords: ['reschedule', 'cancel', 'confirm booking'],
  },
  {
    name: 'Shop assistant',
    purpose: 'Explain product differences, sizing and delivery terms.',
    instructions: 'Quote the catalog. Do not promise stock, delivery dates, order status or discounts.',
    tasks: ['reply', 'knowledge', 'intent', 'translate'],
    keywords: ['missing order', 'damaged', 'return my'],
  },
  {
    name: 'Retention specialist',
    purpose: 'Identify objections and route at-risk customers to the team.',
    instructions:
      'Listen first. Summarize the objection and suggest one relevant help article. Refer account changes to a person.',
    tasks: ['sentiment', 'summary', 'classify', 'reply'],
    keywords: ['cancel', 'leaving', 'unsubscribe'],
  },
  {
    name: 'Creator concierge',
    purpose: 'Help followers find resources and route partnership enquiries.',
    instructions:
      'Use approved creator guides and match the follower’s language. Refer sponsorship terms to the creator.',
    tasks: ['reply', 'knowledge', 'intent', 'translate'],
    keywords: ['brand deal', 'sponsorship', 'collaboration'],
  },
]

export type EvaluationCase = {
  id: string
  task: Task
  prompt: string
  channel: AgentChannel
  expected: string | null
}

export type Evaluation = EvaluationCase & { passed: boolean; actual: Answer }
export type SourceVersion = Pick<Source, 'title' | 'revision'> & { saved_at: string }
export type GapReport = {
  sampled: number
  gaps: { question: string; channel: string; unanswered: boolean; count: number }[]
}

export type ThreadInsight = {
  label: 'Intent' | 'Urgency' | 'Objection' | 'Qualification' | 'Sentiment' | 'Commitment'
  value: string
  messageId: string
  evidence: string
  at: string
  speaker: 'Customer' | 'Team'
}
export type ThreadReview = {
  checked: number
  handoff: boolean
  recommendation: string
  insights: ThreadInsight[]
}
