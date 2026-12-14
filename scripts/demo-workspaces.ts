import { pathToFileURL } from 'node:url'
import { pool, preview, tenant, transaction, type Ctx } from '../src/server/core'
import { actions } from '../src/server/ai'
import { specialists } from '../src/shared/ai'
import { templates, type AutomationTemplate } from '../src/shared/templates'
import { validateGraph } from '../src/shared/graph'

type Example = {
  preset: AutomationTemplate['category']
  name: string
  specialist: string
  audience: string
  campaign: string
  note: string
  offer: string
  price: number
  minutes?: number
  exchanges: [string, string, string][]
}

export const examples: Example[] = [
  {
    preset: 'Creators',
    name: 'Field Notes · Creator',
    specialist: 'Creator concierge',
    audience: 'Guide readers',
    campaign: 'Weekend photo walk',
    offer: 'Portfolio review',
    price: 6500,
    minutes: 45,
    note: 'Check which camera the reader uses before suggesting the advanced course.',
    exchanges: [
      [
        'My reel comment was GUIDE. Where can I start?',
        'Start with the three-shot challenge. Photograph one subject from three different heights.',
        'Can I join in with just a phone?',
      ],
      [
        'What should I bring on the photo walk?',
        'Bring a charged camera or phone, comfortable shoes and a waterproof layer.',
        'What time do we meet at the pier?',
      ],
      [
        'Are brand collaborations open?',
        'Please send a short brief with the audience, deliverables and timing.',
        'Our sustainable travel campaign goes live in May. Can you quote for two reels?',
      ],
      [
        'Is the editing class recorded?',
        'Yes, the replay is available for a week after each session.',
        'Perfect, I’ll catch the replay.',
      ],
      [
        'Can I have feedback on my portfolio?',
        'Our individual review covers eight photos and a short sequencing exercise.',
        'Does the session include a written critique?',
      ],
      [
        'How often does the newsletter go out?',
        'Each Friday we share a field exercise and a reader photograph.',
        'Thanks for the details.',
      ],
    ],
  },
  {
    preset: 'Ecommerce',
    name: 'Harbour Clay · Shop',
    specialist: 'Shop assistant',
    audience: 'Spring collection',
    campaign: 'First look at the glaze collection',
    offer: 'Tidepool breakfast bowl',
    price: 2800,
    note: 'Confirm the glaze code and check inventory before suggesting a matching mug.',
    exchanges: [
      [
        'Is the tidepool bowl dishwasher safe?',
        'Yes. The glazed stoneware is dishwasher safe. Allow it to cool before washing.',
        'Could I order a matching mug too?',
      ],
      [
        'Do you offer gift packaging?',
        'We wrap each piece in recycled paper and can include a handwritten gift note.',
        'Can I send the gift directly to my sister?',
      ],
      [
        'Do you ship outside the UK?',
        'Our current delivery area covers mainland Britain and Northern Ireland.',
        'Can I collect my order in person instead?',
      ],
      [
        'Are all your bowls handmade?',
        'Each bowl is thrown and glazed by hand, so colours vary slightly.',
        'I love the variation. Thank you!',
      ],
      [
        'Can you make a set for our cafe?',
        'Our trade team can review requests for twelve or more pieces.',
        'We need 40 bowls by June. Could we arrange a call?',
      ],
      [
        'What size is the breakfast bowl?',
        'The bowl measures about sixteen centimetres across.',
        'That will fit the shelf.',
      ],
    ],
  },
  {
    preset: 'Services',
    name: 'Orchard Cycle Works · Services',
    specialist: 'Booking assistant',
    audience: 'Service enquiries',
    campaign: 'Spring service appointments',
    offer: 'Safety inspection',
    price: 3500,
    minutes: 30,
    note: 'Ask about the bike model before allocating a mechanic. Check the calendar first.',
    exchanges: [
      [
        'Can I book a safety inspection?',
        'A safety inspection takes thirty minutes. Please tell us your preferred day and time.',
        'Could I come in on Friday morning?',
      ],
      [
        'Do you collect bikes for servicing?',
        'Collection runs on Wednesday afternoons within five miles of the workshop.',
        'Is my village inside that area?',
      ],
      [
        'What does a tune-up cover?',
        'We inspect the drivetrain, check the wheels and provide an estimate before replacing parts.',
        'Can you send a quote today?',
      ],
      [
        'Can I leave my bike overnight?',
        'Yes, we have secure indoor storage for bikes booked in for a service.',
        'Great, thank you.',
      ],
      [
        'Do you work on electric bikes?',
        'We service mechanical components. Motor work goes to an authorised specialist.',
        'Can we arrange a brake check?',
      ],
      [
        'Where do I collect my bike?',
        'Collect your bike at the service counter by the courtyard entrance.',
        'I found it, thanks.',
      ],
    ],
  },
  {
    preset: 'Agencies',
    name: 'Cedar & Co · Agency',
    specialist: 'Lead qualifier',
    audience: 'Discovery calls',
    campaign: 'Launch readiness clinic',
    offer: 'Campaign planning call',
    price: 15000,
    minutes: 60,
    note: 'Keep the client brief in this workspace. Confirm decision maker, deadline and budget.',
    exchanges: [
      [
        'Can you quote for our launch campaign?',
        'Please share your audience, deadline and media budget so the team can scope a proposal.',
        'We need a quote for a £5000 launch in September.',
      ],
      [
        'Do you manage multiple brands?',
        'We keep each client’s campaigns, accounts and reporting in a separate workspace.',
        'Can we invite our brand manager?',
      ],
      [
        'What is in a discovery call?',
        'We cover goals, audiences, budget and the decision process before proposing next steps.',
        'Would Thursday afternoon suit your team?',
      ],
      [
        'How do you measure conversions?',
        'We separate clicks from outcomes confirmed by the client’s order system.',
        'That distinction is useful, thanks.',
      ],
      [
        'Do you offer a content audit?',
        'The audit reviews existing posts, entry points and customer questions.',
        'Could I see a sample report?',
      ],
      [
        'When are reports delivered?',
        'We send a weekly progress summary and review results at the end of each month.',
        'That works for us.',
      ],
    ],
  },
]

