// Kept browser-safe so the local preview uses exactly the worker's matcher.
export function validKeyword(value: string) {
  const word = value.trim()
  return word.length <= 60 && /^[\p{L}\p{N}_]+$/u.test(word)
}

export type InstagramMatchMode = 'word' | 'contains' | 'exact' | 'intent' | 'any'
export type InstagramTriggerType =
  'comment' | 'story_reply' | 'story_mention' | 'dm_keyword' | 'ad_referral' | 'live_comment'

export function validRuleText(keyword: string, mode: InstagramMatchMode) {
  if (mode === 'any') return true
  return (
    keyword.length <= 500 &&
    keyword
      .normalize('NFKC')
      .split(/[,|]/)
      .every((pattern) => (mode === 'word' ? validKeyword(pattern) : !!pattern.trim()))
  )
}

export function eventTrigger(type: string, live?: boolean): InstagramTriggerType | undefined {
  switch (type) {
    case 'comment':
      return live ? 'live_comment' : 'comment'
    case 'story':
      return 'story_reply'
    case 'mention':
      return 'story_mention'
    case 'referral':
      return 'ad_referral'
    case 'message':
      return 'dm_keyword'
  }
}

export function matches(text: string, keyword: string) {
  return (
    validKeyword(keyword) &&
    text
      .normalize('NFKC')
      .toLowerCase()
      .split(/[^\p{L}\p{N}_]+/u)
      .includes(keyword.trim().normalize('NFKC').toLowerCase())
  )
}

export function matchRuleText(text: string, keyword: string, mode: InstagramMatchMode = 'word'): boolean {
  if (mode === 'any') return true
  const normalized = text.normalize('NFKC').toLowerCase().trim()
  if (!normalized) return false
  const patterns = keyword
    .normalize('NFKC')
    .toLowerCase()
    .split(/[,|]/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!patterns.length) return false
  if (mode === 'word') return patterns.some((p) => matches(text, p))
  if (mode === 'exact') return patterns.some((p) => normalized === p)
  if (mode === 'contains') return patterns.some((p) => normalized.includes(p))
  // Deterministic intent matcher: matches any phrase or all required tokens of an intent expression.
  const tokens = new Set(normalized.split(/[^\p{L}\p{N}_]+/u).filter(Boolean))
  return patterns.some((phrase) => {
    if (normalized.includes(phrase)) return true
    const required = phrase.split(/[^\p{L}\p{N}_]+/u).filter(Boolean)
    return required.length > 0 && required.every((t) => tokens.has(t))
  })
}

export const blockedReply = 'Please send us a message on Instagram so we can share the link with you.'

export function composeReply(message: string, link: string) {
  return link.trim() ? message.trim() + '\n' + link.trim() : message.trim()
}

export function replyBytes(message: string, link: string) {
  return new TextEncoder().encode(composeReply(message, link)).length
}
