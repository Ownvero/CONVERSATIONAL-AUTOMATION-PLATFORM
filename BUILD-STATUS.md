# Build status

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

## Current state

The web, API and worker run independently against PostgreSQL. The isolated preview uses synthetic data and local delivery. A separate non-preview test verified blank workspace creation, authentication, membership and runtime permissions. The final test pass covered 61 unit cases, 53 integration cases, 11 console journeys and one widget journey. Optional pgvector and S3-compatible checks are recorded separately.

[Release report](RELEASE-REPORT.md) records the test conditions, deployment limitations and decision. [Defects](DEFECTS.md) identifies product work separately from provider approval. [API capabilities](API-CAPABILITIES.md) covers the action registry and integration scope.

## Resume work

1. Follow the [developer guide](docs/development.md) on a clean host. Repeat the unmodified Compose deployment on native AMD64 and ARM64. Rehearse upgrades and fault recovery with representative volumes.
2. Obtain reviewed provider grants and authorized test identities. Start with the two comment journeys and the TikTok profile and video flow in the [channel guide](docs/channels.md). Record provider evidence without customer data.
3. Validate counterpart contracts and implement the remaining commercial capabilities. Keep unavailable grants and unsupported actions disabled.
4. Repeat independent security, privacy, accessibility and prolonged workload checks. Update the comparison, defects and release report with evidence before changing release status.
