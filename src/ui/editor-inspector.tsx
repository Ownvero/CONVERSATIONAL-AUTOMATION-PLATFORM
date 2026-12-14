import { supportedTemplate } from '../shared/whatsapp'
import { useId, useRef, useState } from 'react'
import { ArrowDownRight, Copy, Plus, Trash2, X } from 'lucide-react'
import { Button, ErrorBox, useData } from './kit'
import { ports, type Block, type Data, type Graph } from '../shared/graph'
import { type Overview } from '../shared/ai'
import { channels, type Provider } from '../shared/channels'
import { BlockIcon, channelNames, events, info, operators, portName, title } from './editor-parts'
import { type Flow, type Origin, destination, entry, privateReply } from './editor-state'

type Fields = { d: Data; set: (patch: Data) => void }
type TextProps = {
  label: string
  value?: string
  change: (s: string) => void
  hint?: string
  list?: string[]
  max?: number
  multiline?: boolean
  variables?: string[]
}
function Text({ label, value = '', change, hint, list, max, multiline, variables }: TextProps) {
  const id = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const props = {
    value,
    id,
    maxLength: max,
    placeholder: hint,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(e.target.value),
  }
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea ref={area} rows={4} {...props} />
      ) : (
        <input ref={input} {...props} list={list ? id + '-options' : undefined} />
      )}
      {list && (
        <datalist id={id + '-options'}>
          {list.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      {variables && (
        <div className="ed-insert">
          <select
            aria-label={'Insert variable in ' + label}
            value=""
            onChange={(e) => {
              const field = area.current || input.current
              if (!field || !e.target.value) return
              const text = '{{' + e.target.value + '}}'
              const start = field.selectionStart ?? value.length
              change(value.slice(0, start) + text + value.slice(field.selectionEnd ?? start))
              requestAnimationFrame(() => {
                field.focus()
                field.setSelectionRange(start + text.length, start + text.length)
              })
            }}
          >
            <option value="">＋ Insert variable</option>
            {variables.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <small>
            {value.length}
            {max && ' / ' + max}
          </small>
        </div>
      )}
    </div>
  )
}
function Select({
  label,
  value = '',
  options,
  change,
}: {
  label: string
  value?: string
  options: Record<string, string>
  change: (s: string) => void
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => change(e.target.value)}>
        {!Object.hasOwn(options, value) && (
          <option disabled value={value}>
            Unavailable
          </option>
        )}
        {Object.entries(options).map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </div>
  )
}
function TimeFields({ d, set }: { d: Data; set: Fields['set'] }) {
  const [unit, setUnit] = useState([86400, 3600, 60, 1].find((v) => d.seconds % v === 0) || 1)
  return (
    <div className="ed-two">
      <label className="field">
        Duration
        <input
          type="number"
          min={1}
          max={31536000 / unit}
          value={d.seconds / unit || ''}
          onChange={(e) => set({ seconds: Number(e.target.value) * unit })}
        />
      </label>
      <Select
        label="Unit"
        value={String(unit)}
        options={{ 1: 'Seconds', 60: 'Minutes', 3600: 'Hours', 86400: 'Days' }}
        change={(s) => {
          set({ seconds: (d.seconds / unit) * Number(s) })
          setUnit(Number(s))
        }}
      />
    </div>
  )
}
function BusinessHours({ d, set }: Fields) {
  const hours = d.businessHours
  const days: number[] = hours?.days || []
  const patch = (changes: Data) => set({ businessHours: { ...hours, ...changes } })
  return (
    <>
      <label className="row">
        <input
          type="checkbox"
          checked={!!hours}
          onChange={(e) =>
            set({
              businessHours: e.target.checked
                ? {
                    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    days: [1, 2, 3, 4, 5],
                    start: '09:00',
                    end: '17:00',
                  }
                : undefined,
            })
          }
        />
        Resume during business hours
      </label>
      {hours && (
        <div className="ed-note stack">
          <Text
            label="Time zone"
            value={hours.timezone}
            hint="Europe/London"
            change={(timezone) => patch({ timezone })}
          />
          <div className="ed-two">
            <label className="field">
              Open
              <input
                type="time"
                value={hours.start || ''}
                onChange={(e) => patch({ start: e.target.value })}
              />
            </label>
            <label className="field">
              Close
              <input type="time" value={hours.end || ''} onChange={(e) => patch({ end: e.target.value })} />
            </label>
          </div>
          <div className="ed-tabs" role="group" aria-label="Opening days">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, i) => (
              <button
                type="button"
                key={day}
                aria-pressed={days.includes(i)}
                onClick={() => patch({ days: days.includes(i) ? days.filter((n) => n !== i) : [...days, i] })}
              >
                {day}
              </button>
            ))}
          </div>
          <small>
            After the delay, wait until open. An earlier closing time crosses midnight. Equal times include
            the whole day.
          </small>
        </div>
      )}
    </>
  )
}

