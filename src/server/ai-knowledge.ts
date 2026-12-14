import { Worker } from 'node:worker_threads'
import { Parser } from 'htmlparser2'
import type { Ctx } from './core'
import { fail } from './core'
import { safeFetch, secureURL } from './safe'
import type { Hit } from '../shared/ai'

export const maxSource = 250000
const fileLimit = 2 * 1024 * 1024
const invalidFile = 'Choose an unencrypted PDF with selectable text, or a UTF-8 text or Markdown file.'
const overSize = 'Split this document into parts of at most 100 pages and 250,000 characters each.'

export function clean(text: string) {
  return text
    .normalize('NFKC')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim()
}

function readPdf(bytes: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ai-pdf.mjs', import.meta.url), {
      workerData: new Uint8Array(bytes),
      resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 20 },
      execArgv: [],
      env: {},
    })
    const timer = setTimeout(() => stop(), 8000)
    function stop(result?: { text?: string; sizeError?: boolean }) {
      clearTimeout(timer)
      void worker.terminate()
      if (result?.text) resolve(result.text)
      else reject(new Error(result?.sizeError ? overSize : invalidFile))
    }
    worker.once('message', stop)
    worker.once('error', () => stop())
    worker.once('exit', () => stop())
  })
}

export async function parseFile(name: string, content: string) {
  if (!/\.(pdf|txt|md|markdown)$/i.test(name) || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) fail(invalidFile)
  const bytes = Buffer.from(content, 'base64')
  if (!bytes.length || bytes.length > fileLimit) fail('Choose a file up to 2 MiB.')
  let body = ''
  if (/\.pdf$/i.test(name)) {
    if (bytes.toString('ascii', 0, 5) !== '%PDF-') fail(invalidFile)
    try {
      body = await readPdf(bytes)
    } catch (err) {
      fail(err instanceof Error && err.message === overSize ? overSize : invalidFile)
    }
  } else {
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      fail(invalidFile)
    }
    if (body.includes('\x00')) fail(invalidFile)
  }
  body = clean(body)
  if (!body) fail('No readable text found. Try a different file.')
  if (body.length > maxSource) fail(overSize)
  return { title: name.replace(/\.[^.]+$/, '').slice(0, 160), body }
}

const excluded = new Set([
  'script',
  'style',
  'link',
  'noscript',
  'svg',
  'template',
  'iframe',
  'form',
  'input',
  'nav',
  'footer',
  'object',
  'embed',
  'button',
  'canvas',
  'video',
  'audio',
  'dialog',
  'aside',
])
const boundary = new Set([
  'p',
  'article',
  'section',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'td',
  'div',
  'tr',
  'blockquote',
])

export function pageText(html: string) {
  let title = ''
  const content: string[] = []
  let depth = 0,
    blocked = 0,
    heading = 0
  const parser = new Parser(
    {
      onopentag(tag, attrs) {
        depth++
        if (blocked) return
        if (tag === 'title') heading = depth
        if (
          excluded.has(tag) ||
          Object.hasOwn(attrs, 'hidden') ||
          attrs['aria-hidden'] === 'true' ||
          /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\s|;|$))/i.test(attrs.style || '')
        )
          blocked = depth
        else if (boundary.has(tag)) content.push('\n')
      },
      ontext(text) {
        if (blocked) return
        if (heading) title += text
        else content.push(text.replace(/\s+/g, ' '))
      },
      onclosetag(tag) {
        if (heading === depth) heading = 0
        if (blocked === depth) blocked = 0
        if (boundary.has(tag) && !blocked) content.push('\n')
        depth--
      },
    },
    { decodeEntities: true }
  )
  parser.end(html)
  return {
    title: clean(title).slice(0, 160),
    body: clean(
      content
        .join('')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n')
    ),
  }
}

export function pageUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return fail('Enter a public HTTPS page URL.')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port)
    fail('Use the public HTTPS URL without credentials, parameters or fragments.')
  return secureURL(url.href).href
}

export async function inspectPage(c: Ctx, value: string) {
  if (c.demo) fail('Website imports are disabled in the demo workspace.')
  const url = pageUrl(value)
  let page
  try {
    page = await safeFetch(url, {
      limit: 1_000_000,
      timeout: 8000,
      headers: { accept: 'text/html, text/plain' },
    })
  } catch {
    return fail('The page could not be fetched. Check that it is publicly accessible.')
  }
  const type = String(page.headers['content-type'] || '')
    .toLowerCase()
    .split(';')[0]
    .trim()
  if (page.status !== 200 || !['text/html', 'text/plain'].includes(type))
    fail('Use a direct link to a public HTML or text page. Redirects are disabled.')
  const { title, body } = type === 'text/html' ? pageText(page.body) : { title: '', body: clean(page.body) }
  if (!body) fail('No text found on this page. Paste the content into a document instead.')
  if (body.length > maxSource) fail(overSize)
  return { title: title || new URL(url).hostname, body, url }
}

const stopWords = new Set(
  (
    'the a an this that for to how do i and please is my your what are of does can you when where which could would should will our we it there have has he she me us them about on in from or with any want need like tell more ' +
    'hello hi thanks thank hey ok yes no was were did if get am be by at they some out let know ' +
    'de le les une la un des est je il y a nous comment que ma mon vous votre et pour en où ' +
    'el la las los de en con es su una un como cual quiero por para del que mi ' +
    'der die das von fur wie ich sie und was wo sind ist'
  ).split(' ')
)
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
export function terms(text: string) {
  const result = new Set<string>()
  const words = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}+/gu, '')
  for (const s of segmenter.segment(words)) {
    if (!s.isWordLike || s.segment.length > 72 || stopWords.has(s.segment)) continue
    const word =
      s.segment.length > 4 && /^[a-z]+[^siu]s$/.test(s.segment) ? s.segment.slice(0, -1) : s.segment
    result.add(word)
    if (result.size >= 256) break
  }
  return Array.from(result)
}

