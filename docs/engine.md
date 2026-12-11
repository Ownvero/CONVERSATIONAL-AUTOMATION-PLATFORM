# Workflow execution

The interpreter uses PostgreSQL and runs in the worker. The API saves drafts, publishes snapshots, accepts authorized webhook events and supplies the editor with execution history. No separate scheduler or AI provider is required.

## Create and operate an automation

1. Open **Automations**, choose a template or a blank workflow, and configure a single trigger. Use a comma to separate keyword alternatives. For example, a message containing either “guide” or “tips” can enter the same path. Keyword comparison ignores case.
2. Connect steps. A **Wait for reply** can have a timeout path. Set its variable to `goal` to reference the reply as `{{goal}}`. A **Condition** needs both outcomes. An experiment needs paths A and B. Other open outputs end the path.
3. Use the local preview to send test replies, skip a delay, exercise a timeout and inspect variables. External calls, delivery, AI generation and database mutations stay disabled. The preview of a draft resolves currently published subflows. After publishing, each caller stays bound to the selected versions.
4. Review every audience, external destination and message before publishing. Publishing makes the version live and resumes runs paused by a whole-workflow pause. Restoring an earlier version copies it into the draft. Existing runs stay on their original versions.
5. In **Execution history**, search by contact name, contact ID, run ID, correlation digest, node ID or error code. Inspect the latest 100 matching executions, expand steps, or pause, resume and cancel an execution. The inbox tracks delivery outcomes. A completed path ending in a send means the outbox accepted the message. Check delivery independently.
6. To stop automated replies during operator ownership, take over in the inbox. Release ownership there before explicitly resuming a suspended execution. Whole-workflow reactivation leaves individually paused runs suspended. Timers use absolute deadlines and overdue timers run on reactivation.

### Trigger semantics

| Event | How it enters |
|---|---|
| Message, keyword, comment, story, mention or referral | The channel adapter normalizes an event and the inbox deduplicates it. A post or referral filter matches the source identifier. Keyword triggers inspect message events. |
| Contact or form | The CRM submits a change or form receipt. These events carry no verified conversation. Use them for internal updates, scoring, tagging, variables or approved HTTP calls. Edits made by the interpreter record activity without recursively starting new contact workflows. |
| Schedule | Choose a future instant and a tag. A one-shot job scans eligible contacts in pages of 100, excluding suppressed contacts. With a channel selected, it chooses one granted identity per contact by most recent inbound activity. Membership and consent are evaluated at scan time. New contacts created after the scheduled instant are excluded. Scheduled sends require email, SMS, Telegram, or an approved WhatsApp template. |
| Webhook | An editor session or appropriately scoped API key submits a named event with a stable ID. Omit the identity for internal-only actions. Supplying an identity requires that it belong to the contact. |
| Subflow | Publish the reusable workflow first, select it from a calling block and publish the caller. Return resumes the caller’s next step. To change or suspend behavior of a published caller, edit or pause that caller. Pausing a library subflow alone prevents binding new callers and leaves existing pinned references intact. |

A normal incoming message resolves all unexpired waits attached to its identity. A workflow that consumed a wait does not also start a new run for that same event. Other matching workflows can start. Avoid overlapping wait paths for the same audience. An Instagram or Facebook Page private reply uses the comment ID from the verified channel event. Sending another message requires an actual reply and the normal messaging window. The dispatcher rechecks channel restrictions, consent and human ownership before transmission.

### Variables and effects

Use `{{text}}` for the initial trigger text, `{{name}}`, `{{contact.email}}`, `{{contact.stage}}`, `{{contact.score}}`, `{{fields.city}}`, `{{meta.total}}` or a saved variable. Names start with a letter or underscore, use letters, digits and underscores, and are at most 64 characters. Paths traverse own properties only. Missing values interpolate as empty strings. Interpolation makes one pass. Conditions compare values for equality, inequality, containment, existence, numeric ordering or tag membership. No arbitrary code executes. A sticky split hashes the contact and block IDs. A non-sticky split hashes the event correlation and block ID. Retries stay on the same path. The experiment report counts recorded A and B assignments per split and version, including deliberate replays. Up to 100 split and version pairs are returned. These counts measure assignment only. Evaluate conversion separately.

- **Set**, **Update**, **Tag** and **Score** persist variables or edit approved contact fields. The interpreter snapshots contact data at entry and merges changes onto the latest locked contact. Editing a profile phone number or email never creates a delivery identity or grants consent.
- **Notify** writes an internal conversation note. **Assign** routes to a team or teammate and can request human takeover.
- **AI** stores a response, classification, structured extraction, knowledge result or qualification in a variable. For extraction, use paths such as `{{result.email}}` or `{{result.budget}}`. An explicit message step is required to send a result. Instructions are static. The gateway can stop the path for human review.
- **HTTP** accepts a fixed public HTTPS destination on port 443. GET retrieves text. POST sends a rendered UTF-8 plain text body with an idempotency key. Redirects and private destinations are blocked. Responses are limited to 32 KiB. Keep secrets out of URLs, bodies, variables and editor-visible configuration. Demo workspaces block all HTTP nodes.

## API

All routes use POST with JSON under `/api/v1/flows/`. Reads require viewer access. Writes require editor access. The shared action router enforces authentication and API key scopes. API keys can be explicitly scoped to `flows/list` and `flows/webhook`. Other workflow actions require a signed-in session.

