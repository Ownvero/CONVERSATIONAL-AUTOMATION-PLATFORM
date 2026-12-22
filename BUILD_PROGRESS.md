# Ownvero Chat V1 candidate work

## 1.0.0-rc.2 · private handover · 14 December 2026

Runtime d78993b, testing and guide updates 5ae2d0e, evidence and image freeze 563e97e. The final package records the exact source commit in BUILD.txt. See [results](FINAL-BUILD-REPORT.md), [release gates](RELEASE-STATUS.md), [operator guide](docs/operations.md) and [separate founder checks](INTERNAL-ACCEPTANCE-MATRIX.md).

1. Resume with `git fetch origin --prune`, then `git switch dev/ownvero-v1-rc2` and `git status --short --branch`. Confirm the source commit against the supplied BUILD.txt. Keep the work on a development branch. Preserve the RC1 branch and backups.
2. For immediate no-login testing, verify the kit and follow [the local guide](INTERNAL-TESTING-GUIDE.md). For engineering use Node 24, `npm ci` and a disposable local PostgreSQL 17 cluster. Apply the 28 migrations once per database, serially. Run the affected suites and record fresh results without changing prior measurement files.
3. Reproduce the assembled kit from the exact checkout using `bash deploy/package-internal.sh /absolute/path/to/extracted-kit /absolute/path/to/new-output`. Compare PACKAGES.sha256. For a runtime change, build fresh images, repeat clean install, inventories and scans, then explicitly update the frozen inputs and version.
4. Live Instagram is open. No sign-in was authorised. Keep sends off and do not use demo events as acceptance. Only an already authorised staging operator with a consenting test pair can proceed with [the controlled checklist](docs/instagram-live.md#6-controlled-acceptance-test). Keep tokens, usernames and raw callbacks out of Git.
5. Remaining gates include platform installs, live provider receipts, unresolved product gaps, manual accessibility, independent security and licence review, founder testing and sustained operations. See [defects](DEFECTS.md) and [endurance procedures](PERFORMANCE-REPORT.md). No stable release, public deployment or protected branch merge.

## 14 December 2026 · dev/ownvero-v1-rc2

- Fresh fetch confirmed `bfd858e76907551977e5ab4b955b1655275ce0c7` as the most advanced verified tip. Both earlier branches remain intact. The six existing independent worktrees were fast-forwarded to that checkpoint for RC2. No hosted CI, provider login, live send or public deployment.
- The attached profile has only synthetic data, no external Instagram keys and no authorised live pilot. Instagram permissions are reported granted. The operator repeated the no-sign-in requirement. Keep the mandatory live gate blocked in the absence of real acceptance evidence.
- Reproduced a full contacts scan under the tenant role. Added indexed tag membership with an exact array recheck and an inbox team index (migration 130). Eleven focused PostgreSQL contact and campaign checks passed. Added reproducible 6- and 100-message corpora, four competing readers and timed signed webhook and workflow bursts. Added a ten-minute soak option. Integrated checked-out database failure handling, an aggregate monitor, Instagram scope and recipient checks and campaign labelling fixes.
- Resume from `dev/ownvero-v1-rc2`. Run `npm ci`, migrate an isolated PostgreSQL 17 cluster, run unit and integration checks and use the updated RC2 reports for the release gates. Everything below the RC2 section describes the previous candidate only.

## 14 December 2026 · dev/ownvero-v1

- The fetched main tip was `e0272245bf43e38657f428c986986b9d62e0006b`. The six additional commits on `dev/v1-completion` end at `473206b47c7fd021fdc05e7de17d5c4d5053d5b0`. Both are preserved. The older register below describes that baseline only.
- Reproduced on Node 24.22.3 and PostgreSQL 17.12 with a new cluster. Type checking passed, 88 unit tests and 75 PostgreSQL cases passed. Worktrees have separate databases. No hosted CI. The public repository contains no private staging configuration.
- Instagram permissions are reported granted. No new provider sign-in per operator instruction. Use only already connected authorised accounts and consenting recipients. Do not enable live sending on the sample server. No live acceptance inferred from local tests.
- To resume, fetch `origin dev/ownvero-v1`, switch to that branch, check `git status`, run `npm ci` and follow [development setup](docs/development.md) on an isolated cluster. Run `npm run migrate` before integration checks. For scale tests use one empty migrated database named `bench_10000`, `bench_100000` or `bench_1000000` per case and run `node --import tsx scripts/bench-scale.ts 10000` with the corresponding size and DATABASE_URL. Retire the disposable database after measurement.

- Merged Studio, AI, commerce, engine, CRM and integration work with the Instagram rules, scope discovery and reconciliation changes. New analytics count active bookings and settled live orders separately from operator records. Rechecked conflicting contact edits by preserving both appointment checks and handoff receipts. The first packaging pass found a test-only soak script in the runtime build context. A subsequent AMD64 build passed after excluding it.
- Intermediate verification caught an inaccessible scrolling attribution table on a 390 px viewport. The wrapper is now keyboard focusable. The full rerun and packaging results belong in FINAL-BUILD-REPORT.md.

- Integrated the six worktrees, including the signed creator-to-calendar regression, optional WhatsApp Cloud signup and account-scoped permissions. On the merged sources 140 unit, 130 PostgreSQL and six installer tests passed. The new retention constraint exposed invalid test data. Its regression now creates real messages, retains all assertions and checks cascade deletion.
- Scale runs used 10k, 100k and one million contacts. See PERFORMANCE-REPORT.md for the measurements and limits. Browser testing exposed a 15-login burst limit and a momentary loss of contrast when a button becomes enabled. The test launcher spaces sessions and the theme changes opacity immediately.
- First Compose health, authenticated backup, bad-key rejection and separate restore passed. Removed unneeded runtime package managers and added an optional non-root PostgreSQL build. Use the local-only preview for evaluations without signing in. The production profile remains sign-in protected.

- Runtime source checkpoint `8abe153`. Packaged Linux AMD64 application and non-root PostgreSQL 17 images. The Docker internal bridge did not publish a host port on its own. Added a separate frontend bridge, verified the 127.0.0.1 binding, reached the demo from Chromium and confirmed the worker and database health response. The API and worker remain on the private network.
- The signed-out sample screen captures are in the handover directory. The isolated WebKit accessibility rerun passed. The documents linked above have current scope and acceptance boundaries.

### Candidate handover

- `8abe153` is the tested application and image source. `cfdb009` adds the loopback frontend bridge and checks its port. `fa55dff` includes test instructions and measurements. The [final report](FINAL-BUILD-REPORT.md), [release decision](RELEASE-STATUS.md) and [provider record](PROVIDER-ACCEPTANCE.md) supersede earlier completion estimates. Final rerun passed 140 unit tests, 130 PostgreSQL cases, six installer cases and strict TypeScript. The separately packaged offline installation started with exactly one non-demo workspace and zero contacts. No public release.
- Reproduce from a fresh working directory with `git clone --single-branch --branch dev/ownvero-v1 https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM.git ownvero`, then `cd ownvero` and `git rev-parse HEAD`. Match the handover revision in BUILD.txt. For the no-login demo run `sh deploy/demo.sh build` then `sh deploy/demo.sh start`. For the offline archive start with the [internal guide](INTERNAL-TESTING-GUIDE.md). Keep the protected application separate.
- Continue development on a branch off this checkpoint with an empty local test cluster. Reproduce the creator path with `node --import tsx --test --test-name-pattern='Creator journey' test/instagram-rules.integration.ts`. Check queued and uncertain effects before changing routing. Do not infer a new-follower webhook, TikTok Business grant, scope set or live activation from synthetic traffic. Complete V1-09 through V1-12 in [DEFECTS.md](DEFECTS.md) and store actual elapsed soak results before any release decision.

---

# Ownvero Chat V1 Completion Progress Register

Branch: `dev/v1-completion`
Baseline verified `main` commit: `e0272245bf43e38657f428c986986b9d62e0006b`
Environment: Linux AMD64, Node v22.23.5, PostgreSQL 17 (disposable Docker container `ownvero-test-pg` on `127.0.0.1:5439`), Chromium (`/usr/bin/google-chrome`).

## 1. Recovered Baseline Verification (at `e027224`)

- `npm run typecheck`: PASS
- `npm run migrate` (13 base migrations): PASS
- `npm test`: 72 passed, 0 failed
- `npm run test:integration`: 64 passed, 0 failed
- `node --test deploy/instagram/installer.test.mjs`: 6 passed, 0 failed
- `node --import tsx --test test/inbox.browser.ts`: 1 passed, 0 failed

## 2. Final V1 Completion Verification (on `dev/v1-completion`)

- `npm run typecheck`: PASS (0 errors)
- `npm run migrate` (15 migrations, idempotent double-apply): PASS
- `npm test` (unit): **88 passed**, 0 failed (72 baseline + 16 V1 unit tests)
- `npm run test:integration` (real PostgreSQL 17): **75 passed**, 0 failed (64 baseline + 11 V1 integration tests)
- `node --test deploy/instagram/installer.test.mjs`: **6 passed**, 0 failed
- `node --import tsx --test test/inbox.browser.ts`: **1 passed**, 0 failed
- `node --import tsx test/install.mjs` (fresh blank `verify_v1` PostgreSQL 17 DB, no demo provisioning, strict `ownvero_server` RLS, double setup): **PASS**
- `npm run build` (Next.js 16.5.1 production build): **PASS**
- `npm run test:browser` (Playwright Chromium E2E + 24 axe-core WCAG 2/2.1 A/AA scans): **17 passed**, 0 failed (16 baseline + 1 full V1 completion journey), 0 axe violations, 4 screenshots generated (`docs/guided-automation.png`, `docs/templates-gallery.png`, `docs/channel-registry.png`, `docs/settings-security.png`).
- **Total automated checks**: **187 passed**, 0 failed, 0 skipped (excluding separate install verification & builds).

## 3. Final Requirement Classification

Status taxonomy: `VERIFIED` (local PostgreSQL 17 / unit / Chromium verified), `PARTIAL`, `MISSING`, `BLOCKED` (external live provider credentials, partner approval, or native ARM64 host required), `NOT APPLICABLE`.

| Section | Requirement | Final Status | Notes & Evidence |
|---|---|---|---|
| 4 | Versioned provider capability registry (`2026.12.v1`) with `IMPLEMENTED`/`FIXTURE-VERIFIED`/`LIVE-VERIFIED` tiers & 6 canonical lifecycle states | VERIFIED | `src/shared/channel-registry.ts`, `channels/registry`, `channels/list`, `src/ui/channels.tsx`, `test/v1-channels.test.ts`, `test/v1-channels.integration.ts` |
| 4 | Instagram: multi-rule concurrent rules, post/reel specificity, keyword & intent triggers, story/mention/referral/ad entry points, starters, Live/follower entitlement gates | VERIFIED (local) / BLOCKED (live) | `migrations/110_v1_channels_engine_crm.sql`, `src/server/instagram.ts`, `src/server/channels.events.ts`, `test/v1-channels.integration.ts`; live Meta gate E01 remains open |
| 4 | Facebook Messenger: Page onboarding, comments, referrals, Click-to-Ad entry points, keywords, buttons, templates, private reply, receipts, media | VERIFIED (local) / BLOCKED (live) | `src/server/channels.events.ts`, `test/social.test.ts`, `e2e/editor.spec.ts`; live Meta gate E01 remains open |
| 4 | WhatsApp: Cloud API, gated Embedded Signup, parameterized templates (`{{1}}..{{n}}`), approval sync, media, interactive, opt-in/out, windows, receipts | VERIFIED (local) / BLOCKED (live) | `src/server/channels.adapters.ts`, `src/server/deliveries.ts`, `test/v1-channels.test.ts`, `test/v1-channels.integration.ts`; live WABA gate E01 remains open |
| 4 | TikTok: Login Kit, video discovery, attribution + gated official Business Messaging v1.3 contract enforcing geographic, business account & approval restrictions | VERIFIED (contract) / BLOCKED (live) | `src/server/channels.tiktok.ts`, `checkTikTokMessagingEligibility()`; live messaging stays disabled without partner approval (D02/E02) |
| 4 | Telegram, LINE, Viber, Email, SMS, Website Chat | VERIFIED (fixture/browser) / BLOCKED (live) | Recorded in versioned registry; all fixtures + widget browser test pass; live provider gate E03 remains open |
| 5 | Automation Studio: 17 block kinds incl. `approval`, unresolved-variable warnings, intent triggers, multi-trigger `secondaryTriggers`, business hours, HTTP retries, validation, simulation & traces | VERIFIED | `src/shared/graph.ts`, `src/ui/editor*.tsx`, `test/v1-studio-engine.test.ts`, `e2e/editor*.spec.ts` |
| 5 | Guided Automation Mode for nontechnical creators (comment-to-DM without graph editor, lossless handoff to Studio) | VERIFIED | `src/shared/guided.ts`, `src/ui/guided-automation.tsx`, `e2e/z-v1-features.spec.ts`, `docs/guided-automation.png` |
| 5 | Minimum 30 useful, independently tested templates across supported channels | VERIFIED (33 templates) | `src/shared/templates.ts` (33 distinct validated & simulated templates), `test/v1-studio-engine.test.ts`, `docs/templates-gallery.png` |
| 6 | Durable Execution Engine: immutable versions, waits, retries, approval gates, fair workspace scheduling, per-contact rate limits, collision policies, recurring schedules, takeover suppression | VERIFIED | `src/server/engine.ts`, `src/server/engine-runtime.ts`, `src/server/worker.ts`, `test/engine.integration.ts`, `test/v1-studio-engine.integration.ts` |
| 7 | Unified Inbox: search, filters, saved views, folders, SLA targets & breach badges, workspace-scoped `@mentions` (zero external leak), automation traces, optimistic concurrency (HTTP 409), keyboard shortcuts | VERIFIED | `src/server/inbox.ts`, `src/ui/inbox*.tsx`, `test/inbox.integration.ts`, `test/v1-inbox.integration.ts`, `e2e/inbox.spec.ts` |
| 8 | Contacts, Consent & Campaigns: purpose-specific consent, custom CSV mapping & dedupe updates, exclusions, quiet hours, admin approval gate, recurring schedules, erasure | VERIFIED (local) / BLOCKED (live sends) | `src/shared/crm.ts`, `src/server/crm-contacts.ts`, `src/server/crm-campaigns.ts`, `test/v1-crm-campaigns.test.ts`, `test/v1-crm-campaigns.integration.ts` |
| 9 | Account Security & Ops: RFC 6238 TOTP MFA, 10 single-use recovery codes, session revocation, admin password reset + CLI, expiring/rotatable API keys, `MASTER_KEY` rotation, verify-backup/upgrade/diagnostics/uninstall | VERIFIED (local) / BLOCKED (native ARM64 host) | `src/server/totp.ts`, `src/server/auth.ts`, `src/server/core.ts`, `scripts/rotate-keys.ts`, `scripts/reset-password.ts`, `deploy/*.sh`, `test/v1-security.test.ts`, `test/v1-security.integration.ts`, `test/install.mjs` |

## 4. Milestone Commit Log (`dev/v1-completion`)

- `1f915fb` — M1/M2: Migrations (`100_v1_security_inbox.sql`, `110_v1_channels_engine_crm.sql`) + Complete Channel Infrastructure (capability registry, 6 lifecycle states, multi-rule Instagram, parameterized WhatsApp templates, Click-to-Ad referrals, gated TikTok Business Messaging).
- `6a90d72` — M3/M4: Automation Studio (Guided Automation wizard, 33 validated templates, approval node, unresolved-variable warnings, intent/multi-trigger, business hours, HTTP retries) + Durable Execution Engine (fair workspace scheduling, collision policies, per-contact limits, recurring schedules).
- `058c73d` — M5: Unified Inbox (saved views, folders, SLA targets & breach alerts, workspace-scoped `@mentions`, automation traces, optimistic concurrency 409, keyboard shortcuts).
- `090bef5` — M6: Contacts, Consent & Campaigns (purpose-specific consent, custom CSV column mapping & dedupe updates, campaign exclusions, quiet-hours deferral, admin approval gate, recurring campaign spawning).
- `bf136ee` — M7: Account Security & Self-Hosted Ops (RFC 6238 TOTP MFA, single-use recovery codes, active session revocation, password recovery links + CLI, expiring/rotatable API keys, zero-downtime `MASTER_KEY` rotation, backup verification, upgrade, diagnostics, uninstall scripts).
- Final commit — M8: Full regression verification, Playwright E2E journey + 4 real Chromium screenshots, `docs/operations.md`, `FEATURE-PARITY.md`, `DEFECTS.md`, `BUILD-STATUS.md`, `API-CAPABILITIES.md`, `RELEASE-REPORT.md`, and `BUILD_PROGRESS.md`.

## 5. Exact Continuation Instructions

1. Check out `dev/v1-completion` on a clean native Linux AMD64 or ARM64 host with Docker Compose v2 and adequate disk storage.
2. Run `sh deploy/init.sh owner@yourdomain.com https://your-public-origin` (keeping `PREVIEW=false`), build with `docker compose build`, start with `docker compose up -d --wait`, and run `bash deploy/diagnostics.sh`.
3. Verify encrypted backup & recovery with `OWNVERO_BACKUP_KEY_FILE=/path/to/key bash deploy/backup.sh` followed by `OWNVERO_BACKUP_KEY_FILE=/path/to/key bash deploy/verify-backup.sh <backup-file>`.
4. Enable MFA in **Settings → General → Two-factor authentication** for all administrator accounts.
5. Complete external provider live gates E01–E05 (Meta Instagram/Messenger/WhatsApp, TikTok Business Messaging partner approval, Telegram/LINE/Viber/Resend/Twilio) using authorized staging accounts and consenting test recipients before considering promotion from `dev/v1-completion` to `main`.

### Recovery and load checkpoint

The new recovery migration expires outstanding reset links, scopes team resets to original membership records, and makes session revocation on member removal durable. Installation operators can reissue links through the recovery CLI. Five security/workspace PostgreSQL cases passed. The first signed fixture scale run processed 120/120 events at each size. At one million initial contacts and 600,000 messages, median inbox list time was 534.58 ms. Investigate unfiltered queue counts before signing off.

### Operations checkpoint

Fixed queue count joins and duplicate Instagram account counts, Compose environment propagation, recovery database selection, upgrade health checks, verification cleanup and key rotation across credentials, embedded AI gateway secrets and pending event bodies. Eleven PostgreSQL tests and six installer tests passed locally. For a key change stop writers and use the migration owner. Rotation refuses external objects, which require separate migration before retiring a key.

### Integrated development candidate

- Restored direct Instagram rule processing, Studio routing and grant checks. The new rule migration leaves previously inert non-comment rules paused pending review. Signed fixture tests include forced worker death and loss of database connectivity after dispatch.
- Integrated 41 templates, review and draft history, per-agent limits, retrieval and evaluations, catalogues, team bookings, signed Stripe callbacks, optional Ownvero exchanges, opt-in demo presets, Growth, Sales and first-touch analytics. The new funnel counts confirmed customers separately from recorded conversions.
- For local browser testing use TEST_BROWSER=chromium, firefox or webkit and TEST_URL against a separately seeded installation. Keep credentials in ignored settings. The Dockerfile can use a transient BuildKit proxy_ca secret for builds behind an intercepting proxy.
