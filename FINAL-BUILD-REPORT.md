# Ownvero V1 development build · 14 December 2026

**Result — verified for isolated internal evaluation. The full programme remains incomplete.** No public deployment or commercial release. [Release decision](RELEASE-STATUS.md) · [Start testing](INTERNAL-TESTING-GUIDE.md) · [Continuation](BUILD_PROGRESS.md)

## Source and scope

Recovered main at `e0272245bf43e38657f428c986986b9d62e0006b` and six later commits through `473206b47c7fd021fdc05e7de17d5c4d5053d5b0`. The development branch is `dev/ownvero-v1`. Six independent worktrees were integrated into the existing Next.js, TypeScript, Fastify, PostgreSQL and worker application. Runtime checkpoint `8abe153134c4b4a35f677a761147cf82fde8c226` produced the final images. The demo port and packaging correction is in `cfdb009`. The delivery manifest identifies the final documentation-inclusive commit and image IDs. All execution was local.

- Added Instagram rule routing, multiple independent account and media filters, subscription and scope evidence, selective event handling, safer retries, erasure and receipt reconciliation. A signed synthetic reel comment led to a private response, qualification, reviewed reservation, CRM outcome and cancellation. No provider login or message was sent.
- Extended Studio, the durable worker, shared inbox and contact controls. Added editable instruction-based drafts, 41 independently exercised templates, scheduling, version recovery, fair claims, interruption tests, reviewed merges and consent safeguards.
- Added specialist agents, knowledge revisions and optional local embeddings. Added a native sales calendar, catalogue, inventory reservations, pipeline, reviewed checkout links, Stripe evidence, attribution and a configurable funnel.
- Added local sample businesses, Growth and Sales pages, better keyboard and theme behaviour, a private no-login profile and optional scoped handoffs. [Engineering references](docs/RESEARCH.md) and [comparison](COMPETITIVE-MATRIX.md) record the external evidence.

## Verified results

| Check | Observed result |
|---|---|
| Baseline | 88 unit and 75 PostgreSQL tests passed before extension. |
| Final regression | Strict TypeScript passed. 140 unit, 130 PostgreSQL integration and six installer cases passed with zero skipped. |
| Browser integration | Two standalone Chromium cases passed for cross-origin website chat and mobile Instagram management. |
| Browser journeys | 22/22 per engine across runs. The final packaged Chromium demo passed both 11-case batches. Firefox passed 22 in one run. WebKit passed 21 initially and then passed both workspace cases after the contrast fix. Browser contexts used local synthetic accounts. |
| Accessibility | Automated axe WCAG 2.0 and 2.1 A/AA rules on 14 screens at 1440 px light and 390 px dark. Each engine had a passing workspace scan. No human certification. |
| Builds | Ordinary Next production build, standalone Linux AMD64 image and separate PGlite demo build passed. The hosted-demo build step produced one isolated sample workspace, 2,593 contacts, 41 flows and zero stored connection secrets. No hosting action. |
| Installation | 25 migrations. Blank protected installation and idempotent second setup, scoped runtime RLS, session separation and worker claim passed. Docker archive reload and clean offline startup returned one protected workspace, zero demo workspaces and zero contacts. |
| Recovery | Encrypted backup, wrong-key rejection, disposable verification, restore to a separate database, diagnostics and a quiesced Compose upgrade passed on a local test stack. |
| Capacity | Three PostgreSQL scale runs through one million initial contacts, a 60.68 s engine workload and 15.15 s smoke run. [Measurements](PERFORMANCE-REPORT.md). |
| Supply chain | Source and image SBOMs, effective image scans, licence lists, available notices and SHA-256 digests accompany the kit. See [security report](SECURITY-REPORT.md) for tool limits. |

Initial failures were retained in the engineering record. They included container certificate trust, test-only imports in the production build, an invalid foreign-key fixture, keyboard access to a scrolling region, an opacity transition, login-rate throttling during rapid browser starts and a Docker bridge with no published port. The test data now respects the production FK and verifies erasure. Server rate limits were preserved. The no-login path is limited to the synthetic profile.

## Distribution and open work

The internal handover has a source archive, a Linux AMD64 offline kit, separately loadable images, a checksum manifest, synthetic screenshots, measurements, licences and scan results. Generated credentials, databases, backup files and provider tokens are excluded. Install from [the testing guide](INTERNAL-TESTING-GUIDE.md). Source review and automated checks establish no right to redistribute commercially.

The operator reports full Instagram permissions. This environment had no preconnected authorised testing setup and consenting recipients. Live delivery, token refresh, partner access, external services and human activation speed remain unverified. The [capability matrix](FEATURE-COMPLETION-MATRIX.md) lists limits including follower events, TikTok Business provisioning, advanced WhatsApp onboarding, remote calendar and stock sync, payment adjustments, model evaluation and bidirectional Ownvero synchronisation. Native ARM64, long endurance and independent security and redistribution reviews remain open. Follow the [acceptance record](PROVIDER-ACCEPTANCE.md) and [defect register](DEFECTS.md).
