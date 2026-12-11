import { type Ctx, type Action } from './core'
import { contacts } from './crm-contacts'
import { campaigns } from './crm-campaigns'
import { forms } from './crm-forms'
export { suppressContact } from './crm-contacts'
export { handleJob } from './crm-campaigns'
export { routes } from './crm-forms'

export const actions: Record<string, Action> = { ...contacts, ...campaigns, ...forms }

export async function seedCRM(c: Ctx) {
  if (!c.demo) return
  await c.q(
    `insert into segments(name,filters) values ('High intent','{"minScore":50}'),('Recently active','{"recentDays":30}') on conflict do nothing`
  )
  await c.q(`insert into crm_forms(name,description,questions,tag,threshold,consent)
 values('Workshop waitlist','Tell us what you would like to learn next.','[{"field":"interest","label":"Which session interests you?","options":[{"answer":"Getting started","points":15},{"answer":"Advanced workshop","points":50}]}]','Workshop',50,'Contact me by email about this workshop.')`)
  await c.q(
    `insert into campaigns(name,channel,connection_id,steps,filters,rate)
 select 'Workshop invitation','email',id,'[{"subject":"A workshop for you","body":"Hi {{first_name}}, would you like to join our next workshop?","delay":0}]','{}',30 from connections where workspace_id=$1 and channel='email' and status='connected' limit 1`,
    [c.wid]
  )
  await c.q(
    `insert into conversions(contact_id,name,value,currency,source) select id,'Workshop signup',0,'USD',source from contacts where workspace_id=$1 order by score desc limit 1`,
    [c.wid]
  )
}
