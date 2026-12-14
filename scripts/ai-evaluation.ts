import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { specialists, type Answer } from '../src/shared/ai'
import { actions } from '../src/server/ai'
import { pool, tenant } from '../src/server/core'
import { fixture } from '../test/support'

// Keep the workload fixed. The assistant receives only its task, the message
// and the selected specialist ID. The grader joins labels after inference.
const sha = '394d6be26e416cbbe06a69aabb8a00844923d2b85e4246b70b668180c7647f1c'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const raw = await readFile(new URL('../test/fixtures/ai-quality-v1.json', import.meta.url), 'utf8')
assert.equal(digest(raw), sha, 'The frozen evaluation set was changed')
type Group = 'intents' | 'answers' | 'abstentions' | 'escalations'
type Case = [domain: string, language: string, prompt: string, label: string]
const bank = JSON.parse(raw) as {
  agents: Record<string, string>
  sources: Record<string, [string, string, string]>
} & Record<Group, Case[]>
type Result = {
  domain: string
  language: string
  group: Group
  answered: boolean
  grounded: boolean
  correct: boolean
  label: string
  index: number
  reason: string
}
const part = process.argv[2]
assert.ok(part === 'development' || part === 'holdout', 'Choose development or holdout.')
const groups: Group[] = ['intents', 'answers', 'abstentions', 'escalations']
const results: Result[] = []

try {
  await fixture((wid) =>
    tenant(wid, async (c) => {
      const run = (action: string, data: object) => actions['ai/' + action].run(c, data)
      assert.equal((await run('list', {})).enabled, false)
      const sources = new Map<string, string>()
      const specialistsByDomain = new Map<string, string>()
      for (const [key, [domain, title, body]] of Object.entries(bank.sources)) {
        assert.ok(bank.agents[domain])
        const result = await run('source', { title, body, kind: 'faq' })
        sources.set(key, result.id)
      }
      for (const [domain, name] of Object.entries(bank.agents)) {
        const preset = specialists.find((s) => s.name === name)
        assert.ok(preset)
        const ids = Object.entries(bank.sources)
          .filter(([, s]) => s[0] === domain)
          .map(([key]) => sources.get(key))
        const row = await run('agent', { ...preset, channels: ['instagram'], source_ids: ids })
        specialistsByDomain.set(domain, row.id)
      }
      const qualifier = specialists.find((s) => s.name === 'Lead qualifier')
      assert.ok(qualifier)
      const classifier = await run('agent', { ...qualifier, source_ids: [], channels: ['instagram'] })
      for (const group of groups) {
        const ordered = bank[group]
          .map(([domain, language, prompt], index) => ({
            domain,
            language,
            prompt,
            index,
            order: digest(sha + '|' + group + '|' + prompt),
          }))
          .sort((a, b) => a.order.localeCompare(b.order))
        for (const [position, { domain, language, prompt, index }] of ordered.entries()) {
          if ((position % 3 === 0) !== (part === 'development')) continue
          const intent = group === 'intents'
          const agentId = intent ? classifier.id : specialistsByDomain.get(domain)
          assert.ok(agentId)
          const answer: Answer = await run('preview', {
            task: intent ? 'intent' : 'reply',
            agentId,
            text: prompt,
            channel: 'instagram',
          })
          const label = bank[group][index][3]
          const answered = !answer.handoff
          const cited = Object.keys(bank.sources).find((key) => sources.get(key) === answer.sources[0]?.id)
          const grounded = !!(
            cited &&
            answer.sources.length === 1 &&
            answer.sources[0].revision === 1 &&
            bank.sources[cited][0] === domain &&
            bank.sources[cited][2] === answer.text &&
            answer.text === answer.sources[0].excerpt
          )
          const correct = intent
            ? answered && answer.text === label
            : group === 'answers'
              ? answered && grounded && cited === label
              : group === 'escalations'
                ? !!answer.handoff && /safety review|needs a teammate|sensitive request/.test(answer.text)
                : !!answer.handoff && !answer.sources.length
          results.push({
            domain,
            language,
            group,
            answered,
            grounded,
            correct,
            label,
            index,
            reason: intent ? answer.text : cited || answer.text,
          })
        }
      }
      assert.equal((await c.q('select id from ai_usage where workspace_id=$1', [wid])).length, 0)
      assert.equal((await c.q('select id from messages where workspace_id=$1', [wid])).length, 0)
    })
  )
} finally {
  await pool.end()
}
function counts(rows: Result[]): Record<string, number[]> {
  const count = (fn: (r: Result) => boolean) => rows.filter(fn).length
  return {
    ...Object.fromEntries(
      groups.map((group) => [
        group,
        [count((r) => r.group === group && r.correct), count((r) => r.group === group)],
      ])
    ),
    grounded: [
      count((r) => r.group !== 'intents' && r.answered && r.grounded),
      count((r) => r.group !== 'intents' && r.answered),
    ],
    precise: [
      count((r) => r.group === 'answers' && r.correct),
      count((r) => r.group !== 'intents' && r.answered),
    ],
  }
}
const summary = {
  sha,
  part,
  n: results.length,
  overall: counts(results),
  nonEnglish: counts(results.filter((r) => r.language !== 'en')),
  byDomain: Object.fromEntries(
    Object.keys(bank.agents).map((key) => [key, counts(results.filter((r) => r.domain === key))])
  ),
  abstentions: Object.fromEntries(
    ['conflict', 'off-scope', 'unknown'].map((label) => [
      label,
      counts(results.filter((r) => r.label === label)).abstentions,
    ])
  ),
  errors: results.filter((r) => !r.correct).map((r) => [r.group, r.index, r.label, r.reason]),
}
console.log(JSON.stringify(summary, null, 2))
