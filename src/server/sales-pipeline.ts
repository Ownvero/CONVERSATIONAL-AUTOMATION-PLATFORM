import { z } from 'zod'
import { type Action, type Ctx, fail } from './core'
import { getPerson, activity } from './crm-contacts'

const label = z.string().trim().min(1).max(100)
const labels = z
  .array(label)
  .max(12)
  .refine(
    (values) => new Set(values.map((v) => v.toLowerCase())).size === values.length,
    'Use distinct labels.'
  )
const frame = z.strictObject({ name: label, stages: labels.min(2), criteria: labels.min(1) })
const details = {
  name: label,
  stage: z.int().min(0).max(11),
  confirmed: z.array(z.int().min(0).max(11)).max(12),
  estimate: z.int().min(0).max(99999999),
  currency: z.enum(['GBP', 'USD', 'EUR', 'CAD', 'AUD', 'NZD']),
  request: z.enum(['', 'quote', 'proposal']),
}
const create = z.strictObject({ ...details, pipelineId: z.uuid(), contactId: z.uuid(), requestId: z.uuid() })
const update = z.strictObject({
  ...details,
  id: z.uuid(),
  revision: z.int().positive(),
  status: z.enum(['open', 'lost', 'paid']),
  orderId: z.uuid().optional(),
})
type Frame = z.infer<typeof frame> & { id: string }
type Offer = { id: string; name: string; price: number; currency: string; available: number | null }
const tokens = (s: string) =>
  new Set(
    (s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(
      (t) => !['the', 'and', 'for', 'with', 'from'].includes(t)
    )
  )

function advise(o: any, f: Frame, offers: Offer[]) {
  const missing = f.criteria.findIndex((_, i) => !o.confirmed.includes(i))
  const score = Math.round((100 * o.confirmed.length) / f.criteria.length)
  let next = ''
  if (o.status === 'paid') next = 'Payment verified'
  else if (o.status === 'lost') next = 'Closed without a sale'
  else if (o.suppressed) next = 'Suppressed. Do not contact.'
  else if (o.request) next = 'Prepare the requested ' + o.request
  else if (missing !== -1) next = 'Confirm ' + f.criteria[missing]
  else if (o.stage < f.stages.length - 1) next = 'Review for ' + f.stages[o.stage + 1]
  else next = 'Review the purchase decision'
  // Only nominate an available match with inspectable evidence. The estimate
  // is a ceiling for suggestions and never an assertion of payment.
  let suggestion: { item: Offer; matched: string[] } | undefined
  if (o.status === 'open' && !o.suppressed) {
    const words = tokens(o.name)
    for (const item of offers) {
      if (item.currency !== o.currency || (o.estimate && item.price > o.estimate)) continue
      const matched = Array.from(tokens(item.name)).filter((t) => words.has(t))
      if (matched.length > (suggestion?.matched.length || 0)) suggestion = { item, matched }
    }
  }
  return { ...o, score, next, suggestion }
}
async function validate(c: Ctx, pipelineId: string, p: { stage: number; confirmed: number[] }) {
  const [f] = await c.q<Frame>('select * from sales_pipelines where id=$1', [pipelineId])
  if (!f) fail('Select a pipeline in this workspace.', 404)
  if (
    !f.stages[p.stage] ||
    new Set(p.confirmed).size !== p.confirmed.length ||
    p.confirmed.some((i) => !f.criteria[i])
  )
    fail('Select a valid stage and distinct criteria from this pipeline.')
  return f
}
async function log(c: Ctx, contactId: string, f: Frame, row: any, prior?: string) {
  await activity(
    c,
    contactId,
    'Opportunity ' + (row.status === 'open' ? 'updated' : row.status),
    [row.name, f.stages[row.stage], row.request && row.request + ' requested'].filter(Boolean).join(' · '),
    true
  )
  if (row.request && row.request !== prior)
    await c.emit('sales.' + row.request + '_requested', { id: row.id, contactId })
}

export const pipelines: Record<string, Action> = {
  'sales/pipeline': {
    role: 'editor',
    run: async (c, b) => {
      const p = frame.parse(b)
      const [row] = await c.q(
        'insert into sales_pipelines(name,stages,criteria) values ($1,$2,$3) returning id',
        [p.name, p.stages, p.criteria]
      )
      return row
    },
  },
  'sales/opportunities': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const p = z
        .strictObject({ pipelineId: z.uuid().optional(), offset: z.int().min(0).max(1000000).default(0) })
        .parse(b)
      const frames = await c.q<Frame>('select id,name,criteria,stages from sales_pipelines order by name')
      const f = frames.find((f) => f.id === p.pipelineId) || frames[0]
      if (!f) return { frames, rows: [], summary: [], more: false }
      const rows = await c.q(
        `select d.*,p.name customer,p.suppressed,o.price paid,o.currency paid_currency
        from sales_opportunities d join contacts p on p.id=d.contact_id and p.workspace_id=d.workspace_id
        left join sales_orders o on o.id=d.order_id and o.workspace_id=d.workspace_id
        where d.pipeline_id=$1 order by d.updated_at desc,d.id limit 31 offset $2`,
        [f.id, p.offset]
      )
      const summary = await c.q(
        `select stage,count(*)::int deals,currency,sum(estimate)::text minor
        from sales_opportunities where pipeline_id=$1 and status='open' group by stage,currency order by stage,currency`,
        [f.id]
      )
      const offers = await c.q<Offer>(
        "select id,name,price,currency,available from sales_catalog where kind='service' or available>0 order by price,name"
      )
      return {
        frames,
        current: f.id,
        rows: rows.slice(0, 30).map((row) => advise(row, f, offers)),
        summary,
        more: rows.length > 30,
      }
    },
  },
  'sales/opportunity': {
    role: 'agent',
    run: async (c, b) => {
      const p = create.parse(b)
      const person = await getPerson(c, p.contactId, true)
      const [prior] = await c.q(
        'select id,contact_id,pipeline_id from sales_opportunities where request_id=$1',
        [p.requestId]
      )
      if (prior) {
        if (prior.contact_id !== p.contactId || prior.pipeline_id !== p.pipelineId)
          fail('Use a new opportunity request ID.', 409)
        return { id: prior.id }
      }
      if (person.suppressed) fail('This contact is suppressed.', 409)
      const f = await validate(c, p.pipelineId, p)
      const [row] = await c.q(
        `insert into sales_opportunities(request_id,contact_id,pipeline_id,name,stage,confirmed,estimate,currency,request)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
        [
          p.requestId,
          p.contactId,
          p.pipelineId,
          p.name,
          p.stage,
          p.confirmed,
          p.estimate,
          p.currency,
          p.request,
        ]
      )
      await log(c, person.id, f, row)
      return { id: row.id }
    },
  },
  'sales/payments': {
    role: 'agent',
    read: true,
    run: (c, b) =>
      c.q(
        `select o.id,o.name,o.currency,o.price,o.settled_at from sales_orders o
      join sales_opportunities d on d.contact_id=o.contact_id and d.workspace_id=o.workspace_id
      where d.id=$1 and o.live and o.status='paid'
      and not exists(select 1 from sales_opportunities used where used.order_id=o.id)
      order by o.settled_at desc limit 100`,
        [z.uuid().parse(b.id)]
      ),
  },
  'sales/progress': {
    role: 'agent',
    run: async (c, b) => {
      const p = update.parse(b)
      const [target] = await c.q('select contact_id from sales_opportunities where id=$1', [p.id])
      if (!target) fail('Opportunity not found.', 404)
      const person = await getPerson(c, target.contact_id, true)
      const [old] = await c.q(
        "select * from sales_opportunities where id=$1 and revision=$2 and status<>'paid' for update",
        [p.id, p.revision]
      )
      if (!old) fail('This opportunity has changed. Reopen it to see the latest version.', 409)
      const f = await validate(c, old.pipeline_id, p)
      if ((p.status !== 'open' || person.suppressed) && p.request)
        fail('Clear the request on a closed or suppressed contact.')
      if (p.status === 'paid') {
        const [verified] = await c.q(
          "select id from sales_orders where id=$1 and contact_id=$2 and live and status='paid' for update",
          [p.orderId, person.id]
        )
        if (!verified) fail('Link a verified Stripe payment for this contact.', 409)
      } else if (p.orderId) fail('Only a paid opportunity can have an order.')
      const [row] = await c.q(
        `update sales_opportunities set name=$2,stage=$3,confirmed=$4,estimate=$5,currency=$6,request=$7,status=$8,
        order_id=$9,revision=revision+1,updated_at=now() where id=$1 returning *`,
        [p.id, p.name, p.stage, p.confirmed, p.estimate, p.currency, p.request, p.status, p.orderId]
      )
      await log(c, person.id, f, row, old.request)
      return { id: row.id, revision: row.revision }
    },
  },
}
