# Feature parity and release gates

**Historical checkpoint.** See the [current status](RELEASE-STATUS.md), [current capability matrix](FEATURE-COMPLETION-MATRIX.md) and [measured results](FINAL-BUILD-REPORT.md) for `dev/ownvero-v1`. Dates, verification and open items below describe earlier builds.

## 14 December 2026 · V1 completion candidate (`dev/v1-completion`)

Requirement status taxonomy: **VERIFIED** (implemented and verified locally with PostgreSQL 17 / unit / Chromium regression checks), **PARTIAL** (implemented locally with remaining bounded gaps), **BLOCKED** (requires external live provider credentials, partner approval, or native target hardware), **NOT APPLICABLE**.

Provider capability verification taxonomy: **IMPLEMENTED** (adapter/policy/UI code present), **FIXTURE-VERIFIED** (verified with signed/protocol fixtures and real PostgreSQL), **LIVE-VERIFIED** (verified end-to-end against real external provider accounts and consenting recipients — none fabricated or claimed here).

| Area | V1 Requirement | Requirement Status | Capability Verification Tier | Evidence & Honest Boundary |
|---|---|---|---|---|
| **Channel Registry & Lifecycle** | Versioned provider capability registry (`2026.12.v1`), API versions, triggers, message types, scopes, regions, grants, restrictions, rate limits, 6 lifecycle states (`disconnected`, `configured`, `awaiting_approval`, `connected`, `degraded`, `revoked`) | VERIFIED | IMPLEMENTED / FIXTURE-VERIFIED | `src/shared/channel-registry.ts`, `channels/registry`, `channels/list` lifecycle state, `Compare capabilities` UI, `test/v1-channels.test.ts`, `test/v1-channels.integration.ts`. |
| **Instagram** | Professional account selection, multiple concurrent rules, post/reel specificity, keyword & deterministic intent matching, comment-to-DM, permitted public reply, story replies & mentions, starters, Click-to-Ad referrals, Live/follower entitlement gates, human takeover | VERIFIED (local) / BLOCKED (live) | FIXTURE-VERIFIED (not LIVE-VERIFIED) | `migrations/110_v1_channels_engine_crm.sql`, `src/server/instagram.ts`, `src/server/channels.events.ts`, `test/instagram.integration.ts`, `test/v1-channels.integration.ts`. Live comments gated on `INSTAGRAM_LIVE_COMMENTS_ENTITLED=true`; live Meta gate E01 open. |
| **Facebook Messenger** | Page onboarding, comments, referrals, Click-to-Ad entry points, keywords, buttons, templates, private reply, receipts, media | VERIFIED (local) / BLOCKED (live) | FIXTURE-VERIFIED (not LIVE-VERIFIED) | `src/server/channels.events.ts`, `test/social.test.ts`, `e2e/editor.spec.ts`. Live Meta Page gate E01 open. |
| **WhatsApp** | Cloud API onboarding, gated Embedded Signup (`WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID`), parameterized templates (`{{1}}..{{n}}`) with examples & approval sync, media, interactive replies, opt-in/out, 24h windows, delivery receipts | VERIFIED (local) / BLOCKED (live) | FIXTURE-VERIFIED (not LIVE-VERIFIED) | `src/server/channels.adapters.ts`, `src/server/deliveries.ts`, `test/v1-channels.test.ts`, `test/v1-channels.integration.ts`. Live WABA gate E01 open. |
| **TikTok** | Login Kit, video discovery & attribution + gated official Business Messaging v1.3 inbound/outbound contract enforcing geographic (EEA/UK/CH/US), business account, and partner approval restrictions | VERIFIED (contract) / BLOCKED (live) | IMPLEMENTED / FIXTURE-VERIFIED (not LIVE-VERIFIED) | `src/server/channels.tiktok.ts`, `checkTikTokMessagingEligibility()`. Live messaging stays disabled without `TIKTOK_BUSINESS_MESSAGING_APPROVED=true` and live partner verification (D02/E02). |
| **Telegram, LINE, Viber, Email, SMS** | Webhooks, auth/signatures, inbound normalization, media, receipts, opt-out, rate limits | VERIFIED (local) / BLOCKED (live) | FIXTURE-VERIFIED (not LIVE-VERIFIED) | `test/channels.test.ts`, `test/channels.integration.ts`, `test/social.test.ts`, `test/social.integration.ts`. Live provider gate E03 open. |
| **Website Chat** | Origin allowlist, branded embed, encrypted visitor ticket, agent attachments, internal note isolation | VERIFIED | FIXTURE-VERIFIED / BROWSER-VERIFIED | `test/inbox.integration.ts`, `test/inbox.browser.ts`, `e2e/inbox.spec.ts`. |
| **Automation Studio & Guided Mode** | Visual React Flow builder (17 block kinds incl. `approval`, unresolved-variable warnings, intent triggers, multi-trigger `secondaryTriggers`, business hours delays/conditions, HTTP retries, simulation & traces) + Guided Automation wizard + 33 independently tested templates | VERIFIED | FIXTURE-VERIFIED / BROWSER-VERIFIED | `src/shared/graph.ts`, `src/shared/guided.ts`, `src/shared/templates.ts`, `src/ui/guided-automation.tsx`, `test/v1-studio-engine.test.ts`, `test/v1-studio-engine.integration.ts`, `e2e/v1-features.spec.ts`. |
| **Durable Execution Engine** | Transactional outbox, immutable versions, persistent waits, reply correlation, recurring schedules, approval-gate pause/approve/reject, fair workspace scheduling, per-contact rate limits, collision policies (`allow_parallel`, `skip_if_active`, `cancel_previous`), takeover suppression, dead-letter & reconciliation | VERIFIED | FIXTURE-VERIFIED | `src/server/engine.ts`, `src/server/engine-runtime.ts`, `src/server/worker.ts`, `test/engine.integration.ts`, `test/v1-studio-engine.integration.ts`. |
| **Unified Inbox** | Cross-channel search, filters, queues, saved views & folders, SLA response targets & breach indicators, internal note `@mentions` (workspace-scoped, never leaked externally), automation traces in sidebar, optimistic concurrency (HTTP 409), drafts, saved replies, takeover, keyboard-first navigation (`/` `j` `k` `r` `t` `e` `?`), mobile layouts | VERIFIED | FIXTURE-VERIFIED / BROWSER-VERIFIED | `src/server/inbox.ts`, `src/ui/inbox.tsx`, `src/ui/inbox-thread.tsx`, `test/inbox.integration.ts`, `test/v1-inbox.integration.ts`, `e2e/inbox.spec.ts`, `e2e/v1-features.spec.ts`. |
| **Contacts, Consent & Campaigns** | Profiles, scoped identities, explicit merges, custom CSV column mapping & dedupe (`skip`/`update`), purpose-specific consent (`marketing`, `transactional`, `support`, `service_updates`), global suppression & erasure, broadcasts/sequences/A-B/exclusions/quiet hours/admin approval gate/recurring schedules/delivery reports | VERIFIED (local) / BLOCKED (live sends) | FIXTURE-VERIFIED | `src/shared/crm.ts`, `src/server/crm-contacts.ts`, `src/server/crm-campaigns.ts`, `test/crm.integration.ts`, `test/v1-crm-campaigns.test.ts`, `test/v1-crm-campaigns.integration.ts`. |
| **Account Security & Self-Hosted Ops** | RFC 6238 TOTP MFA, 10 single-use recovery codes, session listing & revocation, admin password reset links (`/#reset/<token>`) & offline CLI (`scripts/reset-password.ts`), expiring/rotatable API keys, zero-downtime `MASTER_KEY_PREVIOUS` rotation (`scripts/rotate-keys.ts`), backup verification (`deploy/verify-backup.sh`), upgrade (`deploy/upgrade.sh`), diagnostics (`deploy/diagnostics.sh`), uninstall (`deploy/uninstall.sh`), clean production blank install without demo provisioning | VERIFIED (local) / BLOCKED (native ARM64 host) | FIXTURE-VERIFIED / BROWSER-VERIFIED | `src/server/totp.ts`, `src/server/auth.ts`, `src/server/core.ts`, `deploy/*.sh`, `test/v1-security.test.ts`, `test/v1-security.integration.ts`, `test/install.mjs`. Native dual-architecture host Compose check D01 remains open. |

