# Ownvero Chat 1.0.0-rc.2 · internal build report

14 December 2026 · **Ready for isolated local evaluation. Mandatory live Instagram acceptance remains blocked.** [Gate decisions](RELEASE-STATUS.md) · [Acceptance matrix](INTERNAL-ACCEPTANCE-MATRIX.md) · [Testing guide](INTERNAL-TESTING-GUIDE.md) · [Remaining defects](DEFECTS.md)

## Lineage and changes

Fetched the repository and compared branch history. The current work descends from main at `e0272245bf43e38657f428c986986b9d62e0006b`, through `dev/v1-completion` at `473206b47c7fd021fdc05e7de17d5c4d5053d5b0` and `dev/ownvero-v1` at `bfd858e76907551977e5ab4b955b1655275ce0c7`. The latter was the most advanced verified ancestor. The repository does not independently certify completion of either earlier prompt. Previously reported features were reconciled with tests and remaining gaps. Work continued on [dev/ownvero-v1-rc2](https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM/tree/dev/ownvero-v1-rc2).

Six independent worktrees covered Instagram, secondary channels, agents, product journeys, access and privacy, and durable execution. The Next.js, API, worker, PostgreSQL and workflow architecture remains in place. RC2 adds migrations 130, 134 and 134b without modifying existing migrations. Review the [upgrade effects](docs/security-review.md) before applying them.

| Reference | Contents |
| --- | --- |
| `d78993b1febc440bbb60640bb841b5cacf6815be` | Tested image source, application version, isolated demo, worker monitoring and optional operator SMTP. |
| `5ae2d0ed21dcf59e814f3a9b9e1d50a11743203b` | Object-storage test, browser launcher, assertions, first-run guide and operator instructions. |
| `563e97ec2fdd69b7a2232181010a3321eac7997e` | Verification records, frozen image IDs, checksums and assembly script. |
| Kit BUILD.txt and PACKAGES.sha256 | Exact final documentation and source commit and all three outer SHA-256 digests. The source tar also records its commit in the Git archive header. |

## Locally observed results

| Check | Outcome |
| --- | --- |
| Build | TypeScript, production Next.js, isolated embedded demo build, digest-pinned application and PostgreSQL images passed. Host Node 24.22.3, packaged Node 24.24.0, Next.js 16.5.1 and PostgreSQL 17.12. |
| Regression | [Recorded counts](evidence/rc2/measurements/test-counts.json) show 154 unit, 157 PostgreSQL integration, six installer and two focused Chromium checks passed with no skips. Fresh setup repeated migrations and provisioning and confirmed restricted worker access and RLS. Nine security baseline checks detected 12 deliberate changes. |
| Browser acceptance | Playwright 1.66.0 ran 28 scenarios each on Chromium 156.0.8078.79, Firefox 162.0 and WebKit 27.2. Route checks returned no recorded errors or axe violations across 14 routes at desktop and mobile widths. Tablet, keyboard, reduced motion and magnification checks are partial accessibility evidence. The installation guide controls also worked in all three engines using local HTML fixtures. |
| Product journeys | [30 timed steps](evidence/rc2/measurements/journeys.jsonl) across the three browsers cover typed creation, editing, simulation, rollback, agent configuration, takeover, qualification, native booking, campaign review and replay. The separate scripted post rule activated in 4.092 s on an existing synthetic session. A new user's live activation time remains unknown. |
| AI | [First blind evaluation](docs/ai-evaluation.md) measured correct intent 32/32, expected quote and source 20/20, abstention 13/16 and escalation 13/13. All 123 fixed cases passed development and replay after corrections. A fresh independent holdout is still needed. |
| Recovery | [PostgreSQL drill](evidence/rc2/measurements/recovery.jsonl) included real database termination and restart, encrypted restoration, restored RLS, withheld external repeats, concurrent workflows and broadcasts, two exclusions and a dead-letter alert. External providers were isolated. |
| Scale | [Measurements](PERFORMANCE-REPORT.md) cover 10k, 100k and 1M contacts, up to 10M messages. Both the failed contention run and later passes are retained. 600 seconds of endurance measured. No day or week result. |
| Distribution | Clean Linux AMD64 demo and protected Compose runs passed. Reloaded the archive with pulls and builds disabled. All four services were healthy, 28 migrations were present and the protected profile contained one workspace, zero demos and zero contacts. Checked diagnostics and stopped both stacks. |
| Additional architectures | User-mode QEMU on the pinned ARM64 bases ran Node and the PostgreSQL version command. Bundled editor, gallery, studio and channel tests passed 66/66 on emulated ARM64 Node. No full ARM64 installation or native macOS or Windows host was available. |
| Supply chain | [Licence inventory](LICENCE-REGISTER.md) and [security scope](SECURITY-REPORT.md) describe the audits, coverage, two reviewed historical placeholder findings, unavailable assertions and remaining clearance. |

The Chromium suite used the Compose demo. Firefox and WebKit used separate local production server processes with API, worker and PostgreSQL fixtures. The browser host supplied unpacked Linux libraries and skipped Playwright's host library preflight for those two engines. The first run identified an obsolete TikTok wording assertion. The revised test checks that Login Kit does not grant DMs and a separate grant is required. All three suites then passed. The [UI measurements](docs/experience-acceptance.md) include an earlier standalone run and test limitations.

## Private delivery

The offline kit includes the source, frozen Docker images, [image identities](evidence/rc2/images.txt), the [image archive digest](evidence/rc2/images.sha256), SHA256SUMS, SBOMs, scan reports, licence information, synthetic screenshots and measurements. Use [the packaging script](deploy/package-internal.sh) with the exact reviewed inputs to reproduce the archives. A fresh rebuild can change image bytes. The packages are workspace deliverables. The development branch stores the versioned source, reports and evidence. No stable release or public asset was published.

No external account sign-in, credential collection, live provider request, public endpoint creation, customer send, payment or partner write was performed. Instagram is reported authorised. The missing evidence is a designated connected installation, a consenting test pair and observed provider behaviour. See [the live acceptance ledger](PROVIDER-ACCEPTANCE.md) and [full feature matrix](FEATURE-COMPLETION-MATRIX.md).
