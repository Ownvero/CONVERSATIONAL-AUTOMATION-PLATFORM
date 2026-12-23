import { z } from 'zod'
import { type Action, type Ctx, fail, hash, id } from './core'
import {
  consentPurposes,
  profile,
  filters,
  parseCsvRows,
  exportCsv,
  type ConsentPurpose,
  type Filters,
  type Profile,
} from '../shared/crm'
import { trigger, mergeRuns } from './engine'

export const uuid = z.uuid()
const evidence = z.string().trim().min(3).max(500)
const label = z.string().trim().min(1).max(120)
export function selection(wid: string, f: Filters) {
  const params: any[] = [wid]
  function param(value: unknown) {
    params.push(value)
    return '$' + params.length
  }
  const where = ['p.workspace_id=$1']
  if (f.q) {
    const a = param('%' + f.q.replace(/[\\%_]/g, '\\$&') + '%')
    where.push(
      `(p.name ilike ${a} or p.email ilike ${a} or p.phone ilike ${a} or exists(select from identities i where i.workspace_id=$1 and i.contact_id=p.id and i.address ilike ${a}))`
    )
  }
  if (f.tag) {
    const tag = param(f.tag)
    where.push(`p.id in (select tm.contact_id from contact_tag_members tm
      where tm.workspace_id=$1 and tm.tag_digest=sha256(convert_to(${tag}::text,'UTF8')))
      and p.tags @> array[${tag}]::text[]`)
  }
  if (f.stage) where.push('p.stage=' + param(f.stage))
  if (f.source) where.push('p.source=' + param(f.source))
  if (f.minScore != null) where.push('p.score>=' + param(f.minScore))
  if (f.suppressed != null) where.push('p.suppressed=' + param(f.suppressed))
  if (f.field) where.push(`p.fields ->> ${param(f.field)}::text = ${param(f.equals || '')}`)
  // Keep identity lookups correlated even immediately after a large, unanalyzed import.
  if (f.channel || f.recentDays)
    where.push(
      'exists(select from identities i where i.workspace_id=$1 and i.contact_id=p.id' +
        (f.channel ? ' and i.channel=' + param(f.channel) : '') +
        (f.recentDays ? ' and i.last_inbound>=now()-make_interval(days=>' + param(f.recentDays) + ')' : '') +
        ' offset 0)'
    )
  if (f.conversion)
    where.push(
      'exists(select from conversions v where v.workspace_id=$1 and v.contact_id=p.id and v.name=' +
        param(f.conversion) +
        ' offset 0)'
    )
  if (f.duplicates)
    where.push(
      `(lower(p.email) in (select lower(d.email) from contacts d where d.workspace_id=$1 and d.email<>'' group by lower(d.email) having count(*)>1) or p.phone in (select d.phone from contacts d where d.workspace_id=$1 and d.phone<>'' group by d.phone having count(*)>1))`
    )
  return { where: where.join(' and '), params }
}
export async function getPerson(c: Ctx, personId: string, lock = false) {
  const [p] = await c.q(
    'select * from contacts where workspace_id=$1 and id=$2' + (lock ? ' for update' : ''),
    [c.wid, uuid.parse(personId)]
  )
  if (!p) fail('Contact not found', 404)
  return p
}
export async function activity(
  c: Ctx,
  contactId: string,
  action: string,
  detail = '',
  flow = false,
  formId?: string
) {
  const eventId = id()
  await c.q('insert into crm_activity (id,contact_id,user_id,action,detail) values($1,$2,$3,$4,$5)', [
    eventId,
    contactId,
    c.uid || null,
    action,
    detail,
  ])
  await c.emit('contact.changed', { contactId, action })
  if (flow)
    await trigger(c, {
      type: formId ? 'form' : 'contact',
      eventId,
      contactId,
      text: formId ? detail : action,
      meta: { action, formId, source: formId || action },
    })
}

