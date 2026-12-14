import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import QRCode from 'qrcode'
import { type Action, type Ctx, fail, id, origin, seal, unseal, tenant } from './core'
import { capture, profile, type Capture } from '../shared/crm'
import { uuid, insertContact, activity, suppressContact } from './crm-contacts'

const referral = z
  .string()
  .trim()
  .regex(/^[\w-]{0,64}$/)
  .default('')
const token = <T>(value: T) => Buffer.from(seal(JSON.stringify(value))).toString('base64url')
function readToken(value: unknown) {
  try {
    return JSON.parse(unseal(Buffer.from(z.string().min(1).max(10000).parse(value), 'base64url').toString()))
  } catch {
    return fail('This link is invalid. Please reopen the original link.', 400)
  }
}
export function unsubscribe(wid: string, identityId: string) {
  return origin + '/api/v1/unsubscribe/' + wid + '?token=' + token({ wid, identityId })
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => '&#' + ch.charCodeAt(0) + ';')
function html(reply: FastifyReply, title: string, content: string, embed = '') {
  // Only escaped field text and server-generated controls are injected here.
  reply
    .type('text/html; charset=utf-8')
    .header('Cache-Control', 'private, no-store')
    .header('Referrer-Policy', 'no-referrer')
    .header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'self' " +
        embed
    )
    .header('X-Content-Type-Options', 'nosniff')
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    esc(title) +
    '</title><style>*{box-sizing:border-box}body{margin:0;background:#f7f8fc;font:16px/1.5 system-ui;color:#21233b}main{margin:5vh auto;max-width:490px;padding:28px;background:white;border:1px solid #e1e4ee;border-radius:18px}h1{font-size:26px;line-height:1.25;margin-top:0}p{color:#525674}label{display:block;margin:18px 0}input:not([type=checkbox]),button{display:block;width:100%;padding:12px;margin-top:5px;font:inherit;border-radius:10px;border:1px solid #afb5cb}button{border:none;background:#5143c7;color:white;font-weight:600;cursor:pointer}fieldset{border:0;padding:0;min-width:0}legend{font-weight:600}input[type=radio]{width:auto;display:inline;accent-color:#5143c7}main{overflow-wrap:anywhere}</style><main><h1>' +
    esc(title) +
    '</h1>' +
    content +
    '</main></html>'
  )
}
async function getForm(c: Ctx, formId: string) {
  const [form] = await c.q('select * from crm_forms where workspace_id=$1 and id=$2 and active', [
    c.wid,
    uuid.parse(formId),
  ])
  if (!form) fail('This form is closed', 404)
  return form as { id: string; embed_origin: string } & Capture
}

type State = {
  wid: string
  formId: string
  entry: string
  ref: string
  link?: string
  expiry: number
  answers: string[]
}
function formPage(reply: FastifyReply, form: Awaited<ReturnType<typeof getForm>>, state: State) {
  const idx = state.answers.length
  const q = form.questions[idx]
  const content = q
    ? '<fieldset><legend>' +
      esc(q.label) +
      '</legend>' +
      q.options
        .map(
          ({ answer }, i) =>
            '<label><input type="radio" name="answer" value="' + i + '" required> ' + esc(answer) + '</label>'
        )
        .join('') +
      '</fieldset>'
    : '<label>Your name<input name="name" autocomplete="name" maxlength="120" required></label><label>Email<input type="email" name="email" autocomplete="email" maxlength="254" required></label>' +
      (form.consent
        ? '<label><input type="checkbox" name="consent" value="yes"> ' + esc(form.consent) + '</label>'
        : '')
  return html(
    reply,
    form.name,
    '<p>' +
      esc(form.description) +
      '</p><form method="post"><input type="hidden" name="state" value="' +
      token(state) +
      '"><input hidden aria-hidden="true" name="website" autocomplete="off"><p>Step ' +
      (idx + 1) +
      ' of ' +
      (form.questions.length + 1) +
      '</p>' +
      content +
      '<button>' +
      (q ? 'Continue' : 'Submit') +
      '</button></form>',
    form.embed_origin
  )
}

