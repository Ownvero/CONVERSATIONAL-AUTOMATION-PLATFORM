# AI agents and knowledge

## First use

1. Open **Knowledge → Add source**. Start with a customer question and a complete, public answer. Upload a document or import one website page to cover longer topics. Review extracted text, remove hidden instructions and private details, then save.
2. Try a customer question under **Test retrieval**. The library shows up to four matching sources, each with its most relevant passage. An agent may have a narrower set of sources.
3. Under **AI agents → New agent**, select permitted tasks, specify any extra phrases for handoff, and choose all sources or a specific subset. An empty selection disables access to knowledge for that agent. New agents default to quoting the strongest matching passage verbatim. Test a typical question, an unrelated message and a sensitive request.
4. Choose the agent in an automation’s AI block. The result goes into a named variable. A separate message block can send it after publication. Review downstream conditions, updates and sends with care. Use **Automations → New automation → Describe it** for a draft from a short description. Include the channel, trigger keyword and quoted reply. Inspect and test the draft before publishing.
5. Inbox suggestions require a teammate to send the reply. A handoff in a workflow stops that path and requests human control when an identity is available. Staff must verify the request and approve any sensitive action through their usual process. Agents have no payment, account administration or tool execution capability.

Model calls start disabled. Local matching, simple intent and sentiment rules, extractive summaries, field extraction, lead qualification and basic draft generation remain available. Translation requires an enabled provider. Without one, the assistant asks for human review. The demo workspace blocks all model calls and remote website imports.

## Models, budget and privacy

An administrator can open **AI agents → Providers**, choose a primary and optionally a different fallback, supply each model ID and key and enable model calls. Enter a compact model ID for classification, sentiment, intent, extraction and qualification. Check model availability, capacity and data handling with the provider. A saved configuration only confirms local validation. Test the model with a non-sensitive translation in the playground.

