'use client'
import { useMemo, useState } from 'react'
import { ArrowRight, Check, MessageCircle, Rocket, Sparkles, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { api, Badge, Button, ErrorBox, Modal, useApp } from './kit'
import { compileGuidedAutomation, type GuidedGoal } from '../shared/guided'
import { matches } from '../shared/graph'
import { Review, DraftSummary } from './editor-review'
import { z } from 'zod'
import type { ParsedGuidedInput } from '../shared/guided'
import { channelNames, errorMessage } from './editor-parts'
import type { Flow } from './editor-state'

const goalOptions: {
  id: GuidedGoal
  title: string
  subtitle: string
  defaultChannel: ParsedGuidedInput['channel']
  defaultKeyword: string
  defaultOpening: string
}[] = [
  {
    id: 'instagram_comment_dm',
    title: 'Instagram Comment to DM',
    subtitle: 'Send an instant private DM when someone comments your keyword on a post or reel.',
    defaultChannel: 'instagram',
    defaultKeyword: 'GUIDE',
    defaultOpening: 'Thanks for commenting! What would you like help with next?',
  },
  {
    id: 'facebook_comment_dm',
    title: 'Facebook Comment to Messenger',
    subtitle: 'Privately message Page commenters and capture their request.',
    defaultChannel: 'messenger',
    defaultKeyword: 'QUOTE',
    defaultOpening: 'Thanks for reaching out! Tell us briefly what you need a quote for.',
  },
  {
    id: 'instagram_story_reply',
    title: 'Instagram Story Reply',
    subtitle: 'Reply automatically when followers respond to your Story with a keyword.',
    defaultChannel: 'instagram',
    defaultKeyword: 'LAUNCH',
    defaultOpening: 'So glad you saw the story! Want me to send you the early-access link?',
  },
  {
    id: 'keyword_dm',
    title: 'Keyword Auto-Reply',
    subtitle: 'Answer common DM questions on Instagram, WhatsApp, Messenger, Telegram, LINE or Web chat.',
    defaultChannel: 'whatsapp',
    defaultKeyword: 'pricing, cost, rates',
    defaultOpening: 'Which product or service would you like a price for?',
  },
  {
    id: 'lead_capture_dm',
    title: 'Lead Capture & Tagging',
    subtitle: 'Ask a qualifying question, save the reply to Contacts, tag and score the lead.',
    defaultChannel: 'instagram',
    defaultKeyword: 'DEMO',
    defaultOpening: 'Happy to share a walkthrough! What is the main goal for your team this quarter?',
  },
  {
    id: 'support_handoff',
    title: 'Support Triage & Handoff',
    subtitle: 'Collect the customer issue and hand the conversation cleanly to a teammate.',
    defaultChannel: 'webchat',
    defaultKeyword: 'help, support, agent',
    defaultOpening:
      'We are here to help. Please share your order number or question and our team will jump in.',
  },
]

export function GuidedAutomationModal({ close }: { close: () => void }) {
  const { go } = useApp()
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [goal, setGoal] = useState<GuidedGoal>('instagram_comment_dm')
  const [name, setName] = useState('Instagram Comment to DM')
  const [channel, setChannel] = useState<ParsedGuidedInput['channel']>('instagram')
  const [mediaId, setMediaId] = useState('')
  const [keywords, setKeywords] = useState('GUIDE')
  const [matchMode, setMatchMode] = useState<'contains' | 'exact' | 'starts' | 'intent'>('contains')
  const [sampleText, setSampleText] = useState('Please send me the GUIDE!')
  const [openingMessage, setOpeningMessage] = useState(goalOptions[0].defaultOpening)
  const [linkUrl, setLinkUrl] = useState('')
  const [askFollowUp, setAskFollowUp] = useState(true)
  const [followUpField, setFollowUpField] = useState('content_goal')
  const [followUpMessage, setFollowUpMessage] = useState(
    'Thanks for sharing. Here’s a tip for your next post. Focus on one reader and one action you want them to take.'
  )
  const [tag, setTag] = useState('Guide Lead')
  const [scoreDelta, setScoreDelta] = useState(10)
  const [handoffTeam, setHandoffTeam] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function pickGoal(g: (typeof goalOptions)[number]) {
    if (g.id === goal) return
    setGoal(g.id)
    setMediaId('')
    setLinkUrl('')
    setMatchMode('contains')
    setSampleText(g.defaultKeyword.split(',')[0])
    setFollowUpField(g.id === 'instagram_comment_dm' ? 'content_goal' : 'interest')
    setFollowUpMessage('Thanks for sharing your answer.')
    setTag(g.id === 'instagram_comment_dm' ? 'Guide Lead' : g.id === 'lead_capture_dm' ? 'Demo request' : '')
    setScoreDelta(['lead_capture_dm', 'instagram_comment_dm'].includes(g.id) ? 10 : 0)
    setName(g.title)
    setChannel(g.defaultChannel)
    setKeywords(g.defaultKeyword)
    setOpeningMessage(g.defaultOpening)
    setAskFollowUp(g.id === 'lead_capture_dm' || g.id === 'instagram_comment_dm')
    setHandoffTeam(g.id === 'support_handoff' ? 'Support' : '')
  }

  const previewMatch = useMemo(() => {
    const ev =
      goal === 'instagram_comment_dm' || goal === 'facebook_comment_dm'
        ? 'comment'
        : goal === 'instagram_story_reply'
          ? 'story'
          : 'message'
    return matches(
      { event: ev, channel, keyword: keywords, match: matchMode, source: mediaId || undefined },
      { type: ev, channel, text: sampleText, meta: { mediaId: mediaId || undefined } }
    )
  }, [goal, channel, keywords, matchMode, mediaId, sampleText])

  const { compiled, issue } = useMemo(() => {
    try {
      const compiled = compileGuidedAutomation({
        name,
        goal,
        channel,
        keywords,
        matchMode,
        mediaId,
        openingMessage,
        linkUrl,
        askFollowUp,
        followUpField: askFollowUp ? followUpField : undefined,
        followUpMessage,
        tag,
        scoreDelta,
        handoffTeam,
      })
      return { compiled, issue: compiled.issues[0]?.message }
    } catch (e) {
      return {
        compiled: undefined,
        issue: e instanceof z.ZodError ? e.issues.map((i) => i.message).join(' · ') : errorMessage(e),
      }
    }
  }, [
    name,
    goal,
    channel,
    keywords,
    matchMode,
    mediaId,
    openingMessage,
    linkUrl,
    askFollowUp,
    followUpField,
    followUpMessage,
    tag,
    scoreDelta,
    handoffTeam,
  ])

  async function finish(action: 'publish' | 'draft' | 'studio') {
    setError('')
    setBusy(true)
    try {
      if (!compiled || issue) return
      const flow = await api<Flow>('flows/save', { name: compiled.name, draft: compiled.graph })
      if (action === 'publish') {
        try {
          await api('flows/publish', { id: flow.id, revision: flow.revision })
          toast.success('Automation published')
          close()
        } catch (e) {
          toast.error('Draft saved. Check publication status in Studio. ' + errorMessage(e))
          go('automations', flow.id)
        }
      } else if (action === 'studio') {
        toast.success('Draft created — opening Visual Studio')
        go('automations', flow.id)
      } else {
        toast.success('Draft saved')
        close()
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const fixedChannel = ['instagram_comment_dm', 'facebook_comment_dm', 'instagram_story_reply'].includes(goal)

  return (
    <Modal
      wide
      open
      title="Guided automation setup"
      description="Create and publish a complete automation without opening the visual graph editor."
      onClose={() => {
        if (!busy) close()
      }}
    >
      <div className="stack">
        <div className="row" role="group" aria-label="Setup steps" style={{ gap: 8 }}>
          {[
            [1, '1. Goal & Trigger'],
            [2, '2. Message & Follow-up'],
            [3, '3. Review & Launch'],
          ].map(([num, label]) => (
            <Button
              key={num}
              aria-current={step === num ? 'step' : undefined}
              disabled={busy}
              size="sm"
              variant={step === num ? 'default' : 'outline'}
              onClick={() => setStep(num as 1 | 2 | 3)}
            >
              {label}
            </Button>
          ))}
        </div>

        {step === 1 && (
          <div className="stack">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 10,
              }}
            >
              {goalOptions.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="card stack"
                  aria-pressed={goal === g.id}
                  onClick={() => pickGoal(g)}
                  style={{
                    textAlign: 'left',
                    padding: 12,
                    borderColor: goal === g.id ? 'var(--accent, #5c4ee5)' : undefined,
                  }}
                >
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <strong>{g.title}</strong>
                    {goal === g.id && <Check size={15} />}
                  </div>
                  <small className="muted">{g.subtitle}</small>
                </button>
              ))}
            </div>
            <label className="field">
              Automation name
              <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            </label>
            {!fixedChannel && (
              <label className="field">
                Channel
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as ParsedGuidedInput['channel'])}
                >
                  {Object.entries(channelNames)
                    .filter(([k]) => !!k)
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <div className="ed-two">
              <label className="field">
                Trigger keywords (comma-separated)
                <input
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  placeholder="GUIDE, LINK"
                />
              </label>
              <label className="field">
                Match style
                <select
                  value={matchMode}
                  onChange={(e) => setMatchMode(e.target.value as ParsedGuidedInput['matchMode'])}
                >
                  <option value="contains">Contains keyword</option>
                  <option value="exact">Exact match</option>
                  <option value="starts">Starts with</option>
                  <option value="intent">Intent phrase match</option>
                </select>
              </label>
            </div>
            {(goal === 'instagram_comment_dm' || goal === 'facebook_comment_dm') && (
              <label className="field">
                Specific post or reel ID (optional — leave blank for any post)
                <input
                  value={mediaId}
                  onChange={(e) => setMediaId(e.target.value)}
                  placeholder="Any post or reel"
                />
              </label>
            )}
            <div className="card stack" style={{ padding: 12 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>Live keyword test</strong>
                <Badge tone={previewMatch ? 'green' : 'gray'}>{previewMatch ? 'Matches' : 'No match'}</Badge>
              </div>
              <input
                aria-label="Test comment or message"
                value={sampleText}
                onChange={(e) => setSampleText(e.target.value)}
                placeholder="Type a sample comment or message to test matching"
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="stack">
            <label className="field">
              Opening reply
              <textarea
                rows={3}
                maxLength={900}
                value={openingMessage}
                onChange={(e) => setOpeningMessage(e.target.value)}
              />
            </label>
            <label className="field">
              Link to share (optional HTTPS URL)
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://your-site.com/guide"
              />
            </label>
            <label className="row">
              <input
                type="checkbox"
                disabled={goal === 'lead_capture_dm'}
                checked={askFollowUp}
                onChange={(e) => setAskFollowUp(e.target.checked)}
              />
              Wait for their reply and save the answer. Send any link after they reply.
            </label>
            {askFollowUp && (
              <div className="card stack" style={{ padding: 12 }}>
                <label className="field">
                  Contact custom field name to save reply into
                  <input
                    value={followUpField}
                    onChange={(e) => setFollowUpField(e.target.value)}
                    placeholder="content_goal"
                  />
                </label>
                <label className="field">
                  Follow-up message after they reply
                  <textarea
                    rows={2}
                    value={followUpMessage}
                    onChange={(e) => setFollowUpMessage(e.target.value)}
                  />
                </label>
              </div>
            )}
            <div className="ed-two">
              <label className="field">
                Apply tag (optional)
                <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Guide Lead" />
              </label>
              <label className="field">
                Lead score boost (optional)
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={scoreDelta}
                  onChange={(e) => setScoreDelta(Number(e.target.value) || 0)}
                />
              </label>
            </div>
            <label className="field">
              Hand off to team {goal === 'support_handoff' ? '(defaults to Support)' : '(optional)'}
              <input
                value={handoffTeam}
                onChange={(e) => setHandoffTeam(e.target.value)}
                placeholder="Leave blank to keep automated"
              />
            </label>
          </div>
        )}

        {step === 3 && (
          <div className="stack">
            <div className="card stack" style={{ padding: 14 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>
                  <MessageCircle size={15} style={{ display: 'inline', marginRight: 6 }} />
                  {name || 'Untitled automation'}
                </strong>
                <Badge tone={issue ? 'red' : 'green'}>
                  {issue ? 'Review required' : `${compiled?.graph.nodes.length || 0} validated steps`}
                </Badge>
              </div>
              <small className="muted">
                {channelNames[channel] || channel} · {keywords} ({matchMode})
                {goal.endsWith('_comment_dm') && (mediaId ? ` · Post or reel ${mediaId}` : ' · All posts')}
              </small>
              {issue && <ErrorBox error={issue} />}
              {compiled && <DraftSummary graph={compiled.graph} />}
            </div>
            {compiled && !issue && (
              <Review draft={compiled.graph}>
                {(ready) => (
                  <div className="row ed-end">
                    <Button variant="outline" disabled={busy} onClick={() => finish('studio')}>
                      <Workflow size={15} /> Open in Studio
                    </Button>
                    <Button variant="outline" disabled={busy} onClick={() => finish('draft')}>
                      <Sparkles size={15} /> Save draft
                    </Button>
                    <Button disabled={busy || !ready} onClick={() => finish('publish')}>
                      <Rocket size={15} /> {busy ? 'Publishing…' : 'Publish live'}
                    </Button>
                  </div>
                )}
              </Review>
            )}
          </div>
        )}

        {error && <ErrorBox error={error} />}

        <div className="row ed-end" style={{ justifyContent: 'space-between' }}>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => (step === 1 ? close() : setStep((step - 1) as 1 | 2))}
          >
            {step === 1 ? 'Cancel' : 'Back'}
          </Button>
          <div className="row" style={{ gap: 8 }}>
            {step < 3 && (
              <Button onClick={() => setStep((step + 1) as 2 | 3)}>
                Next <ArrowRight size={15} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