## 12 December 2026 · operator experience

| Workflow | Included in the self-hosted build | Limit |
| --- | --- | --- |
| Instagram setup | Configuration checklist, connection shortcut, local GUIDE walkthrough and blocked-DM example | A preview never sends a message or establishes provider approval. |
| Inbox | Read state, per-conversation drafts, saved request IDs for unchanged retries and message search | Text drafts last up to 12 hours in the same tab when browser storage is available. Attachments are excluded. |
| Team editing | Conflict detection, reload and save-a-copy options for workflows, stale rule protection and workspace mismatch handling | Review conflicts before publishing. |
| Delivery operations | Worker heartbeat, delayed queue retries, acceptance counts and uncertain outcome tracking | A Meta acceptance is separate from inbox delivery or reading. |

## Earlier Instagram pilot update

The dedicated Unified Login path supports multiple concurrent keyword/intent rules per account (preserving legacy primary rule compatibility), a link in the first private reply, optional public acknowledgement, recipient-block fallback, test audience restriction and attempt history. It handles post and reel comments. Live broadcasts remain gated behind explicit entitlement (`INSTAGRAM_LIVE_COMMENTS_ENTITLED=true`). The live Meta acceptance gate remains open. See the [operator guide](docs/instagram-live.md).

---

Initial comparison before implementation. Source links and licensing are in [Research](docs/RESEARCH.md). Rows specify acceptance criteria, not completed features.

| Product area | Reference capability or requested extension | Required evidence |
|---|---|---|
| Acquisition | IG private replies, conversation starters, referrals, QR, forms, keywords, follower beta | Signed replay-safe events, authorized recipients, consent trail |
| Messaging | Instagram, Messenger, WhatsApp, TikTok, Telegram, email, SMS, plus owned web chat | Adapter fixtures, provider approvals, real send and receipt |
| Builder | Messages, actions, data capture, conditions, randomizer, delays, start flow, preview, templates | Save, validate, simulate, publish, restore and execute immutable versions |
| Reliability | Self-hosted extension with durable waits, cancellation and replay | PostgreSQL concurrency, fault recovery and duplicate suppression |
| Inbox | Shared live history, assignment, notes, human control and reports | Two sessions, takeover stops automation, attribution |
| Audience | Contact fields, tags, sources, segmentation and consent | Tenant-safe import, exclusion, export and erasure |
| Marketing | Broadcast, sequences, schedules and tests | Preview reflects eligibility and dispatch checks changes |
| AI | Intent, goals, builder assistance, retrieval and controlled agents | Disabled mode, budget, grounded answers, approval boundaries |
| Developer tools | Keys, integration callbacks, Ownvero and transaction systems | Scoped auth, tested contracts, approved counterparties |
| Administration | Customer-owned infrastructure, agency teams, security, accessibility | Deployment, restore, upgrades, browser, load and dual-architecture checks |

No per-contact license meter or mandatory hosted AI dependency is built in. Server limits on graph size, uploads, imports, rates and batch sizes protect shared resources. Provider pricing, approval and account restrictions still apply.