| Path | Body | Result |
|---|---|---|
| `list`, `get` | Empty object or `id` for get | Draft, version, revision, status, counts and experiment assignments |
| `save` | `name`, `draft`, and both `id` and `revision` for edits | Updated row, or HTTP 409 for stale revisions |
| `publish` | `id`, `revision` | New immutable version and updated revision |
| `status` | `id`, `status` set to `live` or `paused` | Updated row |
| `versions`, `runs` | Workflow `id`, optional `search` and `status` for runs | Newest first |
| `run` | Execution `id` | Current variables, ordered trace and pinned graph |
| `control` | Execution `id`, `action` set to `pause`, `resume`, `cancel` or `replay` | Execution ID |
| `webhook` | `name`, `eventId`, `contactId`, optional `identityId`, `text` and `meta` | Receipt acknowledgement, including on duplicates |

A server-to-server event can use a token supplied by the workspace administrator. Reuse the order ID on retries for the same contact and identity.

```sh
curl --fail-with-body "$APP_ORIGIN/api/v1/flows/webhook" \
  -H "Authorization: Bearer $OWNVERO_API_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"order\",\"eventId\":\"order-73\",\"contactId\":\"$CONTACT_ID\",\"meta\":{\"total\":35}}"
```

Graph contracts and structural checks live in [graph.ts](../src/shared/graph.ts). Use a `nodes` array of IDs, types, positions and data plus an `edges` array of IDs, sources, targets and optional source handles. Edges use `next`, `yes` / `no`, `a` / `b`, or `reply` / `timeout`. Drafts allow unfinished configuration. Publishing rejects unreachable blocks, cycles, repeated outputs, invalid configuration, incompatible formats and dependency errors.

## Recovery and boundaries

- PostgreSQL commits each transition, its trace, its effects and its continuation together. A run lock plus a monotonically increasing ticket neutralizes stale timers, duplicated jobs and expired leases. The outbox uses a deterministic key per send. A wait becomes visible in the transaction queuing the preceding message. Further effects wait for dispatch acknowledgement.
- Interrupted worker transactions roll back. The worker reclaims expired leases and caps retries. Exhausted jobs go to the dead-letter queue. Review structured errors and the inbox before replay. A new replay uses the original graph and event with current contact data and a new ID. **Replay can repeat messages, CRM changes or external effects.** Cancellation cannot retract an action already dispatched.
- Each external POST first commits a separate reservation. An ambiguous response, crash after reservation or uncertain server failure stops the execution. Confirm the remote outcome with the destination owner before considering a replay. A reservation can be uncertain even when the network request never started. GET may retry. External AI usage cannot be rolled back if a transaction is interrupted after a provider responds.
- Each graph allows up to 250 blocks, 500 edges and 512 KiB of draft JSON. The combined caller tree is limited to eight nested levels and a budget of 500 transitions, counting both entry and exit of timers. Saved variables are limited to 512 KiB. Durations range from one second to 365 days.
- Variables, raw trigger data and stored message history can contain personal data. Contact erasure cascades to runs, receipts, steps and dispatch reservations. Contact merges cancel unfinished runs. When retention is enabled, maintenance clears original inputs, saved variables and the return stack once a terminal run exceeds the configured age. Such runs cannot be replayed. Active runs retain their state. Identifiers, timestamps, step history and contact links remain available for reporting until contact erasure.

## Verification on 11 December 2026

Run the tests from a source checkout with dependencies installed, a migrated test database and no separate worker claiming the same jobs.

```sh
node --import tsx --test test/engine.test.ts test/engine.integration.ts
node --import tsx scripts/bench-engine.ts 60
```

All 27 engine cases passed locally, with 8 unit cases and 19 PostgreSQL integration cases. The unit cases cover graph shape, published configuration, channel restrictions, topology, expression evaluation, matching, split assignment, nested preview and timeout simulation. The PostgreSQL suite exercises all 16 block kinds, tenant isolation, conflicting saves, immutability, duplicate events, concurrent contact changes, rollback, expired claims, pause and reactivation, cancellation, replay, ordered dispatch, timed waits, schedules, pinned subflows, exhausted worker retries, contact erasure, terminal-state retention, offline AI and handoff. The Instagram and Facebook journeys use local demo delivery. The HTTP recovery case injects a transport and interrupts a transaction after the simulated POST. Live providers still require verification.

The bounded benchmark used Node 24.22.3, PostgreSQL 17.12 and two available CPUs in a shared environment. It ran 8 concurrent normalized web chat events per burst across 40 conversations. Four worker loops drained each burst before the next. Each inbound event started a four-block workflow with a variable, tag and score increment. The measurement includes inbox ingestion and worker claims. It excludes setup, cleanup, browser transport, AI providers and external delivery.

| Observation | Local result |
|---|---:|
| Elapsed time | 60.25 s |
| Completed runs | 1,472 of 1,472 |
| Recorded transitions | 5,888 |
| Score increments | 1,472 |
| Throughput | 24.43 runs/s |
| 95th percentile from run creation to completion | 588 ms |
| Job retries | 0 |
| Outstanding or failed jobs | 0 |

This is a short, closed-loop workload. Capacity, long-term queue growth, provider quotas and latency under sustained external traffic require deployment-specific measurement.
