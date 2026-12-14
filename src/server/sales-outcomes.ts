import type { Ctx } from './core'
import { activity, lastCampaign } from './crm-contacts'

// Server-generated IDs bind conversions to the calendar booking or order.
// A user-supplied externalId from contacts/convert cannot impersonate evidence.
export async function recordOutcome(
  c: Ctx,
  evidence: 'stripe' | 'calendar',
  outcomeId: string,
  contactId: string,
  label: string,
  currency: string,
  minor: number
) {
  const touch = await lastCampaign(c, contactId)
  const name = evidence === 'calendar' ? 'Appointment booked' : 'Payment received'
  await c.q(
    `insert into conversions(id,contact_id,name,value,currency,source,evidence,campaign_id,variant)
      select $1,id,$3,$4::numeric/100,$5,source,$6,$7,$8 from contacts where id=$2`,
    [outcomeId, contactId, name, minor, currency, evidence, touch?.campaign_id, touch?.variant]
  )
  await activity(c, contactId, name, label, true)
  await c.emit('conversion.created', { id: outcomeId, contactId, evidence, campaignId: touch?.campaign_id })
}
