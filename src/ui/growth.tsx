'use client'
import { useState } from 'react'
import { ArrowUpRight, Link2, Workflow } from 'lucide-react'
import { Button, Page, useApp, useData, ErrorBox, Loading, api, ChannelIcon } from './kit'
import { Forms } from './crm-forms'
import { SocialLinks } from './social'
import { useAccess } from './crm-common'
import { templates, type AutomationTemplate } from '../shared/templates'
import './crm.css'
import './channels.css'
import './growth.css'

const sets = {
  Creators: ['guide', 'ig-brand-brief', 'ig-newsletter', 'ig-affiliate'],
  Ecommerce: ['finder', 'fb-stockist', 'wa-fit', 'messenger-ad-discount'],
  Services: ['booking', 'webchat-demo-qualifier', 'sms-appointment-confirm', 'line-salon-booking'],
  Agencies: ['tg-review', 'telegram-onboarding', 'contact-score-escalate', 'agency-approval-gate'],
}
type Preset = keyof typeof sets
export function Growth() {
  const { go, workspace, user } = useApp()
  const { edit, admin } = useAccess()
  const storageKey = 'ownvero:growth:' + workspace.id + ':' + user.id
  const [preset, setPreset] = useState<Preset>(() => {
    let value = workspace.settings?.preset
    try {
      value = localStorage.getItem(storageKey) || value
    } catch {}
    return Object.hasOwn(sets, value) ? value : 'Creators'
  })
  const [links, showLinks] = useState(false)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const report = useData<
    {
      network: string
      label: string
      views: number
      leads: number
      qualified: number
      active: boolean
      form_active: boolean
      id: string
    }[]
  >('social/links')
  async function draft(item: AutomationTemplate) {
    if (pending) return
    setPending(item.id)
    setError('')
    try {
      const result = await api('flows/save', { name: item.name, draft: item.graph })
      go('automations', result.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create a draft. Please try again.')
    } finally {
      setPending('')
    }
  }
  return (
    <Page
      title="Growth"
      description="Turn comments, campaign links and form responses into conversations."
      actions={
        <>
          <Button variant="outline" onClick={() => showLinks(true)}>
            <Link2 size={16} />
            Tracked links
          </Button>
          {edit && (
            <Button onClick={() => go('automations', 'guided')}>
              <Workflow size={16} />
              Guided automation
            </Button>
          )}
        </>
      }
    >
      <section className="card growth-plan">
        <div className="growth-actions">
          <div>
            <h2>Start a conversation</h2>
            <p className="muted">
              Choose a draft, then review the messages and connected accounts before publishing.
            </p>
          </div>
          <select
            aria-label="Workspace preset"
            value={preset}
            onChange={(e) => {
              setPreset(e.target.value as Preset)
              try {
                localStorage.setItem(storageKey, e.target.value)
              } catch {}
            }}
          >
            <option value="Creators">Creator</option>
            <option value="Ecommerce">Ecommerce</option>
            <option value="Services">Service business</option>
            <option value="Agencies">Agency</option>
          </select>
        </div>
        <ErrorBox error={error} />
        {sets[preset]
          .map((id) => templates.find((t) => t.id === id))
          .map(
            (t) =>
              t && (
                <div key={t.id} className="growth-line">
                  <ChannelIcon channel={t.graph.nodes[0].data.channel || 'webchat'} size={28} />
                  <div>
                    <h3>{t.name}</h3>
                    <p className="muted">{t.description}</p>
                  </div>
                  {edit && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!pending}
                      onClick={() => draft(t)}
                      aria-label={'Create draft for ' + t.name}
                    >
                      {pending === t.id ? 'Creating…' : 'Create draft'}
                      <ArrowUpRight size={15} />
                    </Button>
                  )}
                </div>
              )
          )}
        <div className="growth-foot">
          <Button variant="ghost" onClick={() => go('templates', preset)}>
            Browse templates
          </Button>
          {admin && (
            <Button variant="ghost" onClick={() => go('channels', 'instagram')}>
              Instagram rules
              <ArrowUpRight size={16} />
            </Button>
          )}
        </div>
      </section>
      <section className="card growth-plan">
        <div className="growth-actions">
          <div>
            <h2>Campaign links</h2>
            <p className="muted">
              Views count page loads. Leads and qualification come from submitted forms.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => showLinks(true)}>
            Manage links
          </Button>
        </div>
        {report.error && (
          <div className="growth-foot">
            <ErrorBox error={report.error} />
            <Button variant="outline" onClick={report.reload}>
              Retry
            </Button>
          </div>
        )}
        {report.loading ? (
          <Loading />
        ) : report.data?.length ? (
          <div className="fn-scroll" role="region" aria-label="Recent sources" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Channel</th>
                  <th>State</th>
                  <th>Views</th>
                  <th>Leads</th>
                  <th>Qualified</th>
                </tr>
              </thead>
              <tbody>
                {report.data.map((x) => (
                  <tr key={x.id}>
                    <td>{x.label}</td>
                    <td>{x.network}</td>
                    <td>{x.active && x.form_active ? 'Active' : 'Paused'}</td>
                    <td>{x.views}</td>
                    <td>{x.leads}</td>
                    <td>{x.qualified}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !report.error && (
            <p className="fn-note">
              Publish a signup form below, then create a tracked link for each post, reel or promotion.
            </p>
          )
        )}
      </section>
      <Forms />
      {links && (
        <SocialLinks
          initial="Instagram"
          close={() => {
            showLinks(false)
            report.reload()
          }}
        />
      )}
    </Page>
  )
}
