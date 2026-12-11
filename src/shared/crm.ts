import { z } from 'zod'
import Papa from 'papaparse'

const small = z.string().trim().max(120)
export const fieldName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine(
    (s) => !['__proto__', 'constructor', 'prototype'].includes(s) && !/[\u0000-\u001f]/.test(s),
    'Invalid field name'
  )
export const profile = z.object({
  name: small.pipe(z.string().min(1)),
  email: z
    .union([z.email().max(254), z.literal('')])
    .default('')
    .transform((s) => s.toLowerCase()),
  phone: z
    .string()
    .regex(/^(?:\+[1-9]\d{6,14})?$/, 'Use an international phone number such as +442071234567')
    .default(''),
  tags: z
    .array(small.pipe(z.string().min(1)))
    .max(60)
    .default([])
    .transform((a) => [...new Set(a)]),
  fields: z
    .record(fieldName, z.union([z.string().max(2048), z.number(), z.boolean()]))
    .default({})
    .refine((v) => Object.keys(v).length <= 60),
  stage: small.pipe(z.string().min(1)).default('Lead'),
  source: small.default(''),
  score: z.number().int().min(-1000000).max(1000000).default(0),
})
export type Profile = z.infer<typeof profile>
export const filters = z
  .object({
    q: small.optional(),
    stage: small.optional(),
    tag: small.optional(),
    source: small.optional(),
    channel: small.optional(),
    minScore: z.number().int().optional(),
    recentDays: z.number().int().min(1).max(36500).optional(),
    field: fieldName.optional(),
    equals: small.optional(),
    conversion: small.optional(),
    suppressed: z.boolean().optional(),
    duplicates: z.boolean().optional(),
  })
  .strict()
export type Filters = z.infer<typeof filters>
export const campaign = z
  .object({
    name: small.pipe(z.string().min(1)),
    connectionId: z.uuid(),
    filters: filters.default({}),
    rate: z.number().int().min(1).max(600),
    scheduledAt: z.iso.datetime().optional(),
    steps: z
      .array(
        z.object({
          subject: small.optional(),
          body: z.string().trim().min(1).max(4000),
          b: z.string().trim().max(4000).optional(),
          delay: z.number().int().min(0).max(525600),
          template: z.object({ name: small, language: small }).optional(),
        })
      )
      .min(1)
      .max(12),
  })
  .refine(
    (d) => d.steps.every((s, i) => (i === 0 ? s.delay === 0 : s.delay >= 1)),
    'Start immediately at the scheduled time and delay subsequent steps by one minute or more'
  )
export type Campaign = z.infer<typeof campaign>
export const capture = z
  .object({
    name: small.pipe(z.string().min(1)),
    description: z.string().trim().max(500).default(''),
    tag: small.default(''),
    consent: z.string().trim().max(500).default(''),
    threshold: z.number().int().min(1).max(5000).default(50),
    embedOrigin: z
      .string()
      .trim()
      .refine(
        (s) => !s || /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s),
        'Use an HTTPS origin without a path or trailing slash'
      )
      .default(''),
    questions: z
      .array(
        z.object({
          field: fieldName,
          label: small.pipe(z.string().min(1)),
          options: z
            .array(
              z.object({
                answer: small.pipe(z.string().min(1)),
                points: z.number().int().min(-500).max(500),
              })
            )
            .min(2)
            .max(10),
        })
      )
      .max(10),
  })
  .refine(
    (d) => new Set(d.questions.map((q) => q.field)).size === d.questions.length,
    'Questions must have distinct field keys'
  )
export type Capture = z.infer<typeof capture>

export function formatMessage(message: string, contact: { name: string; fields: Record<string, unknown> }) {
  return message.replace(/{{\s*([^{}]+?)\s*}}/g, (_, token: string) =>
    token === 'name'
      ? contact.name
      : token === 'first_name'
        ? contact.name.split(/\s+/)[0]
        : Object.hasOwn(contact.fields, token)
          ? String(contact.fields[token] ?? '')
          : ''
  )
}