| Provider | Adapter | Authentication |
| --- | --- | --- |
| OpenAI | [Chat Completions](https://platform.openai.com/docs/api-reference/chat/create) | Bearer token |
| Anthropic | [Messages](https://docs.anthropic.com/en/api/messages) | API key header, API version 2023-06-01 |
| Gemini | [Generate content](https://ai.google.dev/api/generate-content) | Google API key header |
| xAI | [Chat Completions](https://docs.x.ai/docs/api-reference) | Bearer token |
| Local | OpenAI-compatible Chat Completions | Optional bearer token |

For local inference, set `AI_LOCAL_URL` on the API and worker to the exact chat endpoint, for example `http://ollama:11434/v1/chat/completions` on a private container network. Use a trusted deployment endpoint and secure its network. The operator controls this address. Workspace model settings cannot redirect requests to arbitrary hosts. Redirects are disabled. The application sends one non-streaming completion with a 12-second timeout and a 256 KiB response limit. A transport or upstream failure may try one fallback. Model safety refusals and truncated replies end the model call chain. A deterministic rule, matching source or human review can take over.

The workspace limit uses tokens per calendar month in UTC. The gateway serializes reservations with a database row lock in a separate transaction. It reserves the UTF-8 byte length of both prompts plus 256 tokens of overhead and the requested maximum output before each attempt. It charges reported usage when available. Interrupted calls and missing usage retain the reservation. Certain explicit client errors release it. A worker crash or rollback of the calling workflow can leave a reservation until month end. This is a conservative application estimate. Provider-specific tokenization and charges can differ. Configure the billing cap at the provider as well. **View usage** groups monthly requests, incomplete attempts and tokens by provider, model and task.

Keys use application encryption. A blank key field preserves the saved key for the same provider. Removing a provider and saving deletes its credential. The usage ledger stores request metadata and token totals. Model input can contain current customer text, instructions and relevant excerpts. Inbox drafts and summaries may use the last 12 recent text messages, excluding notes and failed, blocked, queued or uncertain deliveries. The fallback may receive the same input. Obtain the necessary authority for this processing, check regional and retention settings, and avoid personal information in shared knowledge. Disabling models stops future calls. Workflow variables, messages and previously sent excerpts have their own retention lifecycle.

## Knowledge storage and matching

- FAQ answers accept up to 1,000 characters. Documents accept pasted text or a UTF-8 TXT, Markdown or text-based PDF file up to 2 MiB. PDF parsing runs in a bounded worker with script evaluation, image loading and external resource fetching disabled. No OCR is included. Split larger documents at 100 pages or 250,000 characters.
- A website import reads one public HTTPS HTML or plain-text response up to 1 MB. Use the direct page URL without query parameters or fragments. DNS checks and pinned connections block private destinations. Hidden elements, scripts and common navigation markup are filtered. The importer does not execute JavaScript, crawl links or refresh on a schedule. Use **Reimport** to update a page and review the replacement before saving.
- The application stores reviewed text and indexed passages. It discards the original upload after extraction. Editors can change or delete sources. Deletion removes indexed passages and selected access references. Agents configured for all sources include future additions. The agent configuration and source content used by a running workflow are the current workspace versions.
- Matching uses normalized word segments, a GIN index and overlap scoring. Direct replies require at least half the distinct non-stopwords of the query to match. Title words contribute to ranking. Lexical matches can still be misleading. Review ambiguous questions and prefer precise FAQ titles. The retrieval test intentionally exposes weaker candidates.
- Optional pgvector support uses 384-dimensional local character trigram hashes to break ties among lexical matches. There is no remote embedding service or semantic similarity guarantee. Install pgvector and run `CREATE EXTENSION vector` in the target database before migration 050 to enable the column. An existing installation can add `ALTER TABLE ai_chunks ADD COLUMN embedding vector(384)` after enabling the extension, then resave each source to populate it. The six database cases also passed on a separate PostgreSQL 17.12 instance with pgvector 0.8.0 enabled.

## API and safety boundaries

All actions use authenticated JSON POST under `/api/v1/ai/`. Each workspace uses tenant row policies and explicit workspace predicates. Shared TypeScript response types are in `src/shared/ai.ts`.

| Minimum role | Action | Payload or result |
| --- | --- | --- |
| Viewer | `list` | Agents, source metadata, provider names and current usage. Keys are excluded. |
| Viewer | `get-source`, `search` | Send an `id` for the reviewed text or a `query` for matching excerpts. |
| Agent | `assist` | Send `task` and one of `text` or `conversationId`. Optional `instructions` and `agentId`. Returns `text`, `sources`, `provider` and an optional `handoff` flag. |
| Editor | `inspect` | Use `kind: website` with `url` or `kind: document` with `name` and base64 `content`. Review before saving. |
| Editor | `source`, `delete-source` | Save `kind`, `title`, `body`, optional page `url` and optional edit `id`. Delete by `id`. |
| Editor | `agent`, `delete-agent` | Save `name`, `tasks`, optional `instructions`, `keywords`, `grounded`, `source_ids` and edit `id`. Delete by `id`. |
| Editor | `generate` | Send `prompt`. Returns a validated, unpublished graph, name and provider. |
| Admin | `configure` | Set `enabled`, `monthlyLimit` and ordered `providers` with `provider`, `model`, optional `compact` and `key`. |

Tasks include `reply`, `knowledge`, `summary`, `translate`, `sentiment`, `intent`, `classify`, `extract` and `qualify`. For custom classification use an instruction such as `Labels: Sales, Returns, Billing`. The gateway allows only the specified labels or `other`. Extracted JSON fields are limited to name, email, phone and budget with literal evidence. Qualification returns `qualified`, `unqualified` or `needs_review`. Local rules cover common phrases and selected languages. They are heuristic and can miss negation or context.

Untrusted customer and source data are separated from task guidance. The gateway checks for common prompt overrides, credentials, account actions, refund requests and human requests. Generated text has no tool access. Generated plans pass through a strict allowlist and graph validation before the editor receives them. Plans cover a trigger, reply, optional wait, tag, delay, follow-up and handoff. Complex branching and integrations need manual editing. Phrase filters cannot catch every language, encoding or deception. Human review of sensitive decisions and content remains necessary. Agent permissions limit that agent’s tasks. Members with assistant access can also run workspace defaults. Use separate workspaces for distinct confidentiality boundaries.

## Verification

Run `node --import tsx --test test/ai.test.ts test/ai.integration.ts` after migration. Eight unit tests and six real PostgreSQL tests passed locally, including PDF parsing, graph restrictions, tenant isolation, source deletion, concurrent reservations, outer rollback, provider fallback and a loopback HTTP fixture. Provider response fixtures exercise the adapters without contacting external services. Hosted model credentials, genuine local inference and live website ingestion require separate verification. The demo browser checks in `e2e/ai.spec.ts` exercise source retrieval, file review, exact replies, usage and handoff. See the release report for browser results.
