# Release report

**Historical checkpoint.** See the [current status](RELEASE-STATUS.md), [current capability matrix](FEATURE-COMPLETION-MATRIX.md) and [measured results](FINAL-BUILD-REPORT.md) for `dev/ownvero-v1`. Dates, verification and open items below describe earlier builds.

## 14 December 2026 · V1 completion candidate (`dev/v1-completion`)

**Ready for internal staging installation and controlled provider acceptance testing on `dev/v1-completion`.** No stable release has been tagged, `main` has not been modified, and no live external provider delivery is claimed. This candidate adds two append-only, idempotent migrations (`100_v1_security_inbox.sql`, `110_v1_channels_engine_crm.sql`) and **zero new external npm dependencies**.

| Verification | Result | Scope & Evidence |
| --- | --- | --- |
| TypeScript, production & demo builds | **Passed** | `npm run typecheck` (0 errors), `npm run build` (Next.js 16.5.1 standalone production build), and `npm run build:demo` (seeded in-memory PGlite with 15 migrations, 2,593 synthetic contacts, 33 flows, 0 secrets). `npm audit --omit=dev` reported 0 vulnerabilities. |
| Unit tests (`npm test`) | **88 passed** | All 72 baseline tests + 16 V1 tests (versioned channel registry, 6 lifecycle states, Instagram intent/word matching, WhatsApp parameterized templates, TikTok Business Messaging regional/approval eligibility, 33 validated & simulated templates, Guided Automation compiler, unresolved-variable warnings, quiet hours, custom CSV mapping, RFC 6238 TOTP test vectors, `MASTER_KEY_PREVIOUS` rotation, deploy script syntax/safety). |
| PostgreSQL 17 integration tests (`npm run test:integration`) | **75 passed** | All 64 baseline tests + 11 V1 integration tests against real disposable PostgreSQL 17 (multi-rule Instagram + channel registry/signup, approval gate + collision/rate policies + fair workspace scheduling, Inbox saved views/folders/SLA/`@mentions`/automation traces/HTTP 409 concurrency/cross-workspace isolation, purpose-specific consent + CSV mapping/dedupe + campaign exclusions/quiet hours/admin approval/recurrence, MFA enrollment & login enforcement + single-use recovery codes + session revocation + password recovery + expiring/rotatable API keys + `MASTER_KEY` re-encryption). |
| Installer checks (`deploy/instagram/installer.test.mjs`) | **6 passed** | Both Compose profiles rendered, failure/recovery/backup paths verified. |
| Cross-origin Website Chat browser test (`test/inbox.browser.ts`) | **1 passed** | Visitor/agent real API thread isolation, encrypted attachment, internal note exclusion. |
| Clean blank production install (`test/install.mjs`) | **Passed** | Fresh empty PostgreSQL 17 `verify_v1` DB, all 15 migrations + double-idempotent `setup`, demo sign-in rejected in production (`PREVIEW=false`), strict `ownvero_server` RLS, workspace switching & isolation, worker job claim & maintenance. |
| Playwright Chromium E2E (`npm run test:browser`) | **17 passed** | All 16 baseline journeys (including 24 desktop 1440px light & mobile 390px dark WCAG 2/2.1 A/AA axe-core scans with 0 violations and 0 page errors) + full V1 completion journey (`e2e/z-v1-features.spec.ts`). |
| **Total automated test assertions** | **187 passed** | **0 failed, 0 skipped** (plus clean install verification and Next.js production build). |

### Visual Evidence (Captured on 14 December 2026 in Chromium)

- [Guided Automation Wizard](docs/guided-automation.png) — 3-step creator setup with live keyword matcher (no graph editor required)
- [33 Cross-Channel Templates Gallery](docs/templates-gallery.png) — Categorized across Creators, Ecommerce, Agencies, and Services
- [Versioned Provider Capability Registry (`2026.12.v1`)](docs/channel-registry.png) — Explicit `FIXTURE-VERIFIED` and `Disabled` capability tiers by provider
- [Account Security Settings](docs/settings-security.png) — Built-in RFC 6238 TOTP MFA and Active Session revocation controls

### Internal Installation & Upgrade Instructions (`dev/v1-completion`)

1. **Clean installation (Docker Compose):**
   ```sh
   git checkout dev/v1-completion
   sh deploy/init.sh owner@example.org https://chat.example.org
   docker compose build migrate
   docker compose up -d --no-build --wait
   bash deploy/diagnostics.sh
   ```