function AdditionalTriggers({ d, set }: Fields) {
  const alternatives: Data[] = d.secondaryTriggers || []
  if (!alternatives.length && ['form', 'contact', 'schedule', 'subflow'].includes(d.event)) return null
  function patch(index: number, changes: Data) {
    set({ secondaryTriggers: alternatives.with(index, { ...alternatives[index], ...changes }) })
  }
  const choices = ['message', 'keyword', 'comment', 'story', 'mention', 'referral', 'webhook']
  return (
    <>
      {alternatives.map((rule, i) => (
        <div className="ed-note stack" key={i}>
          <div className="ed-between row">
            <strong>Or trigger {i + 2}</strong>
            <Button
              size="icon"
              variant="ghost"
              aria-label={'Remove trigger ' + (i + 2)}
              onClick={() => set({ secondaryTriggers: alternatives.toSpliced(i, 1) })}
            >
              <Trash2 size={14} />
            </Button>
          </div>
          <Select
            label="Alternative trigger"
            value={rule.event}
            options={Object.fromEntries(choices.map((event) => [event, events[event]]))}
            change={(event) => set({ secondaryTriggers: alternatives.with(i, { event }) })}
          />
          <Text
            label={rule.event === 'keyword' ? 'Keywords' : 'Keywords (optional)'}
            value={rule.keyword}
            change={(keyword) => patch(i, { keyword })}
          />
          <Select
            label="Match"
            value={rule.match || 'contains'}
            options={{
              contains: 'Contains',
              starts: 'Starts with',
              exact: 'Exact match',
              intent: 'Intent phrases',
            }}
            change={(match) => patch(i, { match })}
          />
          {['comment', 'referral', 'webhook'].includes(rule.event) && (
            <Text
              label={rule.event === 'webhook' ? 'Webhook name' : 'Source ID (optional)'}
              value={rule.source}
              change={(source) => patch(i, { source })}
            />
          )}
        </div>
      ))}
      {alternatives.length < 10 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => set({ secondaryTriggers: [...alternatives, { event: 'keyword', keyword: '' }] })}
        >
          <Plus size={14} />
          Add another trigger
        </Button>
      )}
      {!!alternatives.length && (
        <small className="muted">
          Any matching trigger starts this workflow on the selected channel. All paths must respect comment
          reply rules.
        </small>
      )}
    </>
  )
}