export function routes(app: FastifyInstance) {
  const formPath = '/api/v1/forms/:wid/:formId'
  app.get(formPath, async (req, reply) => {
    const { wid, formId } = req.params as any
    return tenant(uuid.parse(wid), async (c) => {
      const form = await getForm(c, formId)
      let ref = referral.parse((req.query as any)?.ref)
      const link = uuid.optional().parse((req.query as any)?.from)
      if (link) {
        const [record] = await c.q(
          'update social_links set views=views+1 where workspace_id=$1 and form_id=$2 and id=$3 and active returning network,label',
          [wid, formId, link]
        )
        if (!record) fail('This campaign link is closed', 404)
        ref = record.network + ' · ' + record.label
      }
      await c.q('update crm_forms set views=views+1 where workspace_id=$1 and id=$2', [wid, formId])
      return formPage(reply, form, {
        wid,
        formId,
        ref,
        link,
        entry: id(),
        expiry: Date.now() + 3600000,
        answers: [],
      })
    })
  })
  app.post(formPath, { bodyLimit: 16384 }, async (req, reply) => {
    const { wid, formId } = req.params as any
    const input = req.body as any
    const s = readToken(input?.state) as State
    if (input.website || s.wid !== wid || s.formId !== formId || s.expiry < Date.now())
      fail('This form session expired. Please reload the form.', 400)
    return tenant(uuid.parse(wid), async (c) => {
      const form = await getForm(c, formId)
      if (
        s.link &&
        !(
          await c.q(
            'select id from social_links where workspace_id=$1 and form_id=$2 and id=$3 and active for share',
            [wid, formId, s.link]
          )
        ).length
      )
        fail('This campaign link is closed', 404)
      if (s.answers.length < form.questions.length) {
        const option = z
          .string()
          .regex(/^[0-9]$/)
          .parse(input.answer)
        if (!form.questions[s.answers.length].options[Number(option)]) fail('Select an option')
        s.answers.push(option)
        return formPage(reply, form, s)
      }
      const submitted = () =>
        html(reply, 'Thank you', '<p>Your response has been recorded.</p>', form.embed_origin)
      await c.q('select pg_advisory_xact_lock(hashtextextended($1, 0))', [s.entry])
      if ((await c.q('select id from crm_entries where workspace_id=$1 and id=$2', [wid, s.entry])).length)
        return submitted()
      const answers = form.questions.map((q, i) => q.options[Number(s.answers[i])])
      const score = answers.reduce((sum, a) => sum + a.points, 0)
      const requested = !!form.consent && input.consent === 'yes'
      const person = profile.parse({
        name: input.name,
        email: z.email().parse(input.email),
        score,
        fields: Object.fromEntries(form.questions.map((q, i) => [q.field, answers[i].answer])),
        source: s.ref || form.name,
        stage: score >= form.threshold ? 'Qualified' : 'Lead',
        tags: form.tag ? [form.tag] : [],
      })
      const contactId = await insertContact(c, person)
      await c.q(
        'insert into crm_entries(id,contact_id,form_id,referral,requested_opt_in,social_link_id) values($1,$2,$3,$4,$5,$6)',
        [s.entry, contactId, form.id, s.ref, requested, s.link || null]
      )
      if (requested)
        await c.q("insert into consents(contact_id,status,source) values($1,'requested',$2)", [
          contactId,
          form.name + ' · ' + form.consent,
        ])
      // Never treat an anonymous browser submission as proof of mailbox control.
      await activity(c, contactId, 'Form submitted', form.name, true, form.id)
      return submitted()
    })
  })
  const path = '/api/v1/unsubscribe/:wid'
  app.get(path, async (req, reply) => {
    const p = req.params as any
    if (readToken((req.query as any).token).wid !== p.wid) fail('Invalid link')
    return html(
      reply,
      'Stop messages',
      '<form method="post"><p>This will stop messages to this contact across the workspace.</p><button>Unsubscribe</button></form>'
    )
  })
  app.post(path, { bodyLimit: 2048 }, async (req, reply) => {
    const p = req.params as any
    const data = readToken((req.query as any).token)
    if (data.wid !== p.wid) fail('Invalid link')
    await tenant(uuid.parse(p.wid), async (c) => {
      const [i] = await c.q(
        'select i.id,i.channel,i.contact_id,p.suppressed from identities i join contacts p on p.id=i.contact_id and p.workspace_id=i.workspace_id where i.workspace_id=$1 and i.id=$2 for update of p',
        [c.wid, uuid.parse(data.identityId)]
      )
      if (i && !i.suppressed) {
        await suppressContact(c, i.contact_id, 'Email unsubscribe')
        if (i.channel === 'email') await c.emit('email.unsubscribed', { identityId: i.id })
      }
    })
    return html(reply, 'Unsubscribed', '<p>Your request has been processed.</p>')
  })
}