2. **Encrypted backup & automated restore verification:**
   ```sh
   export OWNVERO_BACKUP_KEY_FILE=/secure/ownvero-backup-key
   file=$(bash deploy/backup.sh ownvero)
   bash deploy/verify-backup.sh "$file"
   ```
3. **Zero-downtime `MASTER_KEY` rotation:** Set new 64-hex-char `MASTER_KEY` and old key in `MASTER_KEY_PREVIOUS`, run `npx tsx scripts/rotate-keys.ts`, confirm `{ "ok": true }`, then remove `MASTER_KEY_PREVIOUS`.
4. **Upgrades & safe teardown:** Run `OWNVERO_BACKUP_KEY_FILE=/secure/key bash deploy/upgrade.sh` for safe upgrades (backs up, builds, applies migrations, restarts, checks `/api/v1/health`), and `bash deploy/uninstall.sh --confirm` to tear down containers safely without deleting volumes.
5. **Operator password recovery:** Use **Settings → Team → Reset password** or run `npx tsx scripts/reset-password.ts <email>` on the host for a single-use 1-hour `/#reset/<token>` link.

**Remaining external acceptance gates (unchanged and unfabricated):** Native clean AMD64 + ARM64 Docker Compose host builds (D01), live Meta Instagram/Messenger/WhatsApp staging acceptance (E01), live TikTok Business Messaging partner approval (D02/E02), live Telegram/LINE/Viber/Resend/Twilio provider checks (E03), counterpart tenant verification (E04), and independent security/accessibility review (D06/E05).

## 12 December 2026 · self-hosted team build