function TriggerFields({ d, set }: Fields) {
  const ig = ['comment', 'story', 'mention'].includes(d.event)
  const channel = channels[d.channel as Provider]
  const date = d.at && new Date(d.at)
  const at =
    date && isFinite(date.getTime())
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : ''
  return (
    <>
      <Select
        label="Start when"
        value={d.event}
        options={events}
        change={(event) => {
          const channel = ['comment', 'story', 'mention'].includes(event)
            ? 'instagram'
            : event === 'referral'
              ? 'messenger'
              : ['form', 'contact', 'subflow', 'schedule'].includes(event)
                ? ''
                : d.channel
          set({
            event,
            channel,
            keyword: undefined,
            source: undefined,
            at: undefined,
            tag: undefined,
            recurrence: undefined,
            timezone: undefined,
          })
        }}
      />
      {!['form', 'contact'].includes(d.event) && (
        <Select
          label="Channel"
          value={d.channel}
          options={
            ig
              ? d.event === 'comment'
                ? { instagram: 'Instagram', messenger: 'Facebook Page' }
                : { instagram: 'Instagram' }
              : d.event === 'referral'
                ? { messenger: 'Messenger', instagram: 'Instagram' }
                : d.event === 'schedule'
                  ? {
                      '': 'Contact actions only',
                      whatsapp: 'WhatsApp',
                      sms: 'SMS',
                      email: 'Email',
                      telegram: 'Telegram',
                    }
                  : channelNames
          }
          change={(channel) => set({ channel })}
        />
      )}
      {channel && <small className="muted">{channel.limits}</small>}
      {['message', 'keyword', 'comment', 'story', 'mention'].includes(d.event) && (
        <>
          <Text
            label={d.event === 'keyword' ? 'Keywords' : 'Keywords (optional)'}
            hint="guide, tips"
            value={d.keyword}
            change={(keyword) => set({ keyword })}
          />
          <small className="muted">Separate alternatives with commas. Matching ignores case.</small>
          <Select
            label="Match"
            value={d.match || 'contains'}
            options={{
              contains: 'Contains',
              starts: 'Starts with',
              exact: 'Exact match',
              intent: 'Intent phrases',
            }}
            change={(match) => set({ match })}
          />
        </>
      )}
      {['comment', 'form', 'referral', 'webhook'].includes(d.event) && (
        <Text
          label={
            {
              comment:
                d.channel === 'messenger' ? 'Facebook post ID (optional)' : 'Post or reel ID (optional)',
              form: 'Form ID (optional)',
              referral: 'Referral code or ad ID (optional)',
              webhook: 'Webhook name',
            }[String(d.event)] || 'Source'
          }
          value={d.source}
          change={(source) => set({ source })}
        />
      )}
      {d.event === 'webhook' && (
        <small className="muted">
          Submit a signed-in or API key request to /api/v1/flows/webhook with the matching name, eventId and
          contactId. Include identityId for messaging.
        </small>
      )}
      {d.event === 'schedule' && (
        <>
          <label className="field">
            First run
            <input
              type="datetime-local"
              value={at}
              onChange={(e) =>
                set({ at: e.target.value ? new Date(e.target.value).toISOString() : undefined })
              }
            />
          </label>
          <small className="muted">Time zone · {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
          <Select
            label="Repeat"
            value={d.recurrence || 'none'}
            options={{ none: 'Once', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }}
            change={(recurrence) => set({ recurrence })}
          />
          {d.recurrence && d.recurrence !== 'none' && (
            <small className="muted">
              Repeats at the same UTC time. Local time can change with daylight saving. A missing day uses the
              last day of the month.
            </small>
          )}
          <small className="muted">
            Select a future date. Scheduled messages require consent. WhatsApp requires an approved template.
          </small>
          <Text label="Audience tag" value={d.tag} change={(tag) => set({ tag })} />
        </>
      )}
      <AdditionalTriggers d={d} set={set} />
      {d.event === 'subflow' && (
        <small className="muted">
          After publishing, choose this automation in a Run automation block to call it from another flow.
        </small>
      )}
    </>
  )
}

function TemplateFields({ d, set, variables }: Fields & { variables: string[] }) {
  const { data, error } =
    useData<(Parameters<typeof supportedTemplate>[0] & { name: string; language: string; status: string })[]>(
      'channels/templates'
    )
  const approved = data?.filter((t) => supportedTemplate(t) && t.status === 'APPROVED') || []
  return (
    <>
      {error && <ErrorBox error={error} />}
      <Select
        label="Approved template"
        value={String(
          approved.findIndex(
            (t) => t.name === d.template?.name && t.language === d.template.language && t.body === d.text
          )
        )}
        options={{
          '-1': 'Choose a template',
          ...Object.fromEntries(approved.map((t, i) => [String(i), t.name + ' · ' + t.language])),
        }}
        change={(id) => {
          const t = approved[Number(id)]
          set({
            template: {
              name: t?.name || '',
              language: t?.language || '',
              params: Array(t?.variables || 0).fill(''),
            },
            text: t?.body || '',
          })
        }}
      />
      {data && !approved.length && (
        <small className="muted">
          Sync an approved WhatsApp text template in Channels first. Only body parameters are supported here.
        </small>
      )}
      {d.text && <p className="ed-note">{d.text}</p>}
      {d.template?.params?.map((value: string, i: number) => (
        <Text
          key={i}
          label={`Value for {{${i + 1}}}`}
          variables={variables}
          value={value}
          max={1024}
          change={(next) => set({ template: { ...d.template, params: d.template.params.with(i, next) } })}
        />
      ))}
    </>
  )
}

function MessageFields({
  d,
  set,
  variables,
  channel,
  restricted,
  editable,
}: { variables: string[]; channel: string; restricted: boolean; editable: boolean } & Fields) {
  const mode = ['buttons', 'quickReplies', 'media', 'carousel', 'template'].find((k) => d[k]) || 'text'
  const interactive = !restricted && ['instagram', 'messenger', 'telegram', 'whatsapp'].includes(channel)
  const supported = interactive || ['sms', 'email'].includes(channel)
  const meta = ['instagram', 'messenger'].includes(channel)
  const options: Record<string, string> = { text: 'Text' }
  if (supported) options.media = 'Attachment'
  if (interactive) Object.assign(options, { buttons: 'Buttons', quickReplies: 'Quick replies' })
  if (channel === 'line' && !restricted) options.quickReplies = 'Quick replies'
  if (meta && !restricted) options.carousel = 'Carousel'
  if (channel === 'whatsapp') options.template = 'WhatsApp template'
  const limit = mode === 'buttons' || channel === 'whatsapp' ? 3 : 13
  const captionless = mode === 'media' && (meta || (channel === 'whatsapp' && d.media?.type === 'audio'))
  return (
    <>
      <Select
        label="Format"
        value={mode}
        options={options}
        change={(next) => {
          const formats: Data = {
            buttons: [''],
            quickReplies: [''],
            media: { type: 'image', url: '' },
            carousel: [{ title: '', subtitle: '' }],
            template: { name: '', language: '' },
          }
          const patch: Data = {
            buttons: undefined,
            quickReplies: undefined,
            media: undefined,
            template: undefined,
            carousel: undefined,
          }
          if (next !== 'text') patch[next] = formats[next]
          if (['template', 'carousel'].includes(next) || (next === 'media' && meta)) patch.text = ''
          set(patch)
        }}
      />
      {restricted ? (
        <small className="muted">
          Send one text-only private reply, then wait for a response before following up.
        </small>
      ) : (
        !supported && (
          <small className="muted">
            This trigger supports text only. Choose a compatible channel for more formats.
          </small>
        )
      )}
      {mode === 'template' ? (
        editable ? (
          <TemplateFields d={d} set={set} variables={variables} />
        ) : (
          <p>{d.text}</p>
        )
      ) : (
        mode !== 'carousel' &&
        (!captionless || !!d.text) && (
          <Text
            label={mode === 'media' ? 'Caption' : 'Message'}
            multiline
            variables={variables}
            value={d.text}
            hint="Hi {{name}}!"
            change={(text) => set({ text })}
          />
        )
      )}
      {mode === 'media' && (
        <>
          <Select
            label="Attachment type"
            value={d.media.type}
            options={
              channel === 'instagram'
                ? { image: 'Image', audio: 'Audio', video: 'Video' }
                : { image: 'Image', audio: 'Audio', video: 'Video', file: 'File' }
            }
            change={(type) => set({ media: { ...d.media, type } })}
          />
          <Text
            label="Public HTTPS URL"
            value={d.media.url}
            hint="https://"
            change={(url) => set({ media: { ...d.media, url } })}
          />
          {captionless && <small className="muted">Use a separate text block for the caption.</small>}
        </>
      )}
      {['buttons', 'quickReplies'].includes(mode) && (
        <>
          {(d[mode] as string[]).map((s, i) => (
            <div key={i} className="ed-control-row">
              <Text
                label={'Reply ' + (i + 1)}
                value={s}
                max={20}
                change={(value) => set({ [mode]: d[mode].with(i, value) })}
              />
              <Button
                size="icon"
                variant="ghost"
                disabled={d[mode].length === 1}
                aria-label={'Remove reply ' + (i + 1)}
                onClick={() => set({ [mode]: d[mode].toSpliced(i, 1) })}
              >
                <X size={14} />
              </Button>
            </div>
          ))}
          {d[mode].length < limit && (
            <Button variant="outline" size="sm" onClick={() => set({ [mode]: [...d[mode], ''] })}>
              <Plus size={14} />
              Add reply
            </Button>
          )}
          <small className="muted">Connect a Wait for reply block to capture the selection.</small>
        </>
      )}
      {mode === 'carousel' && (
        <>
          {(d.carousel as Data[]).map((card, i) => (
            <div className="stack ed-note" key={i}>
              <div className="ed-between row">
                Card {i + 1}
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={d.carousel.length === 1}
                  aria-label={'Remove card ' + (i + 1)}
                  onClick={() => set({ carousel: d.carousel.toSpliced(i, 1) })}
                >
                  <Trash2 size={14} />
                </Button>
              </div>
              {Object.entries({
                title: 'Title',
                subtitle: 'Subtitle',
                image: 'Image URL',
                url: 'Destination URL',
              }).map(([k, label]) => (
                <Text
                  key={k}
                  value={card[k]}
                  label={label}
                  max={['title', 'subtitle'].includes(k) ? 80 : 2048}
                  change={(s) => set({ carousel: d.carousel.with(i, { ...card, [k]: s }) })}
                />
              ))}
            </div>
          ))}
          {d.carousel.length < 10 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => set({ carousel: [...d.carousel, { title: '' }] })}
            >
              <Plus size={14} />
              Add card
            </Button>
          )}
        </>
      )}
    </>
  )
}

