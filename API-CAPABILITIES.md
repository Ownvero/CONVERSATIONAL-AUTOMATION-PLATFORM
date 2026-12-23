# API capabilities

## Workspace and delivery checks

The web app sends `X-Ownvero-Workspace` and `X-Ownvero-User` after `account/me`. When present, these must match the session. A mismatch returns HTTP 409 with `sessionChanged: true`. Reload the workspace and review the current account before issuing any new action. The server still derives identity and permissions from the authenticated session or scoped key.

- `dashboard/search` returns page, ID, label (`name`), channel and a short snippet when available. Message text requires two characters. Internal notes are excluded. Percent and underscore are literal characters.
- `dashboard/overview` includes `instagram` for owner and administrator sessions on the dedicated installation. The accepted and blocked totals count distinct private replies during the requested period. Accepted requires a recorded Meta reference. Pending and uncertain counts describe the current queue. The worker indicator reads `GET /api/v1/health` and checks for a heartbeat within 90 seconds.
- For edits, send the last observed `revision` to `instagram/save` and `instagram/pause`. Send `null` for a new rule. A conflicting update returns 409. Fetch `instagram/summary` and review the saved version before resubmitting.

## Instagram with Unified Login

In the [separate installation](docs/instagram-live.md), an administrator starts `POST channels/oauth` with channel `instagram`, returns to `GET /api/v1/channels/oauth` with one-use state and selects an assigned account using `channels/select`. Meta's app callback is `GET|POST /api/v1/instagram/webhook`. The selected account subscribes to comments and messages. Extended registration adds postbacks, referrals and seen events. Live comments require separate configuration and an active broadcast.

Within `/api/v1`, `POST instagram/summary` reads the rules, subscription fields, last reported grants and activity for `connectionId` with optional `offset`. `instagram/media` lists recent posts. `instagram/save` accepts `connectionId`, `keyword`, `message`, optional `link` and `publicReply`, boolean `enabled`, `triggerType`, `matchMode`, `mediaId`, `name` and `priority`. Set `createNew` for another rule and use `ruleId` plus `revision` for updates. `instagram/pause` invalidates a revision. `instagram/studio-comments` accepts `connectionId` and boolean `enabled` to route unmatched post and reel comments. `instagram/reconcile` takes `connectionId`, `activityId` and `providerId` and requires independent matching Meta evidence before confirming a plain text message. These require an administrator. Owners create a one-use invitation via `team/invite`. The recipient posts the private invite, matching email and new password to `auth/accept`. Do not log the secret, URL or body.

---

