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
  instructions: string
  tasks: Task[]
  keywords: string[]
  grounded: boolean
  source_ids: string[] | null
}
export type Source = {
  id: string
  kind: 'faq' | 'document' | 'website'
  title: string
  url: string
  updated_at: string
  chunks: number
  characters: number
}
export type Hit = Pick<Source, 'id' | 'title' | 'url'> & { excerpt: string }
export type Answer = { text: string; sources: Hit[]; handoff?: boolean; provider: string }
export type ProviderConfig = {
  provider: Provider
  model: string
  compact: string
  hasKey: boolean
  key?: string
}
export type Overview = {
  agents: Agent[]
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