function AssignFields({ d, set }: Fields) {
  const { data, error } = useData<{ id: string; name: string; team: string; role: string }[]>('team/list')
  return (
    <>
      {error && <ErrorBox error={error} />}
      <Text
        label="Team"
        list={[...new Set(data?.map((x) => x.team).filter(Boolean))]}
        value={d.team}
        change={(team) => set({ team })}
      />
      <Select
        label="Teammate"
        value={d.userId}
        options={{
          '': 'Unassigned',
          ...Object.fromEntries((data || []).filter((x) => x.role !== 'viewer').map((x) => [x.id, x.name])),
        }}
        change={(userId) => set({ userId })}
      />
      <label className="row">
        <input type="checkbox" checked={!!d.human} onChange={(e) => set({ human: e.target.checked })} />
        Hand over to a person
      </label>
      {d.human && (
        <small className="muted">Human takeover stops this path and suspends automated replies.</small>
      )}
    </>
  )
}
function AgentFields({ d, set }: Fields) {
  const { data, error } = useData<Overview>('ai/list')
  const agents =
    data?.agents.filter((x) => x.tasks.includes(d.task === 'retrieve' ? 'knowledge' : d.task)) || []
  return (
    <>
      {error && <ErrorBox error={error} />}
      <Select
        label="Task"
        options={{
          reply: 'Draft reply',
          classify: 'Classify',
          extract: 'Extract data',
          retrieve: 'Retrieve knowledge',
          qualify: 'Qualify lead',
        }}
        value={d.task}
        change={(task) => set({ task, agentId: '' })}
      />
      <Select
        label="Agent"
        options={{ '': 'Workspace defaults', ...Object.fromEntries(agents.map((x) => [x.id, x.name])) }}
        value={d.agentId}
        change={(agentId) => set({ agentId })}
      />
      <Text
        label="Instructions"
        value={d.instructions}
        multiline
        change={(instructions) => set({ instructions })}
      />
      <small className="muted">
        This stores a result. Use a message block with{' '}
        {'{{' + d.variable + (d.task === 'extract' ? '.name' : '') + '}}'} to send it.
      </small>
    </>
  )
}
function NestedFlows({ d, set, flowId }: Fields & { flowId: string }) {
  const { data, error } = useData<Flow[]>('flows/list')
  const eligible =
    data?.filter((f) => f.id !== flowId && f.status === 'live' && entry(f.draft)?.data.event === 'subflow') ||
    []
  return (
    <>
      {error && <ErrorBox error={error} />}
      <Select
        label="Automation"
        value={d.flowId}
        options={{ '': 'Choose a flow', ...Object.fromEntries(eligible.map((f) => [f.id, f.name])) }}
        change={(flowId) => set({ flowId })}
      />
      <small className="muted">Publish a flow with the “Called by another flow” trigger first.</small>
    </>
  )
}

