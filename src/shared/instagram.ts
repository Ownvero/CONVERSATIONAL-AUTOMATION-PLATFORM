// Kept browser-safe so the local preview uses exactly the worker's matcher.
export function validKeyword(value: string) {
  const word = value.trim()
  return word.length <= 60 && /^[\p{L}\p{N}_]+$/u.test(word)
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

export const blockedReply = 'Please send us a message on Instagram so we can share the link with you.'

export function composeReply(message: string, link: string) {
  return message.trim() + '\n' + link.trim()
}

export function replyBytes(message: string, link: string) {
  return new TextEncoder().encode(composeReply(message, link)).length
}