// A reproducible local lexical vector. Hashed trigrams improve ranking for
// inflections without sending indexed text or search terms to an AI service.
export function lexicalVector(words: string[]) {
  const values = new Array<number>(384).fill(0)
  for (const word of words) {
    const chars = '^' + word + '$'
    for (let i = 0; i + 2 < chars.length; i++) {
      let hash = 2166136261
      for (let j = i; j < i + 3; j++) hash = Math.imul(hash ^ chars.charCodeAt(j), 16777619)
      values[(hash >>> 1) % 384] += hash & 1 ? -1 : 1
    }
  }
  if (!values.some(Boolean)) values[0] = 1
  return JSON.stringify(values)
}

export function splitText(body: string) {
  const segments: string[] = []
  for (let i = 0; i < body.length;) {
    let end = Math.min(i + 1000, body.length)
    if (end < body.length) {
      const newline = body.lastIndexOf('\n', end)
      const space = body.lastIndexOf(' ', end)
      if (newline >= i + 625) end = newline
      else if (space >= i + 625) end = space
      if (/[\ud800-\udbff]/.test(body[end - 1])) end--
    }
    const chunk = body.slice(i, end).trim()
    if (chunk) segments.push(chunk)
    i = end
  }
  return segments
}

export async function vectorAvailable(c: Ctx) {
  const [row] = await c.q(`select exists(select 1 from pg_attribute where attrelid='ai_chunks'::regclass
    and attname='embedding' and not attisdropped) as active`)
  return Boolean(row?.active)
}

export async function indexSource(c: Ctx, id: string, title: string, body: string) {
  const vector = await vectorAvailable(c)
  const chunks = splitText(body).map((part, seq) => {
    const words = terms(title + ' ' + part)
    return { seq, body: part, words, embedding: vector ? lexicalVector(words) : null }
  })
  await c.q('delete from ai_chunks where workspace_id=$1 and source_id=$2', [c.wid, id])
  await c.q(
    `insert into ai_chunks(workspace_id,source_id,seq,body,terms${vector ? ',embedding' : ''})
    select $1,$2,seq,body,words${vector ? ',embedding::vector' : ''} from
    jsonb_to_recordset($3::jsonb) as chunk(seq int,body text,words text[],embedding text)`,
    [c.wid, id, JSON.stringify(chunks)]
  )
}

type Lookup = { sources: Hit[]; conflict: boolean }

export async function retrieve(c: Ctx, query: string, ids: string[] | null, strict = false): Promise<Hit[]> {
  return (await lookupKnowledge(c, query, ids, strict)).sources
}

export async function lookupKnowledge(
  c: Ctx,
  query: string,
  ids: string[] | null,
  strict: boolean
): Promise<Lookup> {
  const words = terms(query.slice(0, 2000)).slice(0, 24)
  if (!words.length || ids?.length === 0) return { sources: [], conflict: false }
  const vector = await vectorAvailable(c)
  const args: unknown[] = [c.wid, words, ids]
  if (vector) args.push(lexicalVector(words))
  // Check all approved FAQ siblings, including ones outside the four displayed
  // results. UUID order and optional trigram scores cannot arbitrate policy.
  const conflict = strict
    ? `b.kind='faq' and exists (
    select 1 from ai_sources other where other.workspace_id=$1 and other.kind='faq'
      and other.id<>b.id and ($3::uuid[] is null or other.id=any($3::uuid[]))
      and trim(regexp_replace(lower(other.title),'[[:space:][:punct:]]+',' ','g'))
       = trim(regexp_replace(lower(b.title),'[[:space:][:punct:]]+',' ','g'))
      and other.body<>b.excerpt
  )`
    : 'false'
  const hits = await c.q<Hit & { matches: number; kind: string; conflict: boolean }>(
    `
    with scored as (
      select s.id, s.title, s.url, s.revision, s.kind, k.seq, k.body as excerpt,
        cardinality(array(select unnest(k.terms) intersect select unnest($2::text[]))) as matches,
        ${vector ? 'coalesce(1-(k.embedding <=> $4::vector),0)' : '0::real'} as similarity
      from ai_chunks k join ai_sources s on s.id=k.source_id and s.workspace_id=k.workspace_id
      where k.workspace_id=$1 and k.terms && $2::text[] and ($3::uuid[] is null or k.source_id=any($3::uuid[]))
    ), best as (
      select distinct on (id) * from scored order by id, matches desc, similarity desc, seq
    )
    select b.*, ${conflict} as conflict from (
      select * from best order by matches desc, kind='faq' desc, similarity desc, id limit 4
    ) b order by matches desc, kind='faq' desc, similarity desc, id`,
    args
  )
  const accepted = hits.filter((row) => !strict || row.matches >= Math.max(1, Math.ceil(words.length * 0.5)))
  if (strict && accepted[0]?.conflict) return { sources: [], conflict: true }
  return {
    // An unrelated, lower-ranking FAQ conflict must not enter a model prompt.
    sources: accepted
      .filter((row) => !row.conflict)
      .map(({ id, title, url, revision, excerpt }) => ({ id, title, url, revision, excerpt })),
    conflict: false,
  }
}