async function record(
  c: Ctx,
  contactId: string,
  identity: string | null,
  status: string,
  source: string,
  purpose: ConsentPurpose = 'marketing'
) {
  await c.q(
    'insert into consents(contact_id,identity_id,status,source,user_id,purpose) values($1,$2,$3,$4,$5,$6)',
    [contactId, identity, status, source, c.uid || null, purpose]
  )
}
export async function suppressContact(c: Ctx, contactId: string, source: string) {
  await getPerson(c, contactId, true)
  await c.q('update contacts set suppressed=true, updated_at=now() where workspace_id=$1 and id=$2', [
    c.wid,
    contactId,
  ])
  const addresses = await c.q(
    `update identities set consent='revoked',
     purposes=jsonb_build_object('marketing','revoked','transactional','revoked','support','revoked','service_updates','revoked')
     where workspace_id=$1 and contact_id=$2 returning *`,
    [c.wid, contactId]
  )
  for (const a of addresses) await record(c, contactId, a.id, 'revoked', source, 'marketing')
  await record(c, contactId, null, 'suppressed', source, 'marketing')
  await c.emit('contact.suppressed', { contactId })
}

export async function insertContact(c: Ctx, v: Profile) {
  const [p] = await c.q(
    'insert into contacts(name,email,phone,tags,fields,score,stage,source) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',
    [v.name, v.email, v.phone, v.tags, v.fields, v.score, v.stage, v.source]
  )
  await c.emit('contact.created', { contactId: p.id })
  return p.id as string
}

async function detail(c: Ctx, personId: string, portable = false) {
  const person = await getPerson(c, personId)
  const args = [c.wid, person.id]
  const identities = await c.q(
    'select i.*,x.name account from identities i left join connections x on x.workspace_id=i.workspace_id and x.id=i.connection_id where i.workspace_id=$1 and i.contact_id=$2 order by created_at desc',
    args
  )
  const consents = await c.q(
    'select * from consents where workspace_id=$1 and contact_id=$2 order by created_at desc',
    args
  )
  const history = await c.q(
    'select * from crm_activity where workspace_id=$1 and contact_id=$2 order by created_at desc' +
      (portable ? '' : ' limit 100'),
    args
  )
  const conversions = await c.q(
    'select v.*,a.name campaign from conversions v left join campaigns a on a.workspace_id=v.workspace_id and a.id=v.campaign_id where v.workspace_id=$1 and v.contact_id=$2 order by v.created_at desc',
    args
  )
  const forms = await c.q(
    'select e.*,f.name,f.consent from crm_entries e join crm_forms f on f.workspace_id=e.workspace_id and f.id=e.form_id where e.workspace_id=$1 and e.contact_id=$2',
    args
  )
  const conversations = await c.q('select * from conversations where workspace_id=$1 and contact_id=$2', args)
  const messages = await c.q(
    'select m.id,m.created_at,m.direction,m.body,m.status,m.media,m.conversation_id,m.campaign_id from messages m join conversations x on x.id=m.conversation_id and x.workspace_id=m.workspace_id where m.workspace_id=$1 and x.contact_id=$2' +
      (portable || c.apiKey ? " and m.direction<>'note'" : '') +
      ' order by m.created_at desc' +
      (portable ? '' : ' limit 100'),
    args
  )
  const duplicates = portable
    ? []
    : await c.q(
        `select id,name,email,phone,updated_at from contacts where workspace_id=$1 and id<>$2 and (($3<>'' and lower(email)=lower($3)) or ($4<>'' and phone=$4)) limit 10`,
        [...args, person.email, person.phone]
      )
  const sales = portable
    ? {
        opportunities: await c.q(
          `select d.*,f.name pipeline,f.stages,f.criteria from sales_opportunities d
            join sales_pipelines f on f.id=d.pipeline_id and f.workspace_id=d.workspace_id
            where d.workspace_id=$1 and d.contact_id=$2`,
          args
        ),
        appointments: await c.q(
          `select b.id,b.cancelled,b.created_at,i.name,s.resource,s.starts_at,s.ends_at
      from sales_bookings b join sales_slots s on s.workspace_id=b.workspace_id and s.id=b.slot_id
      join sales_catalog i on i.workspace_id=s.workspace_id and i.id=s.item_id where b.workspace_id=$1 and b.contact_id=$2`,
          args
        ),
        orders: await c.q(
          'select id,name,currency,price,status,live,created_at,settled_at from sales_orders where workspace_id=$1 and contact_id=$2',
          args
        ),
      }
    : {}
  return {
    person,
    identities,
    consents,
    history,
    conversions,
    forms,
    conversations,
    messages,
    duplicates,
    ...sales,
  }
}

