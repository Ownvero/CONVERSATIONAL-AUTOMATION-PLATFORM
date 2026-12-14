export function extractTemplateVariables(body: string): { valid: boolean; count: number } {
  const matches = [...body.matchAll(/\{\{(\d+)\}\}/g)]
  const stripped = body.replace(/\{\{\d+\}\}/g, '')
  if (/[{}]/.test(stripped)) return { valid: false, count: 0 }
  if (!matches.length) return { valid: true, count: 0 }
  if (matches.some((m) => m[1].startsWith('0'))) return { valid: false, count: 0 }
  const nums = matches.map((m) => Number(m[1]))
  const unique = [...new Set(nums)].sort((a, b) => a - b)
  const sequential = unique.every((n, i) => n === i + 1)
  return { valid: sequential && unique.length <= 20, count: sequential ? unique.length : 0 }
}

export function renderTemplate(body: string, params: string[]): string {
  return body.replace(/{{(\d+)}}/g, (_, index) => params[Number(index) - 1] ?? '')
}

// The adapter only supplies the BODY parameter component. Never imply support
// for authentication, dynamic buttons, media headers or missing parameters.
export function supportedTemplate(row: {
  usable: boolean
  variables: number
  category: string
  body: string
  components?: { type: string }[]
}) {
  if (!row.body.trim() || !['UTILITY', 'MARKETING'].includes(row.category)) return false
  if (!row.variables)
    return (
      row.usable &&
      !/[{}]/.test(row.body) &&
      (!row.components?.length || (row.components.length === 1 && row.components[0]?.type === 'BODY'))
    )
  const { valid, count } = extractTemplateVariables(row.body)
  return (
    valid && count === row.variables && row.components?.length === 1 && row.components[0]?.type === 'BODY'
  )
}