export function Inspector({
  node,
  graph,
  flowId,
  patch,
  link,
  add,
  remove,
  duplicate,
  editable,
  errors,
}: {
  node: Block
  graph: Graph
  flowId: string
  patch: Fields['set']
  link: (origin: Origin, id: string) => void
  add: (origin: Origin) => void
  remove: () => void
  duplicate: () => void
  editable: boolean
  errors: string[]
}) {
  const { data: d, type } = node
  const fields = { d, set: patch }
  const variables = Array.from(
    new Set([
      'name',
      'text',
      'channel',
      'contact.email',
      'contact.phone',
      'contact.stage',
      'contact.score',
      ...graph.nodes
        .flatMap((n) =>
          n.type === 'ai' && n.data.task === 'extract' && n.data.variable
            ? ['name', 'email', 'phone', 'budget'].map((k) => n.data.variable + '.' + k)
            : [n.data.variable]
        )
        .filter(Boolean),
      ...graph.nodes.map((n) => n.data.field).filter((s) => s?.startsWith('fields.')),
    ])
  )
  return (
    <div className="stack">
      <fieldset disabled={!editable} className="stack">
        <div className="row">
          <BlockIcon kind={type} />
          <strong>{info[type][0]}</strong>
        </div>
        <Text
          label="Step name"
          hint={info[type][0]}
          max={150}
          value={d.label}
          change={(label) => patch({ label })}
        />
        {type === 'trigger' && <TriggerFields {...fields} />}
        {type === 'message' && (
          <MessageFields
            {...fields}
            editable={editable}
            restricted={privateReply(graph, node.id)}
            variables={variables}
            channel={entry(graph)?.data.channel || ''}
          />
        )}
        {type === 'condition' && (
          <>
            {d.op === 'business_hours' && (
              <small className="muted">
                Use 09:00-17:00@Europe/London for Monday to Friday, or enter a time zone alone for 9 am to 5
                pm.
              </small>
            )}
            {d.op !== 'tag' && d.op !== 'business_hours' && (
              <Text
                label="Field or variable"
                list={variables}
                value={d.field}
                hint="fields.city"
                change={(field) => patch({ field })}
              />
            )}
            <Select
              label="Condition"
              value={d.op}
              options={operators}
              change={(op) =>
                patch({
                  op,
                  field: op === 'tag' ? 'tags' : d.field,
                  ...(op === 'business_hours'
                    ? { value: '09:00-17:00@' + Intl.DateTimeFormat().resolvedOptions().timeZone }
                    : {}),
                })
              }
            />
            {d.op !== 'exists' && (
              <Text
                label={d.op === 'tag' ? 'Tag' : 'Value'}
                value={d.value}
                variables={variables}
                change={(value) => patch({ value })}
              />
            )}
          </>
        )}
        {['wait', 'delay'].includes(type) && <TimeFields {...fields} />}
        {type === 'delay' && <BusinessHours {...fields} />}
        {type === 'split' && (
          <>
            <label className="field">
              {'A · ' + d.percent + '%  /  B · ' + (100 - d.percent) + '%'}
              <input
                type="range"
                min={1}
                max={99}
                value={d.percent}
                onChange={(e) => patch({ percent: Number(e.target.value) })}
              />
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={!!d.sticky}
                onChange={(e) => patch({ sticky: e.target.checked })}
              />
              Keep contacts on the same path
            </label>
          </>
        )}
        {type === 'score' && (
          <label className="field">
            Points to add or subtract
            <input
              type="number"
              min={-1000000}
              max={1000000}
              value={d.amount}
              onChange={(e) => patch({ amount: Number(e.target.value) })}
            />
          </label>
        )}
        {type === 'tag' && (
          <>
            <Select
              label="Action"
              value={d.remove ? 'remove' : 'add'}
              options={{ add: 'Add tag', remove: 'Remove tag' }}
              change={(s) => patch({ remove: s === 'remove' })}
            />
            <Text label="Tag" value={d.tag} variables={variables} change={(tag) => patch({ tag })} />
          </>
        )}
        {type === 'update' && (
          <>
            <Text
              label="Contact field"
              value={d.field}
              list={['name', 'phone', 'email', 'stage', 'fields.city']}
              change={(field) => patch({ field })}
            />
            <small className="muted">Use fields.your_key for a custom field.</small>
          </>
        )}
        {type === 'assign' && <AssignFields {...fields} />}
        {type === 'approval' && (
          <>
            <Text
              label="Approval prompt"
              multiline
              variables={variables}
              value={d.prompt}
              hint="Describe what the reviewer should confirm"
              change={(prompt) => patch({ prompt })}
            />
            <Text
              label="Approving team (optional)"
              value={d.team}
              hint="Sales"
              change={(team) => patch({ team })}
            />
          </>
        )}
        {type === 'subflow' && <NestedFlows {...fields} flowId={flowId} />}
        {type === 'http' && (
          <>
            <Select
              label="Method"
              value={d.method}
              options={{ GET: 'GET', POST: 'POST' }}
              change={(method) => patch({ method })}
            />
            <Text label="HTTPS endpoint" value={d.url} hint="https://" change={(url) => patch({ url })} />
            <small className="muted">
              Use a public endpoint without credentials. Keep secrets and sensitive data out of the draft.
            </small>
            {d.method === 'POST' && (
              <Text
                label="Request body"
                multiline
                variables={variables}
                value={d.body}
                change={(body) => patch({ body })}
              />
            )}
          </>
        )}
        {type === 'ai' && <AgentFields {...fields} />}
        {['ai', 'notify'].includes(type) && (
          <Text
            label={type === 'ai' ? 'Input' : 'Internal note'}
            multiline
            variables={variables}
            value={d.text}
            change={(text) => patch({ text })}
          />
        )}
        {['wait', 'set', 'http', 'ai'].includes(type) && (
          <Text
            label="Save as variable"
            value={d.variable}
            hint="result"
            change={(variable) => patch({ variable })}
          />
        )}
        {['set', 'update'].includes(type) && (
          <Text label="Value" variables={variables} value={d.value} change={(value) => patch({ value })} />
        )}
        {type === 'end' && <small className="muted">This path ends here.</small>}
        {ports(node).map((port) => {
          const origin = { id: node.id, port }
          const target = destination(graph, origin)
          return (
            <div className="ed-control-row" key={port}>
              <Select
                label={portName(port, node)}
                options={{
                  '': 'End path',
                  ...Object.fromEntries(
                    graph.nodes
                      .map((n, i) => [n, i + 1] as const)
                      .filter(([n]) => n.id !== node.id && n.type !== 'trigger')
                      .map(([n, i]) => [n.id, i + '. ' + title(n)])
                  ),
                }}
                value={target}
                change={(id) => link(origin, id)}
              />
              {!target && (
                <Button
                  size="icon"
                  variant="outline"
                  title="Add a connected step"
                  aria-label={'Add step to ' + portName(port, node)}
                  onClick={() => add(origin)}
                >
                  <Plus size={16} />
                </Button>
              )}
            </div>
          )
        })}
        {errors.map((s, i) => (
          <div key={i} className="ed-warning">
            <ArrowDownRight size={14} />
            {s}
          </div>
        ))}
      </fieldset>
      {editable && type !== 'trigger' && (
        <div className="row">
          <Button variant="outline" size="sm" onClick={duplicate}>
            <Copy size={15} />
            Duplicate
          </Button>
          <Button variant="ghost" size="sm" onClick={remove}>
            <Trash2 size={15} />
            Delete
          </Button>
        </div>
      )}
    </div>
  )
}