export async function lastCampaign(c: Ctx, contactId: string) {
  const [touch] = await c.q(
    `select t.campaign_id,t.variant from campaign_targets t join campaigns a on a.workspace_id=t.workspace_id and a.id=t.campaign_id join messages m on m.workspace_id=t.workspace_id and m.id=t.message_id where t.workspace_id=$1 and t.contact_id=$2 and not a.test and m.created_at>now()-interval '30 days' and m.status in ('sent','delivered','read','demo') order by m.created_at desc,t.id desc limit 1`,
    [c.wid, contactId]
  )

  return touch
}

const reader = { role: 'viewer', read: true } as const
export const contacts: Record<string, Action> = {
  'contacts/list': {
    ...reader,
    run: async (c, b) => {
      const { where, params } = selection(c.wid, filters.parse(b.filters || {}))
      const offset = z.number().int().min(0).max(100000000).default(0).parse(b.offset)
      const [{ count }] = await c.q('select count(*)::int count from contacts p where ' + where, params)
      const rows = await c.q(
        `select p.id,p.name,p.email,p.phone,p.tags,p.stage,p.source,p.score,p.suppressed,p.created_at,
  array(select distinct channel from identities i where i.workspace_id=$1 and i.contact_id=p.id) channels,
  (select max(last_inbound) from identities i where i.workspace_id=$1 and i.contact_id=p.id) last_inbound
  from contacts p where ${where} order by p.created_at desc,p.id limit 30 offset $${params.length + 1}`,
        [...params, offset]
      )
      return { rows, count }
    },
  },
  'contacts/options': {
    ...reader,
    run: async (c) => ({
      segments: await c.q('select * from segments where workspace_id=$1 order by name', [c.wid]),
      accounts: await c.q(
        "select id,name,channel from connections where workspace_id=$1 and status='connected' order by name",
        [c.wid]
      ),
    }),
  },
  'contacts/segment': {
    role: 'editor',
    run: async (c, b) => {
      const [row] = await c.q('insert into segments(name,filters) values ($1,$2) returning id', [
        label.parse(b.name),
        filters.parse(b.filters),
      ])
      await c.emit('segment.saved', row)
      return row
    },
  },
  'contacts/removeSegment': {
    role: 'editor',
    run: async (c, b) => {
      await c.q('delete from segments where workspace_id=$1 and id=$2', [c.wid, uuid.parse(b.id)])
      await c.emit('segment.removed', { id: b.id })
      return { ok: true }
    },
  },
  'contacts/detail': { ...reader, run: async (c, b) => detail(c, b.id) },
  'contacts/portable': { role: 'admin', run: async (c, b) => detail(c, b.id, true) },
  'contacts/add': {
    role: 'agent',
    run: async (c, b) => {
      const contactId = await insertContact(c, profile.parse(b))
      await activity(c, contactId, 'Created', '', true)
      return { id: contactId }
    },
  },
  'contacts/update': {
    role: 'agent',
    run: async (c, b) => {
      const prev = await getPerson(c, b.id, true)
      const v = profile.parse(b)
      if (!b.updated_at || new Date(prev.updated_at).toISOString() !== b.updated_at)
        fail('This contact changed. Reopen the contact first.', 409)
      await c.q(
        'update contacts set name=$3,email=$4,phone=$5,tags=$6,fields=$7,score=$8,stage=$9,source=$10,updated_at=clock_timestamp() where workspace_id=$1 and id=$2',
        [c.wid, b.id, v.name, v.email, v.phone, v.tags, v.fields, v.score, v.stage, v.source]
      )
      const changes = Object.keys(v).filter(
        (k) => JSON.stringify(prev[k]) !== JSON.stringify(v[k as keyof Profile])
      )
      await activity(c, b.id, 'Updated', changes.join(', '), true)
      return { id: b.id }
    },
  },
  'contacts/link': {
    role: 'admin',
    run: async (c, b) => {
      const p = await getPerson(c, b.id, true)
      const [x] = await c.q(
        "select * from connections where workspace_id=$1 and id=$2 and status='connected' and channel in ('sms','email')",
        [c.wid, uuid.parse(b.connectionId)]
      )
      if (!x) fail('Select a connected email or SMS account')
      const address =
        x.channel === 'email'
          ? z.email().parse(p.email.toLowerCase())
          : z
              .string()
              .regex(/^\+[1-9]\d{6,14}$/)
              .parse(p.phone)
      const [i] = await c.q(
        'insert into identities(contact_id,channel,address,connection_id) values($1,$2,$3,$4) on conflict do nothing returning *',
        [p.id, x.channel, address, x.id]
      )
      if (!i) fail('This address already has an identity on that account. Review the existing contact.', 409)
      await record(c, p.id, i.id, i.consent, evidence.parse(b.source))
      await activity(c, p.id, 'Identity added', x.channel)
      return { id: i.id }
    },
  },
  'contacts/suppress': {
    role: 'agent',
    run: async (c, b) => {
      await suppressContact(c, b.id, evidence.parse(b.source))
      return { ok: true }
    },
  },
  'contacts/restore': {
    role: 'admin',
    run: async (c, b) => {
      const p = await getPerson(c, b.id, true)
      await c.q('update contacts set suppressed=false,updated_at=now() where workspace_id=$1 and id=$2', [
        c.wid,
        p.id,
      ])
      await record(c, p.id, null, 'restored', evidence.parse(b.source))
      await c.emit('contact.restored', { contactId: p.id })
      return { ok: true }
    },
  },
  'contacts/consent': {
    role: 'admin',
    run: async (c, b) => {
      const p = await getPerson(c, b.id, true),
        status = z.enum(['granted', 'revoked']).parse(b.status),
        purpose = z.enum(consentPurposes).default('marketing').parse(b.purpose)
      if (p.suppressed && status === 'granted') fail('Review global suppression before recording consent')
      const args = [c.wid, p.id, uuid.parse(b.identityId)]
      if (status === 'granted' && purpose === 'marketing')
        await c.q(
          'delete from crm_suppressions s using identities i where i.workspace_id=$1 and i.contact_id=$2 and i.id=$3 and s.workspace_id=$1 and s.fingerprint=crm_fingerprint(i.workspace_id,i.channel,i.address)',
          args
        )
      const [i] =
        purpose === 'marketing'
          ? await c.q(
              `update identities set consent=$4,
               purposes=coalesce(purposes,'{}'::jsonb)||jsonb_build_object($5::text,$4::text)
               where workspace_id=$1 and contact_id=$2 and id=$3 returning id,consent,purposes`,
              [...args, status, purpose]
            )
          : await c.q(
              `update identities set purposes=coalesce(purposes,'{}'::jsonb)||jsonb_build_object($5::text,$4::text)
               where workspace_id=$1 and contact_id=$2 and id=$3 returning id,consent,purposes`,
              [...args, status, purpose]
            )
      if (!i || i.purposes?.[purpose] !== status) fail('Unable to update this identity')
      await record(c, p.id, i.id, status, evidence.parse(b.source), purpose)
      await c.emit('contact.consent', { contactId: p.id, status, purpose })
      return { ok: true, purpose, status }
    },
  },
  'contacts/merge': {
    role: 'admin',
    run: async (c, b) => {
      const keep = uuid.parse(b.id),
        other = uuid.parse(b.from)
      if (keep === other) fail('Choose two different contacts')
      const rows = await c.q(
        'select * from contacts where workspace_id=$1 and id in ($2,$3) order by id for update',
        [c.wid, keep, other]
      )
      if (rows.length !== 2) fail('Both contacts must be in this workspace')
      const a = rows.find((x) => x.id === keep),
        d = rows.find((x) => x.id === other)
      if (
        (b.updatedAt !== undefined && b.updatedAt !== a.updated_at.toISOString()) ||
        (b.fromUpdatedAt !== undefined && b.fromUpdatedAt !== d.updated_at.toISOString())
      )
        fail('A contact changed. Reopen both profiles before merging.', 409)
      if (b.confirm !== d.name) fail('Type the exact name of the second contact')
      // Both contacts are locked, so another booking cannot race the merge.
      // Preserve the calendar's no-overlap invariant after identity deduplication.
      const [overlap] = await c.q(
        `with upcoming as (
          select b.contact_id,s.starts_at,s.ends_at
          from sales_bookings b join sales_slots s on s.workspace_id=b.workspace_id and s.id=b.slot_id
          where b.workspace_id=$1 and b.contact_id in ($2,$3) and not b.cancelled and s.ends_at>now()
        )
        select 1 from upcoming a join upcoming b on a.starts_at<b.ends_at and a.ends_at>b.starts_at
        where a.contact_id=$2 and b.contact_id=$3 limit 1`,
        [c.wid, keep, other]
      )
      if (overlap) fail('Review overlapping appointments before merging these contacts.', 409)
      // Both snapshots changed. Retain remote receipts and quarantine
      // ambiguous effects on the surviving profile without resending them.
      await c.q(
        `update integration_handoffs set contact_id=$2,
           ciphertext=case when status='queued' then '' else ciphertext end,
           status=case when status='queued' then 'cancelled' else status end
         where workspace_id=$1 and (contact_id=$3 or (contact_id=$2 and status='queued'))`,
        [c.wid, keep, other]
      )
      await mergeRuns(c, other, keep)
      for (const table of [
        'identities',
        'conversations',
        'consents',
        'crm_activity',
        'conversions',
        'sales_bookings',
        'sales_opportunities',
        'sales_orders',
        'crm_entries',
        'campaign_targets',
      ]) {
        await c.q(`update ${table} set contact_id=$3 where workspace_id=$1 and contact_id=$2`, [
          c.wid,
          other,
          keep,
        ])
      }
      await c.q(
        'update contacts set email=$3,phone=$4,fields=$5,tags=$6,updated_at=now() where workspace_id=$1 and id=$2',
        [
          c.wid,
          keep,
          a.email || d.email,
          a.phone || d.phone,
          { ...d.fields, ...a.fields },
          [...new Set([...a.tags, ...d.tags])],
        ]
      )
      if (a.suppressed || d.suppressed)
        await suppressContact(c, keep, 'Suppression retained during contact merge')
      await c.q('delete from contacts where workspace_id=$1 and id=$2', [c.wid, other])
      await activity(c, keep, 'Merged', 'Secondary contact ' + other)
      return { id: keep }
    },
  },
  'contacts/delete': {
    role: 'admin',
    run: async (c, b) => {
      const p = await getPerson(c, b.id, true)
      if (b.confirm !== p.name) fail('Type the contact name to delete this profile')
      await c.q('delete from contacts where workspace_id=$1 and id=$2', [c.wid, p.id])
      await c.emit('contact.deleted', { contactId: p.id })
      return { ok: true }
    },
  },
  'contacts/retention': {
    role: 'admin',
    run: async (c, b) => {
      const days = z.number().int().min(30).max(36500).parse(b.days)
      const rows = await c.q(
        `select p.id from contacts p where p.workspace_id=$1 and p.updated_at<now()-make_interval(days=>$2)
 and not exists(select from conversations x where x.workspace_id=$1 and x.contact_id=p.id and (x.status='open' or x.updated_at>=now()-make_interval(days=>$2)))
 and not exists(select from campaign_targets t join campaigns a on a.id=t.campaign_id and a.workspace_id=t.workspace_id where t.workspace_id=$1 and t.contact_id=p.id and a.status in ('scheduled','running'))
 and not exists(select from flow_runs r where r.workspace_id=$1 and r.contact_id=p.id and r.status in ('running','sleeping','waiting','paused'))
 and not exists(select from sales_opportunities d where d.workspace_id=$1 and d.contact_id=p.id and d.status='open')
 and not exists(select from sales_bookings b join sales_slots s on s.id=b.slot_id and s.workspace_id=b.workspace_id where b.workspace_id=$1 and b.contact_id=p.id and not b.cancelled and s.ends_at>now())
 and not exists(select from sales_orders o where o.workspace_id=$1 and o.contact_id=p.id and o.status not in ('paid','expired','failed'))
 and not exists(select from crm_activity a where a.workspace_id=$1 and a.contact_id=p.id and a.created_at>=now()-make_interval(days=>$2))
 and not exists(select from consents s where s.workspace_id=$1 and s.contact_id=p.id and s.created_at>=now()-make_interval(days=>$2))
 and not exists(select from integration_handoffs h where h.workspace_id=$1 and h.contact_id=p.id and h.status in ('queued','uncertain'))
 order by p.updated_at,p.id limit 500 for update`,
        [c.wid, days]
      )
      const ids = rows.map((x) => x.id)
      if (b.ids) {
        if (b.confirm !== 'DELETE' || JSON.stringify(b.ids) !== JSON.stringify(ids))
          fail('The list changed. Preview retention again.', 409)
        await c.q('delete from contacts where workspace_id=$1 and id=any($2::uuid[])', [c.wid, ids])
        await c.emit('contacts.pruned', { count: ids.length })
        return { deleted: ids.length }
      }
      return { ids }
    },
  },
  'contacts/convert': {
    role: 'agent',
    run: async (c, b) => {
      const p = await getPerson(c, b.id, true)
      const v = z
        .object({
          name: label,
          value: z.number().nonnegative().max(1e12),
          currency: z.string().regex(/^[A-Z]{3}$/),
          externalId: label.optional(),
          attribute: z.boolean().default(true),
        })
        .parse(b)
      const touch = v.attribute ? await lastCampaign(c, p.id) : undefined
      const [r] = await c.q(
        'insert into conversions(contact_id,campaign_id,variant,name,value,currency,source,external_id) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning *',
        [p.id, touch?.campaign_id, touch?.variant, v.name, v.value, v.currency, p.source, v.externalId]
      )
      if (!r) fail('This conversion ID is already recorded', 409)
      await activity(c, p.id, 'Conversion', v.name, true)
      await c.emit('conversion.created', { contactId: p.id, id: r.id, campaignId: r.campaign_id })
      return r
    },
  },
  'contacts/import': {
    role: 'editor',
    run: async (c, b) => {
      const mapping = z.record(z.string().max(80), z.string().max(80)).optional().parse(b.mapping)
      const dedupe = z.enum(['skip', 'update']).default('skip').parse(b.dedupe)
      let rows
      try {
        rows = parseCsvRows(z.string().min(1).max(5000000).parse(b.csv), mapping)
      } catch (e) {
        return fail((e as Error).message)
      }
      if (b.confirm === true) await c.q('select pg_advisory_xact_lock(hashtextextended($1, 7))', [c.wid])
      const profiles = rows.map((r) => r.profile)
      const existing = await c.q(
        `select id,lower(email) email,phone,tags,fields,updated_at::text revision from contacts where workspace_id=$1 and (lower(email)=any($2::text[]) or phone=any($3::text[])) order by id` +
          (b.confirm === true && dedupe === 'update' ? ' for update' : ''),
        [c.wid, profiles.map((p) => p.email).filter(Boolean), profiles.map((p) => p.phone).filter(Boolean)]
      )
      const previewHash = hash(
        JSON.stringify([c.wid, dedupe, rows, existing.map((x) => [x.id, x.revision])])
      )
      if (b.confirm === true && b.previewHash !== undefined && b.previewHash !== previewHash)
        fail('A matching contact changed. Preview the import again.', 409)
      const byEmail = new Map<string, any>()
      const byPhone = new Map<string, any>()
      for (const e of existing) {
        if (e.email) byEmail.set(e.email, byEmail.has(e.email) ? null : e)
        if (e.phone) byPhone.set(e.phone, byPhone.has(e.phone) ? null : e)
      }
      const seenEmails = new Set<string>(),
        seenPhones = new Set<string>()
      const fresh: Profile[] = []
      const updates: { id: string; p: Profile; prev: any }[] = []
      let skipped = 0,
        ambiguous = 0
      const matched = new Set<string>()
      for (const { profile: p, hasStage, hasName } of rows) {
        if ((p.email && seenEmails.has(p.email)) || (p.phone && seenPhones.has(p.phone))) {
          skipped++
          continue
        }
        if (p.email) seenEmails.add(p.email)
        if (p.phone) seenPhones.add(p.phone)
        const email = byEmail.get(p.email),
          phone = byPhone.get(p.phone)
        const match = email || phone
        // Never guess which person owns a shared address or apply two
        // independently reviewed rows to one existing record.
        if (
          email === null ||
          phone === null ||
          (email && phone && email.id !== phone.id) ||
          (match &&
            (matched.has(match.id) ||
              (p.email && match.email && p.email !== match.email) ||
              (p.phone && match.phone && p.phone !== match.phone)))
        ) {
          skipped++
          ambiguous++
          continue
        }
        if (match) {
          matched.add(match.id)
          if (dedupe === 'update')
            updates.push({
              id: match.id,
              p: { ...p, name: hasName ? p.name : '', stage: hasStage ? p.stage : '' },
              prev: match,
            })
          else skipped++
        } else {
          fresh.push(p)
        }
      }
      if (b.confirm === true) {
        if (fresh.length) {
          await c.q(
            'insert into contacts(name,email,phone,source,stage,score,tags,fields) select * from jsonb_to_recordset($1) as r(name text,email text,phone text,source text,stage text,score int,tags text[],fields jsonb)',
            [JSON.stringify(fresh)]
          )
        }
        for (const u of updates) {
          const mergedTags = [...new Set([...(u.prev.tags || []), ...u.p.tags])]
          const mergedFields = { ...(u.prev.fields || {}), ...u.p.fields }
          await c.q(
            `update contacts set name=coalesce(nullif($3,''),name),stage=coalesce(nullif($4,''),stage),
             tags=$5,fields=$6,updated_at=clock_timestamp() where workspace_id=$1 and id=$2`,
            [c.wid, u.id, u.p.name, u.p.stage, mergedTags, mergedFields]
          )
        }
        await c.emit('contacts.imported', { count: fresh.length, updated: updates.length })
      }
      return {
        previewHash,
        count: fresh.length,
        updated: updates.length,
        skipped,
        ambiguous,
        sample: fresh.slice(0, 3),
      }
    },
  },
  'contacts/export': {
    role: 'admin',
    run: async (c, b) => {
      const { where, params } = selection(c.wid, filters.parse(b.filters || {}))
      const offset = z.number().int().nonnegative().default(0).parse(b.offset)
      const rows = await c.q(
        'select name,email,phone,tags,stage,score,source,fields from contacts p where ' +
          where +
          ' order by p.created_at desc,p.id limit 5001 offset $' +
          (params.length + 1),
        [...params, offset]
      )
      return { csv: exportCsv(rows.slice(0, 5000), b.format === 'ownvero_crm'), more: rows.length > 5000 }
    },
  },
}