export function parseCsv(csv: string) {
  const result = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase(),
  })
  if (result.errors.length || result.meta.renamedHeaders || !result.data.length || result.data.length > 5000)
    throw Error('Check the CSV headers and row sizes. Import 1–5,000 contacts at a time.')
  const headers = result.meta.fields || []
  const prospectra =
    headers.includes('named_work_email') || (headers.includes('company_email') && headers.includes('lead_id'))
  if (!prospectra && !headers.some((s) => ['name', 'email', 'first_name', 'phone'].includes(s)))
    throw Error('Use name, email, first_name or phone in the header')
  return result.data.map((r, index) => {
    const email = (prospectra ? r.named_work_email || r.company_email : r.email)?.trim() || ''
    const rawPhone =
      (prospectra ? r.direct_business_phone || r.company_phone : r.phone)?.trim().replace(/[\s()-]/g, '') ||
      ''
    const phone = prospectra && !/^\+[1-9]\d{6,14}$/.test(rawPhone) ? '' : rawPhone
    const name =
      r.name || [r.first_name, r.last_name].filter(Boolean).join(' ') || r.company || email || phone
    const skip = new Set([
      'name',
      'email',
      'first_name',
      'last_name',
      'phone',
      'tags',
      'consent',
      'suppressed',
      'stage',
      'score',
      'source',
      'fields',
    ])
    const fields: Record<string, unknown> = Object.fromEntries(
      Object.entries(r).filter(([k, v]) => v && !skip.has(k))
    )
    if (r.fields) {
      let obj
      try {
        obj = JSON.parse(r.fields)
      } catch {}
      if (!obj || typeof obj !== 'object' || Array.isArray(obj))
        throw Error('Invalid fields JSON in row ' + (index + 2))
      Object.assign(
        fields,
        Object.fromEntries(Object.entries(obj).filter(([k]) => fieldName.safeParse(k).success))
      )
    }
    const parsed = profile.safeParse({
      name,
      email,
      phone,
      fields,
      stage: r.stage || 'Lead',
      score: Number(r.score || 0),
      tags: (r.tags || '')
        .split(/[,;|]/)
        .map((t) => t.trim())
        .filter(Boolean),
      source: prospectra ? 'PROSPECTRA' : r.source || 'CSV',
    })
    if (!parsed.success)
      throw Error(
        'Check row ' +
          (index + 2) +
          ' · ' +
          parsed.error.issues[0].path.join('.') +
          ' · ' +
          parsed.error.issues[0].message
      )
    return parsed.data
  })
}

export function exportCsv(rows: Profile[], ovelio = false) {
  const names = [
    'email',
    'first_name',
    'last_name',
    'company',
    'phone',
    'position',
    'city',
    'country',
    'website',
    'tags',
    'consent',
  ]
  const keys = ['name', 'email', 'phone', 'stage', 'score', 'source', 'tags', 'fields']
  const data = rows.map((c) => {
    const [first, ...last] = c.name.split(/\s+/)
    const val = (k: string) => c.fields?.[k] ?? ''
    return ovelio
      ? [
          c.email,
          first,
          last.join(' '),
          val('company'),
          c.phone,
          val('position') || val('role'),
          val('city'),
          val('country'),
          val('website'),
          c.tags.join(','),
          '',
        ]
      : [c.name, c.email, c.phone, c.stage, c.score, c.source, c.tags.join(','), JSON.stringify(c.fields)]
  })
  // Neutralize formula cells when a CSV is opened in a spreadsheet. E.164
  // numbers contain a single leading plus and only digits, which are harmless.
  return Papa.unparse(
    { fields: ovelio ? names : keys, data },
    { escapeFormulae: /^[\s]*[=@\-]|^\s*\+(?![1-9]\d{6,14}$)|^[\t\r\n]/ }
  )
}
