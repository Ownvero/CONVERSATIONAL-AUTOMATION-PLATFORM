# Build status

**Historical checkpoint.** See the [current status](RELEASE-STATUS.md), [current capability matrix](FEATURE-COMPLETION-MATRIX.md) and [measured results](FINAL-BUILD-REPORT.md) for `dev/ownvero-v1`. Dates, verification and open items below describe earlier builds.

## 14 December 2026 · V1 completion candidate (`dev/v1-completion`)

The V1 completion branch (`dev/v1-completion`, branched from verified `main` commit `e027224`) delivers the full V1 conversational automation platform across all 6 target areas with **zero new external npm dependencies** and **two append-only idempotent PostgreSQL migrations** (`100_v1_security_inbox.sql`, `110_v1_channels_engine_crm.sql`):

1. **Channel Infrastructure** (`1f915fb`): Versioned provider capability registry (`2026.12.v1`), 6 canonical lifecycle states, multi-rule Instagram rules with post/reel specificity and intent matching, Click-to-Ad entry point normalization, parameterized WhatsApp templates (`{{1}}..{{n}}`), gated Embedded Signup, and gated TikTok Business Messaging v1.3 adapter contract.
2. **Automation Studio & Durable Engine** (`6a90d72`): Guided Automation 3-step creator wizard, 33 independently validated cross-channel templates, 17th block kind (`approval`), unresolved-variable warnings, multi-trigger `secondaryTriggers`, business-hours delays/conditions, HTTP retries, fair workspace scheduling, per-contact rate limits & collision policies, and recurring schedules.
3. **Unified Inbox** (`058c73d`): Saved views, folders, per-priority SLA response targets & breach badges, workspace-scoped internal note `@mentions` (never leaked externally), automation run traces in sidebar, optimistic concurrency (HTTP 409), and keyboard-first shortcuts (`/` `j` `k` `r` `t` `e` `?`).
4. **Contacts, Consent & Campaigns** (`090bef5`): Purpose-specific consent (`marketing`, `transactional`, `support`, `service_updates`), custom CSV column mapping & dedupe update mode, campaign exclusion filters, quiet-hours deferral, admin approval gate (`pending_approval` -> `campaigns/approve`), and recurring campaign scheduling.
5. **Account Security & Self-Hosted Operations** (`bf136ee`): Pure Node RFC 6238 TOTP MFA, 10 single-use recovery codes, active session listing & revocation, admin-issued 1-hour password reset links (`/#reset/<token>`) + offline operator CLI (`scripts/reset-password.ts`), expiring & atomically rotatable API keys, zero-downtime `MASTER_KEY_PREVIOUS` key-ring rotation (`scripts/rotate-keys.ts`), and `deploy/verify-backup.sh`, `deploy/upgrade.sh`, `deploy/diagnostics.sh`, `deploy/uninstall.sh`.

**Release boundary:** This candidate is pushed to private development branch `dev/v1-completion` only. No stable release has been tagged, `main` has not been modified, and no live external provider delivery or native ARM64 host installation is claimed. See [RELEASE-REPORT.md](RELEASE-REPORT.md), [FEATURE-PARITY.md](FEATURE-PARITY.md), [DEFECTS.md](DEFECTS.md), and [BUILD_PROGRESS.md](BUILD_PROGRESS.md).

## 12 December 2026 · team package

The separate Instagram installation now opens with a setup checklist, worker status and an interactive, local GUIDE example. Delivery counts are based on stored activity, scoped to the workspace. Inbox drafts, search, autosave recovery, protection against a workspace change in a second tab, and transactional worker retries are included. The package needs no new database migration.

For a clean installation open [START-HERE.html](START-HERE.html). Existing operators should use [the upgrade instructions](docs/instagram-live.md#8-troubleshooting-and-operations). The public demo remains unchanged. The [release report](RELEASE-REPORT.md) separates local evidence from the outstanding real Instagram acceptance test.

## Earlier Instagram pilot update

A [separate installer](docs/instagram-live.md) provides empty local and HTTPS server setups. The private app and worker used a dedicated PostgreSQL cluster with demo mode off. Sign-in survived database and service restarts. A signed comment reached the activity log and Inbox in a Chromium test with mocked Meta requests. No live Instagram connection or delivery was verified. This update supersedes older Instagram and hosted Inbox status below.

---

**11 December 2026 · 1.0.0-dev.1 · Staging evaluation only**

The authorized destination is [kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM](https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM) on `main`. The initial checkout and remote were empty. The initial comparison and architecture plan preceded code. The application is an independent implementation.

## Milestones

| Commit | Scope | Evidence |
|---|---|---|
| `1e9e958` | Baseline research, licensing observations, acceptance matrix and phased plan | [Source review](docs/RESEARCH.md) and [feature comparison](FEATURE-PARITY.md) |
| `6003e71` | PostgreSQL foundation, tenant boundaries, authentication support, cryptography and policy | Migration, core and policy tests |
| `ea4f637` | Inbound events, workflow engine and builder, inbox, contacts, campaigns, AI, external interfaces and console | Initial integrated pass with 53 unit tests, 49 database tests and a widget browser case |
| `6b0f73b` | Non-root application image, independent services, installer, separated database roles and encrypted backups | Docker image build, runtime role check and restore drills |
| `9ad3568` | Facebook Page comments, TikTok Display API, LINE, Viber, public feeds and cross-network lead capture | Signed fixtures, attribution, revocation, receipt and interface tests |
| `614d749` | Stable template names and active sample selection by ID. Facebook quote journey in Chromium. | Fresh demo setup twice, nine correct workflows, 11 full browser journeys and 24 accessibility scans |
| `1f915fb` | V1 Channel Infrastructure: versioned capability registry, 6 lifecycle states, multi-rule Instagram, parameterized WhatsApp templates, Click-to-Ad referrals, gated TikTok Business Messaging | 78 unit + 66 integration checks |
| `6a90d72` | V1 Automation Studio & Durable Engine: Guided Automation wizard, 33 validated templates, approval gate, business hours, fair scheduling, collision & rate policies | 82 unit + 24 studio/engine integration checks |
| `058c73d` | V1 Unified Inbox: saved views, folders, SLA targets, workspace-scoped `@mentions`, automation traces, keyboard shortcuts, HTTP 409 concurrency | 82 unit + 8 inbox integration checks |
| `090bef5` | V1 Contacts, Consent & Campaigns: purpose-specific consent, CSV mapping/dedupe, exclusions, quiet hours, admin approvals, recurring schedules | 85 unit + 10 CRM/campaign integration checks |
| `bf136ee` | V1 Account Security & Self-Hosted Ops: TOTP MFA, recovery codes, session revocation, password recovery, expiring/rotatable keys, `MASTER_KEY` rotation, ops scripts | 88 unit + 75 integration + 6 installer + 1 widget + clean `test/install.mjs` + full Playwright E2E + production & demo builds |

## Resume work

1. Run the unmodified Docker Compose installation (`deploy/init.sh`, `docker compose build`, `deploy/verify-backup.sh`, `deploy/upgrade.sh`) on clean native AMD64 and ARM64 hosts with adequate disk storage (D01).
2. Obtain reviewed provider grants and authorized test accounts for Meta (Instagram, Messenger, WhatsApp — E01), TikTok Business Messaging (D02/E02), and Telegram/LINE/Viber/Resend/Twilio (E03). Execute controlled live acceptance journeys and record verified evidence without secrets or customer data.
3. Complete independent security, privacy, accessibility, and sustained load reviews before promoting `dev/v1-completion` to `main` or tagging a stable V1 release.