export const forms: Record<string, Action> = {
  'social/links': {
    role: 'viewer',
    read: true,
    run: async (c) =>
      c.q(
        `select s.id,s.form_id,s.label,s.network,s.active,s.views::int,f.name form,f.active form_active,
      count(e.id)::int leads,count(e.id) filter(where p.stage='Qualified')::int qualified,
      count(e.id) filter(where e.requested_opt_in)::int requested
      from social_links s join crm_forms f on (f.workspace_id,f.id)=(s.workspace_id,s.form_id)
      left join crm_entries e on (e.workspace_id,e.social_link_id)=(s.workspace_id,s.id)
      left join contacts p on (p.workspace_id,p.id)=(e.workspace_id,e.contact_id)
      where s.workspace_id=$1 group by s.id,f.id order by s.created_at desc`,
        [c.wid]
      ),
  },
  'social/create': {
    role: 'editor',
    run: async (c, b) => {
      const input = z
        .object({
          form: uuid,
          network: z
            .string()
            .trim()
            .min(1)
            .max(26)
            .regex(/^[\p{L}\p{N} ._+-]+$/u),
          label: z
            .string()
            .trim()
            .min(1)
            .max(45)
            .regex(/^[^\x00-\x1f]+$/),
        })
        .parse(b)
      const form = await getForm(c, input.form)
      const [row] = await c.q(
        'insert into social_links(form_id,network,label) values($1,$2,$3) returning id',
        [form.id, input.network, input.label]
      )
      await c.emit('social.created', row)
      return row
    },
  },
  'social/change': {
    role: 'editor',
    run: async (c, b) => {
      const [row] = await c.q(
        'update social_links set active=$3 where workspace_id=$1 and id=$2 returning id',
        [c.wid, uuid.parse(b.id), z.boolean().parse(b.active)]
      )
      if (!row) fail('Link unavailable', 404)
      await c.emit('social.changed', row)
      return row
    },
  },
  'social/share': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const [row] = await c.q(
        'select id,form_id from social_links where workspace_id=$1 and id=$2 and active',
        [c.wid, uuid.parse(b.id)]
      )
      if (!row) fail('Link unavailable', 404)
      await getForm(c, row.form_id)
      const url = origin + '/api/v1/forms/' + c.wid + '/' + row.form_id + '?from=' + row.id
      return { url, qr: await QRCode.toDataURL(url, { width: 600, margin: 3 }) }
    },
  },
  'forms/list': {
    role: 'viewer',
    read: true,
    run: async (c) =>
      c.q(
        `select f.*,
 (select count(*) from crm_entries e where e.workspace_id=$1 and e.form_id=f.id)::int submissions,
 (select count(*) from crm_entries e where e.workspace_id=$1 and e.form_id=f.id and requested_opt_in)::int requested,
 (select jsonb_object_agg(referral,n) from (select referral,count(*) n from crm_entries e where e.workspace_id=$1 and e.form_id=f.id and referral<>'' group by referral order by count(*) desc limit 20) refs) referrals
 from crm_forms f where f.workspace_id=$1 order by created_at desc`,
        [c.wid]
      ),
  },
  'forms/create': {
    role: 'editor',
    run: async (c, b) => {
      const f = capture.parse(b)
      const [r] = await c.q(
        'insert into crm_forms(name,description,tag,questions,threshold,consent,embed_origin) values($1,$2,$3,$4,$5,$6,$7) returning id',
        [f.name, f.description, f.tag, JSON.stringify(f.questions), f.threshold, f.consent, f.embedOrigin]
      )
      await c.emit('form.created', r)
      return r
    },
  },
  'forms/toggle': {
    role: 'editor',
    run: async (c, b) => {
      const [r] = await c.q('update crm_forms set active=$3 where workspace_id=$1 and id=$2 returning id', [
        c.wid,
        uuid.parse(b.id),
        z.boolean().parse(b.active),
      ])
      if (!r) fail('Form not found', 404)
      await c.emit('form.changed', r)
      return r
    },
  },
  'forms/link': {
    role: 'viewer',
    read: true,
    run: async (c, b) => {
      const f = await getForm(c, b.id)
      const ref = referral.parse(b.ref)
      const url = origin + '/api/v1/forms/' + c.wid + '/' + f.id + (ref ? '?ref=' + ref : '')
      return {
        url,
        qr: await QRCode.toDataURL(url, { width: 600, margin: 3 }),
        embed: f.embed_origin
          ? '<iframe title="' +
            esc(f.name) +
            '" src="' +
            esc(url) +
            '" width="100%" height="640" style="border:0" loading="lazy"></iframe>'
          : '',
      }
    },
  },
}