**Ready for controlled testing on the team’s host.** Live Instagram delivery remains unverified. The public demo has not been redeployed. This update adds no database migration. Back up the database and keep the original private settings before following [the upgrade procedure](docs/instagram-live.md#8-troubleshooting-and-operations).

| Verification | Result |
| --- | --- |
| Production and demo builds | TypeScript and both Next.js builds passed. The standalone production runtime included the worker and API. |
| Unit tests | 72 passed. |
| PostgreSQL integration tests | 64 passed, including tenant boundaries, stale tabs, queue recovery, duplicate signed events, provider backoff and rule conflicts. |
| Installer checks | 6 passed. Both Docker Compose profiles were rendered. Failure and recovery paths used test doubles for daemon operations. |
| Browser tests | 16 Playwright tests passed in Chromium. All 12 workspace sections passed the configured automated accessibility scans at desktop and mobile widths. The separate cross-origin web chat test also passed. |
| Replica check | Two independent demo processes opened the same thread with HTTP 200 before and after marking it read. Both reported seven unread conversations afterward. |

The suites above include 159 passing tests, excluding the builds and replica check. Additional local checks used real PostgreSQL, a running worker, a password login, a partner invitation and a private browser session. The owner could review setup on an empty installation and use the GUIDE walkthrough, including a blocked DM. Startup recovery, offline handling and changed-account behavior passed. Desktop sign-in, setup and mobile setup screens passed the selected automated accessibility checks. These checks do not constitute a manual accessibility audit.

A local HTTPS test with **mocked Meta** exercised login, account selection, rule activation and three signed copies of one comment. The mock received a single private reply request containing the link. Activity showed the mock acceptance and the Inbox reopened after a reload. No one received a real DM or public reply.

**Remaining acceptance work.** Run the clean Docker installation on the target machine. The test host lacked space for another full image build, so the new production runtime used local Node processes and a separate PostgreSQL installation. Validate the public HTTPS callbacks, provider permissions, genuine webhook delivery and the approved second-account test in [the operator guide](docs/instagram-live.md#6-controlled-acceptance-test). No service was purchased.

## Previous self-hosted Instagram pilot

Open [START-HERE.html](START-HERE.html) after extraction. [Installation and acceptance](docs/instagram-live.md) covers the dedicated local and HTTPS server modes. The installer generates private settings on the target host. No provider credentials, populated database or prebuilt container images ship with the source archive.

- TypeScript, 65 unit tests and 55 PostgreSQL integration tests passed. Both the Next.js production build and the demo build compiled. The server build packaged the Node API, worker and frontend. Two separate demo processes reproduced and then resolved the 404 and unread reset.
- Real, isolated tests used PostgreSQL 17, an initially empty installation, real password authentication and Chromium. An invited administrator set their own password and logged in after the database and application processes restarted. A separate local HTTPS browser test used a simulated Meta login and API. Three duplicate signed comment notices led to one mock request containing the link, an activity entry and a working chat after reload.
- The host lacked room for a second copy of the PostgreSQL Docker image using its VFS driver. The dedicated runtime check used Node processes and a separate on-disk PostgreSQL cluster. Compose configuration was checked separately. A fresh end-to-end installation on a customer server, public TLS issuance and native ARM deployment of this revision remain unverified.
- No actual Meta account, app subscription, message, public comment or live approval was used. Sending is disabled by default. Real acceptance and external customer onboarding remain open. The earlier report below describes a different revision.

---

**11 December 2026 · application commit `614d749` · 1.0.0-dev.1**

**Decision — NO-GO for stable production release.** The build is available for controlled evaluation with synthetic data. The local suite passed. Live delivery, native dual-architecture deployment, independent assurance and the product gaps below prevent sign-off for customer traffic. No stable tag or managed provider approval is claimed.

[Feature matrix](FEATURE-PARITY.md) · [Channel and API limits](API-CAPABILITIES.md) · [Defect register](DEFECTS.md) · [Reproduction steps](docs/development.md)

## Local results

Linux, Node 24.22.3 for the source tests, PostgreSQL 17.12, Next.js 16.5.1 production build and Chromium. The Compose application processes used Node 24.24.0. Browser tests used a separately seeded workspace. Integration cases used real PostgreSQL, isolated fixtures and controlled provider responses. Counts below exclude repeated runs, benchmarks and optional configurations.

| Check | Result | Evidence and scope |
|---|---|---|
| `npm run typecheck` and `npm run build` | Passed | Strict TypeScript, Next production build and standalone packaging. The final change to the setup script and browser spec passed typecheck and fresh setup. |
| `npm test` | 61 passed | Graph validation and simulation, channel signatures and payloads, ingestion and URL safety, document parsing, model formats, policy and mappings. |
| `npm run test:integration` | 53 passed | Migrated PostgreSQL, API injection, scoped sessions, key restrictions, concurrency, policy, all workflow block kinds, campaign, form, AI and inbox state. |
| `npm run test:browser` | 11 passed in 53.5 s | Fresh nine-template sample workspace. Both comment templates, channel limits, social links, WhatsApp templates, CRM, inbox, AI, knowledge, campaign preview, navigation, search and settings. |
| `node --import tsx --test test/inbox.browser.ts` | 1 passed | Cross-origin visitor and agent conversation with intercepted requests routed to the actual local API. Private note exclusion and visitor continuity. |
| **Core total** | **126 passed** | **0 failed, 0 skipped**. No live provider send, recipient or external transaction. |
| Accessibility | 24 scans passed | All 12 sections at 1440px light and 390px dark. No axe violations under WCAG 2/2.1 A and AA tags, page errors or detected horizontal overflow. Part of the browser suite. Manual accessibility testing remains. |
| Session synchronization | Passed locally | Desktop and mobile sessions. A TikTok lead link appeared in the second session over SSE, the form loaded, pause propagated and the public URL returned 404. The integration case separately verifies one signup under duplicate POSTs, attribution and cross-tenant denial. |
| Optional pgvector | 6 repeat cases passed | PostgreSQL 17.12 with pgvector 0.8.0, 384-dimensional local trigram representation. Repeated the AI integration cases on the extension-enabled database. |
| Optional object storage | 1 additional case passed | Local S3rver 3.7.1. Encrypted object PUT, GET, authorized retrieval, deletion and missing-object verification. Hosted S3 access and retention remain unverified. |
| Security checks | Passed locally | CSRF and role rejection, tenant isolation, single-use OAuth state, duplicate webhooks, authenticated encryption tampering, restricted URLs, file validation, opt-out and replay checks. `npm audit --omit=dev` reported zero known vulnerabilities. Gitleaks scanned staged files and Git history. These checks do not replace an independent assessment. |

### Social and provider evidence

* **Facebook and Instagram** — Local events exercised comment → one private reply → wait → inbound reply → contact mutation → follow-up. The browser also verified the Facebook quote field and tag trace and the Instagram guide and timeout paths. A live test must confirm scoped identifiers, callback subscriptions, receipt order and policy windows on each authorized account.
* **TikTok** — Fixture coverage includes scope checks, token changes, identity binding, signed event timing, validated video links, engagement data and disabled messaging. Tracked signup links work without a grant. Real Login Kit, Display API and developer event delivery require staging. Business Messaging lacks a confirmed partner contract and adapter.
* **Other channels** — Adapter fixtures cover supported inputs and outbound formats. LINE and Viber tests include unsubscribe before a delayed inbound event. YouTube checks filter foreign threads. One public Bluesky profile and feed response was inspected and passed through the filter. No live authenticated messaging provider was used.
* **AI and Ownvero** — Deterministic tasks, approved source selection, local document parsing, escalation, fallback and budget reservation were tested. Hosted models used response fixtures. A loopback HTTP server exercised the configurable local model route. Ownvero CRM signatures, analytics body, minimal contact mapping, Ownvero Leads CSV handling and Ownvero Sign template shape were checked locally. No counterpart tenant, checkout, reservation or catalog was exercised.

## Reliability and load

| Workload | Observed result |
|---|---|
| Concurrent conversations | The final isolated run committed 105 inbound events across 25 conversations in 1.242 seconds with intact paged history. A previous run with other work active took 2.584 seconds. |
| Short steady workflow exercise | 1,472 of 1,472 runs completed, 5,888 transitions in 60.25 seconds, 24.43 runs/s, 588 ms p95 and zero retries. Eight concurrent events per burst, 40 conversations and four worker loops. [Method](docs/engine.md#verification-on-11-december-2026) |
| Large audience | 100,000 contacts and 10,000 identities. Median of five local calls was 45 ms for first page and count, 128.2 ms for a compound segment, 814.5 ms for email substring search and 585.2 ms for eligible audience preview. Snapshot of 9,000 recipients in 1,293 ms. [Method](docs/crm.md#local-results) |
| Interruption and duplication | Passed rollback, competing claims, expired leases, stale jobs, dead letters, duplicate receipts, version pinning, timeout, takeover, suppression and interruption after a reserved POST. |

These are bounded local observations on shared infrastructure. They exclude actual provider latency and do not establish a production throughput target or delivery SLA. See [D05 and D11](DEFECTS.md) for residual risks.

## Installation and recovery

| Gate | Result |
|---|---|
| Fresh database | All 11 migrations passed. `test/install.mjs` applied migration and setup twice, rejected demo sign-in on a live-mode install, created a team and a second workspace, verified isolation, denied direct contact reads to the runtime role and executed a worker job. Fresh preview setup also ran twice with nine correctly named workflows. |
| Encrypted recovery | GPG dump, SHA-256 verification and restore into a separate database succeeded. The final source and clone each contained 11 migrations, 2,593 contacts, 7,550 messages, nine workflows and 1,781 runs. Ordered ID and content checks matched for both messages and workflow drafts. This was a same-cluster restore with existing roles. |
| Upgrade | A disposable copy of an earlier nine-migration development snapshot advanced through `070_runtime.sql` and `080_social.sql`. Re-running migration succeeded. The clone retained 2,593 contacts, 7,526 messages, eight workflows and 1,781 runs. No previous stable release was available. |
| AMD64 | A Docker image built successfully at the earlier packaging milestone. The cloud Docker VFS driver duplicated the runtime per container and exceeded local disk capacity. The final four-service Compose check used a QA override with read-only mounts for the extracted Node runtime and updated standalone application, plus a loopback database test port. The migrator exited 0. Database, web, API and worker health passed with non-root application processes. An unmodified final image installation remains open. |
| ARM64 | QEMU AArch64 executed the ARM64 Node 24.24.0 runtime, migration, web, API, worker, login and channel listing. The transpiler and database were AMD64. This verifies a limited emulated process path. Native ARM64 image build and deployment remain open. |

## Conditions for a release decision

1. Resolve the product gaps in [D02–D04](DEFECTS.md) for the requested scope. Keep restricted features disabled until their contracts are verified.
2. Complete the provider checks in E01–E05 with authorized test identities and real controlled recipients. Record approvals, release versions, failure paths and evidence without secrets or personal messages.
3. Pass clean AMD64 and ARM64 installations without the verification override. Rehearse native upgrades, worker loss, proxy failure, rollback and backup restoration including object versions. Run sustained representative traffic.
4. Review tenant isolation, administration, authentication, privacy, logging, key recovery and external data processors independently. Test assistive technology and supported browsers manually.
5. Repeat all automated suites, dependency and secret checks against the release commit. Update this report before tagging a release.
