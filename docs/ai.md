# AI agents and knowledge

## First use

1. Open **Knowledge → Add source**. Start with a customer question and a complete, public answer. Upload a document or import one website page to cover longer topics. Review extracted text, remove hidden instructions and private details, then save.
2. Try a customer question under **Test retrieval**. The library shows up to four matching sources, each with its most relevant passage. An agent may have a narrower set of sources.
3. Under **AI agents → New agent**, select permitted tasks, specify any extra phrases for handoff, and choose all sources or a specific subset. An empty selection disables access to knowledge for that agent. New agents default to quoting the strongest matching passage verbatim. Test a typical question, an unrelated message and a sensitive request.
4. Choose the agent in an automation’s AI block. The result goes into a named variable. A separate message block can send it after publication. Review downstream conditions, updates and sends with care. Use **Automations → New automation → Describe it** for a draft from a short description. Include the channel, trigger keyword and quoted reply. Inspect and test the draft before publishing.
5. Inbox suggestions require a teammate to send the reply. A handoff in a workflow stops that path and requests human control when an identity is available. Staff must verify the request and approve any sensitive action through their usual process. Agents have no payment, account administration or tool execution capability.

Model calls start disabled. Local matching, simple intent and sentiment rules, extractive summaries, field extraction, lead qualification and basic draft generation remain available. Translation requires an enabled provider. Without one, the assistant asks for human review. The demo workspace blocks all model calls and remote website imports.

## Specialist setup and review

Use **New agent** to start with a sales adviser, lead qualifier, support specialist, booking assistant, shop assistant, retention specialist or creator concierge. Review the purpose, model instructions, allowed tasks, knowledge and escalation phrases before saving. The presets provide editable guidance and task selections. They grant no authority to send messages, access accounts, take payments or make reservations. Exact quotations bypass model instructions.

Choose **Selected channels only** to restrict the agent. The server reads the conversation identity for Inbox requests and the current identity of a workflow run for automation requests. A missing identity or an unlisted channel triggers handoff. Selecting zero channels prevents use everywhere. The unrestricted workspace assistant remains available separately to roles with assistant access.

Leave the agent's limit blank to share the workspace budget. A limit of zero disables model requests for that agent. A positive limit applies within the workspace allowance. Both limits reset monthly in UTC. Changing or deleting an agent does not release previously reserved tokens. The gateway checks the agent revision before each new provider attempt, including fallback.

- **Regression checks** in the playground lets editors save up to 25 fictional test cases per agent. Compare an exact answer or an expected handoff on a selected channel. Opening the dialog or choosing **Run again** evaluates current rules and knowledge locally. The channel preview and this suite never invoke models. They cannot measure translation or generated output quality. Test those separately with a permitted conversation and an authorized provider.
- **Inbox → Conversation assistant → Conversation insights** analyzes the newest inbound text and looks for a team promise among the last twelve eligible messages. Intent, urgency, objections, qualification, sentiment and possible commitments are rule-based suggestions. Quoted text and timestamps help reviewers check the inference. There is no proof that a promise is still outstanding. Private notes and unsuccessful sends are excluded. No profile is changed.
- **Knowledge gaps** screens the latest 100 incoming text messages for short questions with no strong lexical match across the library. Results group identical questions by channel. Unanswered means there was no later successfully dispatched message in that thread. This is a heuristic. The report skips common sensitive strings and retains no extra transcript. Write a general public FAQ from scratch after checking the example and removing any private details.
- **Knowledge → Add source → Document** can copy a product or service from the first 250 sales catalog items for review. This snapshot includes the name, duration when applicable and any description. Price and stock fields stay in Sales. Review descriptions for outdated or sensitive content, and update documents manually when the catalog changes.
- Each source edit creates a new numbered revision and reindexes the current text. Editors can load a previous version and save it as a new revision. Old versions cannot be retrieved by an agent. Deleting a source removes all of its versions and vectors. Removing text from the current version alone retains it in history. Delete the whole source if it contains personal data and address any separate retention in backups or exports. Saved regression examples have their own retention until removed or the agent is deleted.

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