The public application origin serves `/api/v1`. The [channel matrix](docs/channels.md#capabilities) covers inbound events, outbound formats, approval requirements and unsupported actions by provider. The [release report](RELEASE-REPORT.md) separates local tests from external validation.

## Authentication and authorization

Use `Content-Type: application/json` and POST a JSON object, including `{}` for an empty request, to `/api/v1/{domain}/{action}`. Results are domain objects or arrays. Errors include `error` and `requestId`. Responses carry `X-Request-Id`. Handle invalid requests (400), expired credentials (401), permission or origin failures (403), absent resources (404), conflicting changes (409), size limits (413), rate limits (429) and upstream failures (5xx). Check the recorded outcome before repeating a write. Endpoints have individual duplicate policies.

**Sessions & MFA** require the configured `Origin`, `X-Ownvero: 1` and same-site browser requests for console POSTs. Use `GET /api/v1/auth/config` to read the preview flag. POST `auth/login` with `email`, `password` (and `totp` or `recoveryCode` when MFA is enabled; omitting a required MFA code returns HTTP 401 with `mfaRequired: true`). The host-only HTTP-only cookie lasts 12 hours, uses SameSite=Lax and is Secure with the `__Host-ovsession` name on HTTPS. `account/me` returns the user (including `mfa_enabled` and `mfa_enrolled_at`) and workspaces. Live browser sessions support:
- `auth/mfa/setup`, `auth/mfa/enable`, `auth/mfa/disable`, `auth/mfa/recovery` — RFC 6238 TOTP enrollment (QR data URI + Base32 key) and 10 single-use hashed recovery codes.
- `auth/sessions`, `auth/revoke-session`, `auth/revoke-others` — inspect active sessions (`ref`, `workspace_name`, `user_agent`, `expires_at`, `current`) and revoke individual or all other sessions.
- `team/reset-password` (admin/owner) and `auth/reset` (public single-use 1-hour token `/#reset/<token>`, invalidating all active sessions) plus offline operator CLI `npx tsx scripts/reset-password.ts <email>`.
- `auth/switch` with a membership workspace `id`, `auth/workspace` with `name` (live owners), `auth/password` with `existing` and `next` (invalidates all sessions), and `auth/logout`.

**API keys** are workspace-specific. Create a key under **Integrations** with optional `expiresInDays` (`1..365`), select the minimum actions, store the value immediately and send it only from a private service. The database stores only a SHA-256 digest, `expires_at`, and `last_used_at`. Expired keys are rejected with HTTP 401. Rotate keys atomically via `integrations/rotate-key` (immediately revoking the previous key while preserving scopes). Each action requires both an explicit scope and the issuing member's current role. Removing membership revokes that member's workspace keys. Never expose keys in browser widgets, form URLs or query strings.

| Available key scope | Request body and behavior |
|---|---|
| `dashboard/overview` | Optional `days` of 7, 14, 30 or 90. Includes recent conversation content. |
| `contacts/list` | Optional `filters` and `offset`. Returns `rows` of up to 30 contacts and `count`. |
| `contacts/detail` | `id` of the contact. Treat the returned history as sensitive. |
| `contacts/add` | Required `name`, optional email, phone, tags, fields, source, score and stage. Returns `id`. Does not grant consent. |
| `contacts/convert` | Contact `id`, `name`, nonnegative `value`, three-letter uppercase `currency` and optional `externalId` and `attribute`. Supply a unique external ID to prevent duplicate recording. |
| `contacts/suppress` | Contact `id` and `source` evidence. Suppression applies to all linked channels and all consent purposes. |
| `campaigns/list` | `{}` for the campaign list. No launch authority. |
| `flows/list` | `{}` for the automation list. No edit or publish authority. |
| `flows/webhook` | Submit a named event to a published workflow. This can cause external effects. |

```sh
curl --fail-with-body "$APP_ORIGIN/api/v1/contacts/list" \
  -H "Authorization: Bearer $OWNVERO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"filters":{"source":"TikTok · Spring"},"offset":0}'
```

## Workflows and live data

Save a draft with `flows/save` using `name`, `draft`, and optional execution `policy` (`collisionPolicy`, `maxRunsPerContactHour`, `maxActiveRunsPerContact`, `cooldownSeconds`). Include the current `id` and `revision` for edits. Publish with `flows/publish` using `id` and `revision`. A stale revision returns 409. Publishing activates a validated snapshot. `flows/control` supports `pause`, `resume`, `cancel`, `replay`, `approve`, and `reject` (for approval-gate nodes). The [workflow reference](docs/engine.md) covers graph format, idempotency, state, cancellation, replay and a curl example.

The `flows/webhook` object accepts only the following properties.

```json
{
  "name": "order",
  "eventId": "order-73",
  "contactId": "77777777-7777-4777-8777-777777777777",
  "text": "Order received",
  "meta": {"total": 35}
}
```

Use a real workspace contact UUID and a stable upstream event ID. The server hashes the name and event ID together. Name and ID are required and each has a 250-character limit. Optional `text` is limited to 10,000 characters and `meta` to 32 KiB. An optional `identityId` must belong to the contact. Omit it for internal actions. The name supplies the trigger source. Callers cannot forge the form or post ID. Acknowledgement covers receipt, including duplicates. Inspect **Execution history** and delivery results separately.

Session clients can open `GET /api/v1/live` as an EventSource. Each `refresh` event calls for a refetch of current data. Pings recheck authorization every 20 seconds. Refetch after reconnect as events are transient. `GET /api/v1/health` returns the database and worker state without exposing workspace data.

## Provider callbacks and public forms

* Admins register the exact callback shown in **Channels**. Meta uses `/api/v1/channels/hooks/{workspaceId}/meta`, Resend uses the suffix `email` and individual callbacks use a connection ID. OAuth redirects use `GET /api/v1/channels/oauth`. See [provider setup](docs/channels.md). These endpoints have their own verification protocols.
* `channels/registry` returns the versioned provider capability registry (`2026.12.v1`) including API versions, triggers, message types, scopes, regions, grants, restrictions, rate limits, and `IMPLEMENTED` / `FIXTURE-VERIFIED` / `LIVE-VERIFIED` tiers. `channels/list` exposes canonical 6-state lifecycle badges (`disconnected`, `configured`, `awaiting_approval`, `connected`, `degraded`, `revoked`).
* An editor can use `social/create` with `form` (active form UUID), `network` and `label`. Use `social/share` with the returned `id` to retrieve `url` and PNG data URI `qr`. Pause with `social/change` using `id` and `active: false`. `social/links` includes counts. These actions use a session.
* `GET /api/v1/forms/{workspaceId}/{formId}` displays the form. Its POST validates encrypted state and server-side questions. `GET /api/v1/unsubscribe/{workspaceId}?token=…` displays a confirmation. POST processes the opt-out. Redact URLs with tickets or tokens from logs.
* Use the [generated website widget](docs/inbox.md), which has a separate visitor session. Keep console credentials out of the embedding page.

## Signed exports

A live workspace admin can add an HTTPS webhook under **Integrations**. In the same transaction as the originating event, the outbox creates a job per destination. Generic webhooks receive business events excluding `audit.*` and `outbox.*`. The JSON envelope contains `id`, `type`, `createdAt` and `data`. Event payloads vary by type and can include workspace record IDs. Authorize the destination for all such data.

1. Read `X-Ownvero-Timestamp` as Unix seconds and reject stale or implausibly future values. A five-minute tolerance is a reasonable starting point with synchronized clocks.
2. Compute `sha256=` followed by lowercase hexadecimal HMAC-SHA256 with the configured secret over the ASCII timestamp, a literal dot and the raw request body bytes. Compare with `X-Ownvero-Signature` in constant time before parsing.
3. Check `Idempotency-Key` against the event ID. Persist it with the receiving operation. Acknowledge durable acceptance with a 2xx response. Deliveries may arrive out of order. Retries use the same ID and can carry a fresh timestamp. The worker stops after five failed attempts.

## Commercial interfaces

See [version 1 exchange contracts](docs/ownvero-exchange.md) for setup, evidence, permission boundaries and recovery.

| Connection | Configuration and effect | Boundary |
|---|---|---|
| Ownvero CRM journey | Full `/api/public/hooks/{id}` URL and shared secret. On `contact.created` and `contact.changed` the worker reads the current unsuppressed profile with an email. It sends `email`, `firstName`, `lastName` and `ownveroId`. `X-Ownvero-CRM-Signature` is `sha256=` plus the hex HMAC of the raw body. The event ID is the idempotency key. | One way. Opt-outs use the separate suppression connection. Set appropriate journey restrictions and process rights requests separately. |
| Ownvero CRM analytics | Base origin, website UUID and bearer secret. POST `/api/v1/events` with an events array. Topics are `contact.created`, `campaign.sent`, `message.received`, `flow.completed` and `conversion.created`. The receiver must acknowledge the original event ID as accepted or duplicate. | Analytics only. Two-way contact, campaign and opportunity CRUD contracts remain unverified. |
| Ownvero CRM opt-outs | Separate suppression credential. POST `/api/delivery/suppress` after an authenticated email unsubscribe and a local revocation check. | One-way opt-out only. Other permission, deletion and suppression changes need separate handling. |
| Ownvero Leads and Ownvero CRM CSV | See [column mappings](docs/crm.md#file-exchange). Generic CSV supports custom column mapping and skip or update deduplication. Ownvero Leads project exports require original headers and accepted records. | Predicted addresses never become message permissions. |
| Ownvero Sign | A read key lists templates. Write permission allows an approved single-signer draft. Check status by reading the matching envelope and request metadata. | Review and signature invitations happen in Ownvero Sign. |
| Ownvero Rank | Signed project webhook with observed form submissions and linked, settled Stripe orders in GBP. | No estimates, unverified payments or synthetic referrers. |
| Ownvero Automate | Service principal, signing key and scoped CRM agent. Review returned evidence against the current digest. | The inspected connector uses test data projections. |
| Customer Service OS | Scoped bearer and existing customer UUID. Create a case with reviewed text. Check status and open or overdue commitment counts. | No automatic identity matching or copying of transcripts. |
| Business-Core | Shared design practices for jobs, access and events. Signed HTTPS exports and scoped incoming events can support an authorized receiver. | Standalone. No verified remote Business-Core adapter or shared database. |
| [Sales](docs/sales.md) | Native catalogue, inventory, appointment slots, booking, rescheduling, cancellation, pipelines, requests and reviewed Stripe Checkout links | Each settled order needs server verification. No external stock or calendar sync, automatic fulfilment or refund reconciliation. |

Contract tests use local fixtures. No live commercial tenant was used. Confirm consent, destination behavior, replay handling and erasure procedures with each counterpart before activation.

## Reports

`dashboard/funnel` calculates entry, response, score threshold and confirmation from tenant-local evidence. An active local reservation or verified live order qualifies. It includes attribution, latency and workflow bottlenecks. [Measurement definitions](PERFORMANCE-REPORT.md) distinguish operator observations and estimated costs.

Overview groups incoming messages and accepted outbound messages by day. The channel chart includes received and accepted traffic and excludes notes. Completion counts runs in the completed state. The demo includes synthetic local delivery. Use UTC database time for consistent boundaries. Retention and contact erasure affect history. Campaign conversion attribution uses the most recent eligible non-test accepted target created in the preceding 30 days. [CRM reporting](docs/crm.md#broadcasts-and-sequences) and [agent response time](docs/inbox.md) use different denominators.

## Console action index

Minimum roles are cumulative from viewer to agent, editor, admin and owner. Owner-only safeguards also apply to administrator appointments, membership edits, invitations, and workspace creation. Viewer access includes customer records and private notes. This index covers core JSON actions in addition to the `/api/v1/auth/*` routes. The nine scopes above are the complete bearer allowlist. See [action registration](src/server/api.ts) and the relevant server schema before implementing a client.

| Domain | Minimum role | Action names after the slash |
|---|---|---|
| `account` | viewer | `me` |
| `account` | admin | `audit`, `settings` |
| `ai` | viewer | `get-source`, `list`, `search` |
| `ai` | agent | `assist` |
| `ai` | editor | `agent`, `delete-agent`, `delete-source`, `generate`, `inspect`, `source` |
| `ai` | admin | `configure` |
| `campaigns` | viewer | `list`, `report` |
| `campaigns` | editor | `cancel`, `create`, `preview` |
| `campaigns` | admin | `approve` |
| `channels` | viewer | `list`, `registry` |
| `channels` | agent | `templates` |
| `channels` | admin | `check`, `connect`, `disconnect`, `feed`, `oauth`, `refresh`, `select`, `setup`, `starters`, `submit`, `subscribe`, `sync`, `videos`, `whatsapp-signup` |
| `contacts` | viewer | `detail`, `list`, `options` |
| `contacts` | agent | `add`, `convert`, `suppress`, `update` |
| `contacts` | editor | `import`, `removeSegment`, `segment` |
| `contacts` | admin | `consent`, `delete`, `export`, `link`, `merge`, `portable`, `restore`, `retention` |
| `dashboard` | viewer | `feed`, `overview`, `search` |
| `flows` | viewer | `get`, `list`, `run`, `runs`, `versions` |
| `flows` | editor | `control`, `publish`, `save`, `status`, `webhook` |
| `forms` | viewer | `link`, `list` |
| `forms` | editor | `create`, `toggle` |
| `inbox` | viewer | `list`, `mentions`, `preferences`, `report`, `thread`, `views` |
| `inbox` | agent | `availability`, `delete-reply`, `delete-view`, `reply`, `save-view`, `send`, `update` |
| `inbox` | admin | `settings`, `widget`, `widget-save` |
| `instagram` | admin | `delete`, `media`, `pause`, `reconcile`, `rules`, `save`, `studio-comments`, `summary` |
| `integrations` | viewer | `list` |
| `integrations` | admin | `add`, `check`, `handoff`, `key`, `people`, `remove`, `review`, `revoke`, `rotate-key`, `templates` |
| `ops` | admin | `list`, `reconcile`, `retry` |
| `social` | viewer | `links`, `share` |
| `social` | editor | `change`, `create` |
| `team` | viewer | `list` |
| `team` | admin | `add`, `change`, `reset-password` |
| `team` | owner | `invite` |
