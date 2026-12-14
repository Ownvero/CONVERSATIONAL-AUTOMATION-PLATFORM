# Ownvero V1 Completion Progress Register

Branch: `dev/v1-completion`
Baseline verified commit: `e0272245bf43e38657f428c986986b9d62e0006b`
Environment: Linux AMD64, Node v22.23.5, PostgreSQL 17 (disposable Docker container `ownvero-test-pg` on `127.0.0.1:5439`), Chromium (`/usr/bin/google-chrome`).

## 1. Recovered Baseline Verification (at `e027224`)

- `npm run typecheck`: PASS
- `npm run migrate` (13 migrations): PASS
- `npm test`: 72 passed, 0 failed
- `npm run test:integration`: 64 passed, 0 failed
- `node --test deploy/instagram/installer.test.mjs`: 6 passed, 0 failed
- `node --import tsx --test test/inbox.browser.ts`: 1 passed, 0 failed

## 2. Baseline Requirement Classification

Status taxonomy: `VERIFIED`, `PARTIAL`, `MISSING`, `BLOCKED` (external provider/approval gate), `NOT APPLICABLE`.
Provider capability evidence taxonomy: `IMPLEMENTED`, `FIXTURE-VERIFIED`, `LIVE-VERIFIED`.

| Section | Requirement | Baseline Status | Target V1 Action |
|---|---|---|---|
| 4 | Versioned provider capability registry (triggers, message types, scopes, regions, grants, restrictions, API versions, IMPLEMENTED/FIXTURE-VERIFIED/LIVE-VERIFIED) | PARTIAL | Add structured versioned `src/shared/channel-registry.ts`, API exposure & UI |
| 4 | Channel lifecycle states (`disconnected`, `configured`, `awaiting_approval`, `connected`, `degraded`, `revoked`) | PARTIAL | Support and expose all 6 states across server & Channels UI |
| 4 | Instagram: multi-rule concurrent rules, post/reel selection, keyword & intent triggers, story/mention/referral/ad entry points, starters, live/follower entitlement gates | PARTIAL | Upgrade `instagram_rules` to multi-rule, add ad referrals, intent matching, entitlement guards |
| 4 | Facebook Messenger: Page onboarding, comments, referrals, keywords, ads, buttons, templates, private reply, receipts, media | PARTIAL | Add ad entry point normalization & registry coverage; verify fixtures |
| 4 | WhatsApp: Cloud API, parameterized templates (`{{1}}`..`{{n}}`), approval sync, embedded signup config gate, media, interactive, opt-in/out, windows, receipts | PARTIAL | Add parameterized template creation/sync/send + embedded signup contract gate |
| 4 | TikTok: Login Kit, video discovery, attribution + official Business Messaging contract gated by region/approval/business account | PARTIAL / BLOCKED (live) | Implement gated official Business Messaging adapter contract with region & approval enforcement |
| 4 | Telegram, LINE, Viber, Email, SMS, Website Chat | VERIFIED (fixture) / BLOCKED (live) | Record in versioned registry, preserve & verify all fixtures |
| 5 | Visual builder: drag-drop, multi-select, undo/redo, minimap, auto-layout, keyboard, search, duplicate, subflows, validation, simulation, traces | VERIFIED | Preserve + add unresolved-variable warnings, intent trigger, business hours, approval node, HTTP retries, recurring schedule, historical simulator replay |
| 5 | Guided automation mode for nontechnical creators (comment-to-DM without opening graph editor, lossless handoff to visual workspace) | MISSING | Build Guided Automation Wizard compiling to immutable Graph |
| 5 | Minimum 30 useful, independently tested templates across supported channels | MISSING (9/30) | Expand to 32 distinct, validated & simulated templates across all channels |
| 6 | Durable execution engine: transactional queue, immutable versions, waits, retries, outbox, leases, takeover | VERIFIED | Preserve |
| 6 | Fair workspace scheduling, provider-aware backpressure, per-contact execution limits, loop prevention, automation collision policies, recurring schedules, approval step | PARTIAL | Implement fair round-robin worker claim, per-contact limits/collision policies, recurring schedules, approval step |
| 7 | Unified Inbox: search, filters, queues, drafts, assignment, routing, hours, notes, saved replies, takeover | VERIFIED | Preserve |
| 7 | Unified Inbox: saved views/folders, internal note `@mentions`, SLA response targets, automation traces & source context, optimistic concurrency, keyboard-first navigation | MISSING / PARTIAL | Implement all with tenant RLS and zero external note leakage |
| 8 | Contacts, consent, campaigns: profiles, identities, merges, segments, CSV, consent, suppression, broadcasts, sequences, A/B, reports | VERIFIED | Preserve |
| 8 | Purpose-specific consent, custom CSV column mapping & dedupe mode, campaign exclusions, quiet hours, approval gate, recurring campaigns | MISSING | Implement end-to-end with tests |
| 9 | Security & Ops: MFA (TOTP RFC 6238), recovery codes, session management & revocation, secure password recovery, expiring/rotatable API keys, `MASTER_KEY` rotation, backup verification, upgrade, diagnostics, uninstall | MISSING / PARTIAL | Implement all cleanly with pure Node crypto & POSIX scripts |
| 10 | Live provider delivery / partner approvals / dual-architecture native host install | BLOCKED | Keep unverified live provider grants disabled with explicit reasons; verify locally with disposable Postgres 17 + Chromium |

## 3. Milestone Log

- **M0 (Baseline & Migrations)**: Created branch `dev/v1-completion`, verified 72 unit + 64 integration + 6 installer + 1 widget browser baseline, authored append-only migrations `100_v1_security_inbox.sql` and `110_v1_channels_engine_crm.sql`.
