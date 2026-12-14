import { z } from 'zod'
import { fail, type Ctx } from './core'
import { embed, embeddingKey, type Route } from './ai-provider'
import { clean } from './ai-knowledge'
import { unsafeContent, escalation } from './ai-rules'
import type { Hit } from '../shared/ai'

async function settings(c: Ctx) {
  const [gateway] = await c.q<{ providers: Route[] }>(
    'select providers from ai_gateways where workspace_id=$1 and enabled',
    [c.wid]
  )
  const routes = gateway?.providers || []
  const route = routes.find((r) => r.provider === 'local')
  const key = embeddingKey(routes)
  if (c.demo || !key || !route) fail('Enable a local embedding model in AI agents first.')
  return { route, key }
}

// One explicit batch per action keeps the work and the spend bounded. Rows
// edited concurrently get a fresh lexical index and lose the old vectors.
export async function indexSemantic(c: Ctx, input: unknown) {
  z.strictObject({}).parse(input)
  const { route, key } = await settings(c)
  const rows = await c.q<{ source_id: string; seq: number; passage: string }>(
    `select k.source_id,k.seq,s.title||E'\\n'||k.body as passage
     from ai_chunks k join ai_sources s on (s.workspace_id,s.id)=(k.workspace_id,k.source_id)
     where k.workspace_id=$1 and k.semantic_key is distinct from $2
     order by s.updated_at desc,k.source_id,k.seq limit 8 for update of k skip locked`,
    [c.wid, key]
  )
  if (!rows.length) return { indexed: 0 }
  if (rows.some((row) => unsafeContent(row.passage)))
    fail('Review the text of these sources before embedding.')
  const vectors = await embed(
    c,
    route,
    rows.map((row) => row.passage)
  )
  await c.q(
    `update ai_chunks k set semantic_vector=v.embedding,semantic_key=$2
     from jsonb_to_recordset($3) as v(source_id uuid,seq int,embedding real[])
     where k.workspace_id=$1 and k.source_id=v.source_id and k.seq=v.seq`,
    [
      c.wid,
      key,
      JSON.stringify(rows.map(({ source_id, seq }, i) => ({ source_id, seq, embedding: vectors[i] }))),
    ]
  )
  return { indexed: rows.length }
}

// Suggestions are for editorial review only. Neither an agent's source
// permissions nor the threshold for automatic replies is relaxed by this path.
export async function semanticSearch(c: Ctx, input: unknown): Promise<Hit[]> {
  const { query } = z
    .strictObject({ query: z.string().max(2000).transform(clean).pipe(z.string().min(1).max(2000)) })
    .parse(input)
  if (escalation(query)) fail('Review the query for sensitive details before using a model.')
  const { route, key } = await settings(c)
  const [found] = await c.q('select 1 from ai_chunks where workspace_id=$1 and semantic_key=$2 limit 1', [
    c.wid,
    key,
  ])
  if (!found) fail('Index at least one passage first.')
  const [vector] = await embed(c, route, [query])
  // Both operands are normalized. The dot product is cosine similarity.
  return c.q<Hit>(
    `with ranked as (
       select distinct on (k.source_id) k.source_id,k.seq,k.body,
         (select sum(a*b) from unnest(k.semantic_vector,$3::real[]) as pair(a,b)) as score
       from ai_chunks k
       where k.workspace_id=$1 and k.semantic_key=$2 and cardinality(k.semantic_vector)=cardinality($3::real[])
       order by k.source_id,score desc,k.seq
     )
     select s.id,s.title,s.url,s.revision,r.body as excerpt
     from ranked r join ai_sources s on s.workspace_id=$1 and s.id=r.source_id
     where r.score>0 order by r.score desc,s.id limit 4`,
    [c.wid, key, vector]
  )
}