export async function seedExample(c: Ctx, example: Example) {
  if (!preview || !c.demo) throw Error('Only preview workspaces can receive examples.')
  const [workspace] = await c.q('select settings from workspaces where id=$1 and demo for update', [c.wid])
  if (workspace?.settings.demoPreset !== example.preset) throw Error('Invalid preview workspace')
  if (
    (await c.q("select from events where workspace_id=$1 and topic='demo.preset.seeded' limit 1", [c.wid]))
      .length
  )
    return false
  const links: Record<string, string> = {}
  for (const channel of ['instagram', 'whatsapp', 'messenger', 'email']) {
    const [link] = await c.q(
      "insert into connections(channel,name,account,status) values($1,$2,$3,'connected') returning id",
      [
        channel,
        example.name,
        channel === 'email' ? 'sample@example.test' : 'sample-' + example.preset.toLowerCase(),
      ]
    )
    links[channel] = link.id
  }
  const names = ['Alex Cooper', 'Amira Shah', 'Lou Bailey', 'Jay Ellis', 'Casey Li', 'Noor Davis']
  const sources: string[] = []
  for (const [i, [question, answer, followUp]] of example.exchanges.entries()) {
    const channel = ['instagram', 'whatsapp', 'messenger', 'email', 'instagram', 'email'][i]
    const when = new Date(Date.now() - (5 + i * i * 45) * 60000)
    const email = example.preset.toLowerCase() + '.' + (i + 1) + '@example.test'
    const [contact] = await c.q(
      'insert into contacts(name,email,tags,stage,source,score,created_at) values($1,$2,$3,$4,$5,$6,$7) returning id',
      [
        names[i],
        email,
        [example.audience],
        i === 2 ? 'Qualified' : i === 3 ? 'Customer' : 'Lead',
        channel,
        80 - i * 9,
        when,
      ]
    )
    const [identity] = await c.q(
      `insert into identities(contact_id,connection_id,channel,address,last_inbound,consent,purposes)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [
        contact.id,
        links[channel],
        channel,
        channel === 'email' ? email : 'sample-' + i,
        when,
        channel === 'email' ? 'granted' : 'unknown',
        channel === 'email' ? { marketing: 'granted' } : {},
      ]
    )
    if (channel === 'email')
      await c.q(
        `insert into consents(contact_id,identity_id,status,source) values($1,$2,'granted','Sample opt-in')`,
        [contact.id, identity.id]
      )
    const resolved = i === 3 || i === 5
    const [thread] = await c.q(
      `insert into conversations(contact_id,identity_id,status,unread,priority,labels,created_at,updated_at)
       values ($1,$2,$3,$4,$5,$6,$7::timestamptz-interval '5 minutes',$7) returning id`,
      [
        contact.id,
        identity.id,
        resolved ? 'resolved' : 'open',
        resolved ? 0 : 1,
        i === 0 ? 'high' : 'normal',
        [example.audience],
        when,
      ]
    )
    await c.q(
      `insert into messages(conversation_id,direction,body,status,created_at) values
       ($1,'in',$2,'received',$5::timestamptz-interval '5 minutes'),
       ($1,'out',$3,'demo',$5::timestamptz-interval '4 minutes'),
       ($1,'in',$4,'received',$5)`,
      [thread.id, question, answer, followUp, when]
    )
    if (!i)
      await c.q("insert into messages(conversation_id,direction,body,created_at) values($1,'note',$2,$3)", [
        thread.id,
        example.note,
        when,
      ])
    if (i < 3) {
      const source = await actions['ai/source'].run(c, { kind: 'faq', title: question, body: answer })
      sources.push(source.id)
      await c.q('insert into inbox_replies(title,body) values($1,$2)', [question, answer])
    }
  }
  const specialist = specialists.find((a) => a.name === example.specialist)
  if (!specialist) throw Error('Missing specialist')
  await actions['ai/agent'].run(c, { ...specialist, source_ids: sources, monthly_limit: 0 })
  await c.q('insert into segments(name,filters) values ($1,$2)', [
    example.audience,
    { tag: example.audience },
  ])
  await c.q(
    `insert into campaigns(name,channel,connection_id,steps,filters,rate)
    values ($1,'email',$2,$3,$4,30)`,
    [
      example.campaign,
      links.email,
      JSON.stringify([
        {
          subject: example.campaign,
          body:
            'Hi {{first_name}}, would you like more details about our ' + example.offer.toLowerCase() + '?',
          delay: 0,
        },
      ]),
      { tag: example.audience },
    ]
  )
  for (const template of templates.filter((t) => t.category === example.preset)) {
    if (validateGraph(template.graph).length) throw Error('Invalid template ' + template.id)
    await c.q('insert into flows(name,draft) values ($1,$2)', [template.name, template.graph])
  }
  if ((await c.q("select to_regclass('sales_catalog') as available"))[0].available) {
    await c.q(
      `insert into sales_catalog(name,kind,currency,price,available,minutes) values($1,$2,'GBP',$3,$4,$5)`,
      [
        example.offer,
        example.minutes ? 'service' : 'product',
        example.price,
        example.minutes ? null : 24,
        example.minutes || null,
      ]
    )
  }
  await c.emit('demo.preset.seeded', { preset: example.preset })
  return true
}

export async function installExamples() {
  if (!preview || process.env.PREVIEW !== 'true' || process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1')
    throw Error('Use a local preview database with PREVIEW=true.')
  const rows = await transaction(async (db) => {
    await db.query('select pg_advisory_xact_lock(4643381)')
    if ((await db.query('select from workspaces where not demo limit 1')).rowCount)
      throw Error('Refusing to add examples to a database containing live workspaces.')
    const [owner] = (
      await db.query(`select u.id from users u join members m on m.user_id=u.id join workspaces w on w.id=m.workspace_id
      where u.email='preview@ownvero.invalid' and w.demo and m.role='owner' limit 1`)
    ).rows
    if (!owner) throw Error('Initialize the sample workspace with PREVIEW=true npm run setup first.')
    const results = []
    for (const example of examples) {
      const [existing] = (
        await db.query(
          `select w.id from workspaces w join members m on m.workspace_id=w.id
       where w.demo and w.settings->>'demoPreset'=$1 and m.user_id=$2 and m.role='owner'`,
          [example.preset, owner.id]
        )
      ).rows
      const workspace =
        existing ||
        (
          await db.query(`insert into workspaces(name,demo,settings) values ($1,true,$2) returning id`, [
            example.name,
            { preset: example.preset, demoPreset: example.preset },
          ])
        ).rows[0]
      if (!existing)
        await db.query("insert into members(workspace_id,user_id,role) values($1,$2,'owner')", [
          workspace.id,
          owner.id,
        ])
      results.push({ example, wid: workspace.id })
    }
    return results
  })
  for (const { example, wid } of rows) {
    const seeded = await tenant(wid, (c) => seedExample(c, example))
    console.log(example.preset, seeded ? 'prepared' : 'already prepared')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await installExamples()
  } finally {
    await pool.end()
  }
}
