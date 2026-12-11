import { pool, id, origin, preview, tenant, password, transaction, type Ctx } from '../src/server/core'
import { templates } from '../src/shared/templates'
import { validateGraph } from '../src/shared/graph'
import { seedAI } from '../src/server/ai'
import { seedCRM } from '../src/server/crm'
import { z } from 'zod'

const email = preview ? 'preview@ownvero.invalid' : z.email().parse(process.env.ADMIN_EMAIL).toLowerCase()
const pass = preview
  ? await password(id() + id())
  : await password(z.string().min(12).max(256).parse(process.env.ADMIN_PASSWORD))
const owner = await transaction(async (db) => {
  await db.query('select pg_advisory_xact_lock(4643381)')
  const [existing] = (
    await db.query(
      'select u.id,m.workspace_id from users u join members m on m.user_id=u.id where u.email=$1 limit 1',
      [email]
    )
  ).rows
  if (existing) return null
  if (!preview && (await db.query('select from workspaces where not demo limit 1')).rowCount)
    throw Error('Installation already initialized')
  const [u] = (
    await db.query('insert into users(name,email,password) values($1,$2,$3) returning id', [
      preview ? 'Alex Morgan' : process.env.ADMIN_NAME || 'Workspace owner',
      email,
      pass,
    ])
  ).rows
  const [w] = (
    await db.query('insert into workspaces(name,demo) values($1,$2) returning id', [
      preview ? 'Forma Studio' : process.env.WORKSPACE_NAME || 'My workspace',
      preview,
    ])
  ).rows
  await db.query("insert into members(user_id,workspace_id,role) values($1,$2,'owner')", [u.id, w.id])
  return { uid: u.id, wid: w.id }
})
async function seed(c: Ctx) {
  if (!c.demo) throw Error('Refusing to seed live workspace')
  const links: Record<string, string> = {}
  for (const channel of ['instagram', 'messenger', 'whatsapp', 'telegram', 'email', 'webchat']) {
    const cfg =
      channel === 'webchat'
        ? {
            title: 'Forma Studio',
            welcome: 'Hi there! How can we help?',
            color: '#5c4ee5',
            sites: [origin],
            side: 'right',
          }
        : {}
    const [n] = await c.q(
      "insert into connections(channel,name,account,status,config) values($1,$2,$3,'connected',$4) returning id",
      [
        channel,
        channel === 'webchat' ? 'Website chat' : 'Forma Studio',
        channel === 'email' ? 'hello@example.test' : channel === 'webchat' ? 'website' : '90001',
        cfg,
      ]
    )
    links[channel] = n.id
  }
  await c.q(
    `insert into whatsapp_templates(connection_id,provider_id,name,language,category,status,body,usable)
 values($1,'12345678','appointment_reminder','en_US','UTILITY','APPROVED','Your appointment is tomorrow. Reply here to reschedule.',true)`,
    [links.whatsapp]
  )
  const fs: Record<string, { id: string; graph: any }[]> = {}
  for (const [i, t] of templates.entries()) {
    if (validateGraph(t.graph).length) throw Error('Invalid seed template ' + t.name)
    const channel = t.graph.nodes[0].data.channel
    const active = i < 5
    const [f] = await c.q('insert into flows(name,draft,status,version) values($1,$2,$3,$4) returning id', [
      [
        'Comment to DM',
        'Website welcome',
        'Appointment requests',
        'Product recommendations',
        'Story reply follow-up',
      ][i] || t.name,
      t.graph,
      active ? 'live' : 'draft',
      active ? 1 : 0,
    ])
    if (active) {
      await c.q('insert into flow_versions(flow_id,graph,version) values($1,$2,1)', [f.id, t.graph])
      ;(fs[channel] ??= []).push({ id: f.id, graph: t.graph })
    }
  }
  const first =
    'Mia Noah Sophie Jack Olivia Ava Leo Ivy Luca Maya Aria Oliver Daniel Stella Jonah Eva Hugo Amelia Emma James Ethan Lily Rowan Kai Isla Grace Owen Max Leo Chloe Zoe Nora Ruby Sam Theo Hana Aiden Chloe Jade Henry Samira Oscar Priya Jude Lily Thomas Sofia Nico Eliza Nina Kieran Sienna'.split(
      ' '
    )
  const last =
    'Chen Davis Lee Wilson Walker Brooks Turner Carter Morgan Ellis Patel Banks Mitchell Reed Silva Gomez Woods Bell Shah Singh Klein Wright Perez Jones Ahmed Kim Allen Klein Hill Martin Taylor Thomas Lin Parker Brown Moore Baker Stone Allen Murphy Knight Flores Keller Fox Mills Scott Lane'.split(
      ' '
    )
  const channelSet = [
    'instagram',
    'whatsapp',
    'instagram',
    'messenger',
    'webchat',
    'instagram',
    'whatsapp',
    'email',
    'instagram',
    'telegram',
    'whatsapp',
    'webchat',
    'instagram',
    'messenger',
    'instagram',
    'whatsapp',
    'instagram',
    'messenger',
    'email',
    'whatsapp',
  ]
  const recent = [
    'Sofia Bennett',
    'James Wilson',
    'Mei Chen',
    'Olivia Reed',
    'Noah Carter',
    'Hannah Lee',
    'Liam Brooks',
    'Emma Davis',
    'Daniel Kim',
    'Maya Singh',
    'Julian Price',
    'Ava Fox',
  ]
  const questions = [
    'Is the linen collection back in stock?',
    'Thanks! Could I pick it up tomorrow?',
    'Do you offer international shipping?',
    'I’d love to see the new collection.',
    'Can you help me change my order?',
    'Is there a gift wrapping option?',
    'What time do you open on Saturday?',
    'Could you send me the size guide?',
    'Do you have this in sage green?',
    'How can I join the workshop?',
    'Can we book a studio visit?',
    'Is it possible to update my address?',
  ]
  const answers = [
    'We’re restocking on Friday. Would you like a reminder?',
    'Of course! Our studio is open from 10 to 6.',
    'We do. Which country are you ordering from?',
    'I’d love to help. Which pieces caught your eye?',
    'Sure. Could you share your order number?',
    'Yes. We offer recycled paper and a handwritten note.',
    'Our doors open at 10 am on Saturdays.',
    'Yes, which collection are you browsing?',
    'We have sage green, oat and charcoal.',
    'Choose the workshop option in our booking form.',
    'Of course! What day would work for you?',
    'Yes. Has your parcel shipped yet?',
  ]
  let random = 1138
  function rand() {
    random = (random * 16807) % 2147483647
    return random / 2147483647
  }
  const people: any[] = [],
    messages: any[] = [],
    runs: any[] = [],
    conversions: any[] = []
  let k = 0
  const day0 = new Date()
  day0.setUTCHours(0, 0, 0, 0)
  for (let d = 0; d < 60; d++) {
    const count =
      d < 14 ? [73, 89, 64, 48, 63, 50, 42, 60, 76, 56, 36, 46, 37, 29][d] : Math.round(22 + rand() * 36)
    for (let j = 0; j < count; j++, k++) {
      const n =
        k < recent.length
          ? recent[k]
          : first[k % first.length] + ' ' + last[(Math.floor(k / first.length) + k * 5) % last.length]
      const ch =
        k < recent.length
          ? [
              'instagram',
              'whatsapp',
              'messenger',
              'instagram',
              'webchat',
              'email',
              'instagram',
              'whatsapp',
              'instagram',
              'messenger',
              'telegram',
              'email',
            ][k]
          : channelSet[Math.floor(rand() * channelSet.length)]
      const top = k < 12
      const time = top
        ? Date.now() - (2 + k * 4) * 60000
        : day0.getTime() -
          d * 86400000 +
          rand() * (d === 0 ? Math.max(0, Date.now() - day0.getTime() - 3600000) : 85000000)
      const conv = id(),
        pid = id(),
        iid = id(),
        email = 'studio.' + (10000 + k) + '@example.test',
        score = Math.round(rand() * 92),
        consent = rand() > 0.38 ? 'granted' : 'unknown'
      const sent = !top && rand() > 0.12
      const date = new Date(time)
      const optedIn = score > 67
      people.push({
        pid,
        iid,
        conv,
        name: n,
        email,
        channel: ch,
        connection: links[ch],
        address: ch === 'email' ? email : ch === 'webchat' ? id() : String(800000000 + k),
        score,
        tag: optedIn ? 'High intent' : k % 2 ? 'Newsletter' : 'Workshop',
        stage: optedIn ? 'Customer' : k % 3 ? 'Lead' : 'Prospect',
        created: top ? new Date(time - 600000) : date,
        latest: date,
        consent,
        unread: k < 8 ? 1 : 0,
        status: k < 17 ? 'open' : 'resolved',
        reply: sent ? new Date(time + 90000) : top ? new Date(time - 420000) : null,
      })
      const question = top ? k : k % questions.length
      const add = (dir: string, body: string, delay: number) =>
        messages.push({ conv, dir, body, at: new Date(time + delay * 1000) })
      if (top) {
        add(
          'in',
          j === 0
            ? 'Hi! I saw your studio tour on Instagram. Can I ask about the new pieces?'
            : 'Hi, could I get some help?',
          -600
        )
        add(
          'out',
          j === 0
            ? 'Hi Sofia! Of course. Is there a particular piece you’re interested in?'
            : 'Absolutely. What can I help you with?',
          -420
        )
      }
      add('in', questions[question], 0)
      if (sent) {
        add('out', answers[question], 90)
        if (rand() > 0.42) {
          add('in', 'That’s helpful, thank you!', 148)
          add('out', 'You’re welcome! Have a lovely day.', 166)
        }
        const choices = fs[ch]
        if (choices && rand() > 0.08) {
          const flow = choices[Math.floor(rand() * choices.length)],
            done = rand() > 0.11
          runs.push({
            rid: id(),
            pid,
            iid,
            conv,
            flow: flow.id,
            at: date,
            channel: ch,
            node: done ? flow.graph.nodes.at(-1).id : 'start',
            status: done ? 'completed' : 'cancelled',
          })
        }
      }
      if (rand() < 0.18)
        conversions.push({
          pid,
          at: date,
          ch,
          name: optedIn ? 'Order' : 'Workshop signup',
          value: optedIn ? ((k % 9) + 1) * 15 : 0,
        })
    }
  }
  const rows = `jsonb_to_recordset($1) t(pid uuid,iid uuid,conv uuid,name text,email text,channel text,connection uuid,address text,score int,tag text,stage text,created timestamptz,latest timestamptz,consent text,unread int,status text,reply timestamptz)`
  const p = [JSON.stringify(people)]
  await c.q(
    `insert into contacts(id,name,email,source,tags,stage,score,created_at,updated_at) select pid,name,email,channel,array[tag],stage,score,created,created from ${rows}`,
    p
  )
  await c.q(
    `insert into identities(id,contact_id,connection_id,address,channel,consent,last_inbound,created_at) select iid,pid,connection,address,channel,consent,latest,created from ${rows}`,
    p
  )
  await c.q(
    `insert into consents(contact_id,identity_id,status,source,created_at) select pid,iid,consent,'Sample sign-up form',created from ${rows} where consent='granted'`,
    p
  )
  await c.q(
    `insert into conversations(id,identity_id,contact_id,status,unread,created_at,updated_at,first_reply_at) select conv,iid,pid,status,unread,created,greatest(reply,latest),reply from ${rows}`,
    p
  )
  await c.q(
    `insert into messages(conversation_id,direction,body,status,created_at) select conv,dir,body,case when dir='in' then 'received' else 'demo' end,at from jsonb_to_recordset($1) t(conv uuid,dir text,body text,at timestamptz)`,
    [JSON.stringify(messages)]
  )
  await c.q(
    `insert into flow_runs(id,flow_id,version,contact_id,identity_id,conversation_id,correlation,event,status,node_id,created_at,updated_at) select rid,flow,1,pid,iid,conv,rid::text,jsonb_build_object('type','sample','channel',channel),status,node,at,at from jsonb_to_recordset($1) t(rid uuid,flow uuid,pid uuid,iid uuid,conv uuid,status text,node text,channel text,at timestamptz)`,
    [JSON.stringify(runs)]
  )
  await c.q(
    `insert into conversions(contact_id,name,value,currency,source,created_at) select pid,name,value,'USD',ch,at from jsonb_to_recordset($1) t(pid uuid,name text,value int,ch text,at timestamptz)`,
    [JSON.stringify(conversions)]
  )
  await c.q(
    `insert into inbox_replies(title,body) values ('Opening hours','We’re open Tuesday through Saturday, 10 am to 6 pm.'),('Order tracking','Could you send your order number so I can check the shipment?')`
  )
  await seedAI(c)
  await seedCRM(c)
  await c.emit('message.received', { conversationId: people[0].conv })
  await c.emit('contact.created', { contactId: people[1].pid })
}
if (preview) {
  const [w] = (
    await pool.query(
      'select w.id from workspaces w join members m on m.workspace_id=w.id join users u on u.id=m.user_id where u.email=$1 and w.demo limit 1',
      [email]
    )
  ).rows
  if (!w) throw Error('Sample installation missing')
  await tenant(w.id, async (c) => {
    await c.q('select pg_advisory_xact_lock(4643382)')
    if (!(await c.q("select id from events where topic='demo.seeded'")).length) {
      await seed(c)
      await c.emit('demo.seeded')
    }
  })
}
console.log(owner ? 'Workspace initialized' : 'Workspace already initialized')
await pool.end()