## Optional semantic suggestions

For an operator-approved local server implementing OpenAI-compatible embeddings, set `AI_LOCAL_URL` to the chat endpoint ending in `/chat/completions`. In **AI agents → Providers**, enable a local route and enter its **Embedding model ID**. Leave it empty to disable semantic indexing. The server derives the sibling `/embeddings` endpoint on the same origin and uses the local route's authorization. No other provider receives these requests.

In **Knowledge**, index up to eight passages per click, then enable **Search by meaning**. Each action uses the workspace token ledger. The provider receives selected passages or the search question. The response must contain indexed arrays of 8 to 1,024 finite numbers, at most 256 KiB per batch. PostgreSQL ranks normalized vectors with a cosine comparison and returns up to four positive matches for editorial review. This path scans the indexed library. It has no large-corpus performance guarantee.

Explicit model and endpoint changes require reindexing. Editing a source removes its previous vectors. Use a version-specific model name to avoid mixing embeddings when upgrading a model behind an alias. Automatic quotations still use the lexical threshold and source permissions. Verify meaning-based results against your own corpus before relying on them.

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
| Agent | `preview`, `insights` | Preview a task on a test channel, or supply `conversationId` to inspect local evidence. |
| Editor | `save-case`, `evaluate`, `delete-case` | Save an agent ID, channel, task, prompt and exact expected result or null for handoff. Evaluate by agent ID and remove by case ID. |
| Editor | `gaps`, `catalog`, `source-history` | Review recent unmatched questions, catalog entries and source revisions. Supply `id` for history. An optional `revision` on `get-source` selects historical content for editors. |
| Editor | `index-semantic`, `semantic-search` | Index the next batch or submit `query` to the enabled local embedding route. |
| Editor | `generate` | Send `prompt`. Returns a validated, unpublished graph, name and provider. |
| Admin | `configure` | Set `enabled`, `monthlyLimit` and ordered `providers` with `provider`, `model`, optional `compact` and `key`. |

Include the current `revision` when editing an agent or a source. A missing revision on edit assumes revision 1. Include it when deleting to detect conflicting changes. The editor sends it automatically. Agent saves accept `purpose`, `channels` and `monthly_limit`. Omit the latter two on creation for unrestricted channels and the workspace budget.

Tasks include `reply`, `knowledge`, `summary`, `translate`, `sentiment`, `intent`, `classify`, `extract` and `qualify`. For custom classification use an instruction such as `Labels: Sales, Returns, Billing`. The gateway allows only the specified labels or `other`. Extracted JSON fields are limited to name, email, phone and budget with literal evidence. Qualification returns `qualified`, `unqualified` or `needs_review`. Local rules cover common phrases and selected languages. They are heuristic and can miss negation or context.

Untrusted customer and source data are separated from task guidance. The gateway checks for common prompt overrides, credentials, account actions, refund requests and human requests. Generated text has no tool access. Generated plans pass through a strict allowlist and graph validation before the editor receives them. Plans cover a trigger, reply, optional wait, tag, delay, follow-up and handoff. Complex branching and integrations need manual editing. Phrase filters cannot catch every language, encoding or deception. Human review of sensitive decisions and content remains necessary. Agent permissions limit that agent’s tasks. Members with assistant access can also run workspace defaults. Use separate workspaces for distinct confidentiality boundaries.

## Verification

Run `node --import tsx --test --test-concurrency=1 test/ai.test.ts test/ai*.integration.ts` on a dedicated migrated test database. Run `npm run test:browser -- e2e/ai.spec.ts e2e/ai-studio.spec.ts` on a separate sample installation. Tests include tenant boundaries, source restoration, stale edits, handoff, concurrent budget reservations, context privacy and loopback model adapters. Embedding fixtures test protocol and ranking mechanics. No actual model quality or commercial provider acceptance is implied.
