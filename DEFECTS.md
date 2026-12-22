# Defects and outstanding work

## Active branch · dev/ownvero-v1-rc2 · 14 December 2026

RC2 supersedes the earlier candidate where new evidence is provided. Earlier open entries V1-09 through V1-12 still apply unless narrowed here.

| ID | Status | Finding and verification |
| --- | --- | --- |
| R2-01 | Fixed locally | Concurrent TOTP reuse, undated keys, revoked administrator credentials or actions surviving reappointment, reset links surviving access changes, private notes in portable data and cross-workspace attachment references. [Seven reproductions and 12 mutations](docs/security-review.md). |
| R2-02 | Fixed locally | A PostgreSQL connection loss between statements could terminate the process. During overlapping broadcast delivery, workers could acquire locks in opposing order. Handling the broken client and ordering admitted batches by identity passed the [crash drill](docs/reliability-drill.md). |
| R2-03 | Fixed locally | Stale pilot restrictions, configuration changes and provider recipient mismatches could consume or misclassify a private reply. [Provider evidence](PROVIDER-ACCEPTANCE.md). Real account acceptance remains open. |
| R2-04 | Fixed locally | Unsupported provider operations, stale authorisations and capability labels required tighter gating. Tests now check the separate partner contract and disabled Login Kit messaging directly. See [secondary channels](docs/channel-acceptance.md). |
| R2-05 | Fixed on replay | Three unsupported questions returned irrelevant cited quotes on the first blinded set. Updated matching safeguards passed regression. New unseen data required for generalisation. |
| R2-06 | Fixed locally | Missing simulator contacts, inaccurate booking, payment and campaign labels, and toast contrast. See [experience checks](docs/experience-acceptance.md). |
| R2-07 | Partial | Team and contact filters were too slow at scale. Migration 130 adds indexed tenant tags and team lookup. Shared CPU saturation still causes missed targets. See [measurements](PERFORMANCE-REPORT.md). |
| R2-08 | Operational restriction | Simultaneous migrations on separate test databases in one PostgreSQL cluster raced on ALTER ROLE and gave XX000. Sequential rerun passed. Use one dedicated cluster per installation, serial provisioning and one set of role credentials. |
| R2-09 | Mitigated | The 100-message history generator hit a statement timeout at 450,000 contacts while other loads ran. Smaller committed batches and a guarded resume completed the 10 million message corpus. |
| R2-10 | Open gates | No connected live pilot, native ARM64 or Desktop installation, full-day or full-week observation, native assistive technology review or independent distribution approval. Local object storage and SMTP fixtures cannot close external integration gates. |

## Earlier candidate · dev/ownvero-v1 · 14 December 2026

The older entries below record historical findings. The following table supersedes conflicting statements about this candidate.

| ID | Status | Finding and evidence |
|---|---|---|
| V1-01 | Fixed locally | Some active Instagram message, referral and story rules could never fire. Event routing, comment ID variants, media filters, scope checks and deduplication are covered in the rule regressions. Review paused old rules before intentionally activating them. |
| V1-02 | Fixed locally | An administrator could affect a password shared across workspaces. Recovery now requires the intended membership, old recovery links are invalidated and concurrent MFA/recovery checks are guarded. |
| V1-03 | Fixed locally | Rotation targeted a missing field and could omit sealed data. The owner transaction iterates encrypted fields and refuses incomplete external file rotation. |
| V1-04 | Fixed locally | An older upgrade path used the wrong port and role. The Compose upgrade verifies a quiesced backup, migrates with the owner role and waits for health. |
| V1-05 | Mitigated | A network failure can leave an unknown provider write. Safe evidence checks and quarantine prevent blind retries. Some providers still require a manual investigation. |
| V1-06 | Fixed locally | Overlapping reservations, stale CRM merge previews, changed checkout settings, duplicate callback outcomes and stale handoffs now have transactional guards. |
| V1-07 | Fixed locally | Mobile attribution scrolling required keyboard access. A WebKit check caught low contrast during an opacity transition. The wrapper is focusable and buttons now regain contrast immediately. |
| V1-08 | Fixed locally | An internal-only Docker bridge reported a healthy demo with no browser port. A second web-only network and explicit loopback port check resolved it. |
| V1-09 | Open | No loaded authorised Instagram account and consenting pair for live acceptance. Follow automation lacks a confirmed event contract. TikTok partner onboarding and WhatsApp multi-account and coexistence coverage remain incomplete. |
| V1-10 | Open | Native ARM64, multi-day endurance, optional object storage, external calendars, stock sync, payment reversals, fulfilment and complete two-way counterpart sync remain unverified or absent. |
| V1-11 | Open | Validate or remove historic orphaned Instagram attempts under an approved retention process. External encrypted objects need their own rotation procedure. Full privacy, accessibility, security and redistribution reviews remain outstanding. |
| V1-12 | Open | Direct API publication can retain offline workflows. UI review flags missing integrations. Runtime delivery still enforces provider policy. Natural language, reports and specialist tools have the boundaries listed in the [feature matrix](FEATURE-COMPLETION-MATRIX.md). |

## Historical register

### 14 December 2026 · V1 completion candidate (`dev/v1-completion`)

- **Account security (D06 mitigated in software)** — Implemented RFC 6238 TOTP MFA, 10 single-use hashed recovery codes, active session listing and revocation, admin-issued one-hour single-use password reset links (`/#reset/<token>`), offline operator password recovery (`scripts/reset-password.ts`), expiring & atomically rotatable API keys, and zero-downtime `MASTER_KEY_PREVIOUS` key-ring rotation (`scripts/rotate-keys.ts`). Independent external security audit and customer ingress hardening remain required before live customer deployment.
- **TikTok Business Messaging (D02 contract implemented, live gate remains)** — Implemented the official TikTok Business Messaging v1.3 inbound normalization and send contract (`src/server/channels.tiktok.ts`, `src/shared/channel-registry.ts`), strictly gated by documented geographic eligibility (blocking EEA, UK, CH, US unless officially permitted), business account status, and partner approval (`TIKTOK_BUSINESS_MESSAGING_APPROVED=true`). Live sends remain disabled by default until real TikTok partner approval and live sandbox verification succeed (see E02).
- **WhatsApp, Instagram, Studio, Inbox, CRM & Ops** — Added versioned provider capability registry (`2026.12.v1`), 6 canonical channel lifecycle states, multi-rule Instagram rules with post/reel specificity and intent matching, Click-to-Ad entry point normalization, parameterized WhatsApp templates (`{{1}}..{{n}}`), Guided Automation wizard, 33 independently validated templates, approval-gate workflow nodes, fair workspace scheduling, per-contact execution limits & collision policies, Inbox saved views/folders/SLA/`@mentions`/automation traces/keyboard shortcuts, purpose-specific consent, custom CSV mapping & dedupe updates, campaign exclusions/quiet hours/approvals/recurrence, and self-hosted backup-verify/upgrade/diagnostics/uninstall scripts.
- **Unchanged open external gates** — No live third-party provider sends, partner approvals, or native ARM64 host installs were fabricated or attempted. All external provider gates (E01–E05) and native dual-architecture Docker host verification (D01) remain honestly open.

## 12 December 2026 · reliability fixes

- **Inbox** — The read toggle submitted the inverse flag. It now sends the intended state. A newer inbound message prevents an older read or resolve action from consuming it. Drafts are scoped to workspace, user, thread and message type.
- **Workspace switching** — Browser cookies are shared across tabs. The API checks the workspace and user displayed in the app before returning data or applying actions. A mismatch requires a reload.
- **Saving and retrying** — Undo could appear clean while a workflow save was pending. Pending saves and revision conflicts now block unsafe transitions. Workers recheck claims and commit delayed retries with their queue state. An interrupted attempt of unknown outcome requires investigation.
- **Outstanding** — Browser checks cover Chromium. Other browsers, a fresh Docker installation on the target machine, real Meta authentication, event delivery, rate limits and recipient delivery remain to be verified. No real sends were requested or attempted during this update.

## Earlier Instagram pilot update

- The hosted sample Inbox returned 404 across replicas because a session was associated with different synthetic row IDs. Source now derives those IDs from the browser session and carries bounded read marks. Two independent servers returned 200 and the same unread count on retest. Other sample edits remain temporary. This fix has not been redeployed to the public demo.
- Real Unified Login approval, live events, recipient-specific Meta errors, delivery and public replies remain unverified. A public HTTPS hostname, approved business setup, real link and consenting test participant are required. See the [pilot acceptance steps](docs/instagram-live.md).

---

Reviewed 14 December 2026 on branch `dev/v1-completion`. **Blocker** prevents a production recommendation for the stated scope. **High** means significant product or operational risk. **Medium** describes a narrower limitation. Local tests are recorded in the [release report](RELEASE-REPORT.md).

## Product and operations

| ID | Impact | Open issue | Safe use and exit condition |
|---|---|---|---|
| D01 | Blocker | The final native Compose image has not completed an unmodified install on both CPU architectures. Docker VFS exhausted the available cloud disk during a multi-container run. | Current QA used clean PostgreSQL 17 `test/install.mjs` verification, read-only mounts and an ARM64 emulation check. Build the reviewed commit on clean native AMD64 and ARM64 hosts with adequate storage. Pass install, restart, browser, backup, upgrade and restore on both. |
| D02 | Blocker (External Gate) | TikTok Business Messaging v1.3 adapter contract, geographic/approval gates (`checkTikTokMessagingEligibility`) and fixture tests are implemented, but no live TikTok Business Messaging partner approval or live sandbox verification exists yet. | Keep Business Messaging disabled (`TIKTOK_BUSINESS_MESSAGING_APPROVED` unset) by default. Obtain official TikTok Business Messaging approval for an eligible region/account, then pass a real controlled journey. Login Kit and tracked links alone do not satisfy live DM delivery. |
| D03 | High | Ownvero CRM journey and analytics exports are one way. Contact deletion, permission, campaign and deal updates do not round-trip. | Coordinate withdrawal and deletion separately. Require versioned, authorized write and read interfaces, identity mapping, conflict handling and reconciliation tests. Never reuse console cookies. |
| D04 | High | Product recommendations are configured suggestions. A booking request or a saved payment URL does not confirm a transaction. | Use a merchant-controlled site and manual verification. Add provider-specific inventory, calendar and payment adapters with verified confirmations and duplicate handling before claiming native transactions. |
| D05 | High | A remote system may accept a request immediately before a failure. There is no general exactly-once guarantee for external effects. | Review uncertain sends and HTTP calls before replay. Test interruption and reconciliation on every provider. Generic webhook receivers must deduplicate by event ID. |
| D06 | Medium (Residual) | Built-in TOTP MFA, recovery codes, session revocation, password recovery links, expiring/rotatable API keys and zero-downtime `MASTER_KEY` rotation are now implemented and verified locally; however, deployments still rely on a trusted runtime, private database, ingress TLS and independent security review. | Use separate installations for separate trust boundaries, enforce MFA for administrators, protect access at ingress, rehearse backup verification (`deploy/verify-backup.sh`) and key rotation (`scripts/rotate-keys.ts`), and complete an independent security audit before production customer traffic. |
| D07 | High | Customer data can remain in exports, event identifiers, backups, provider systems and old object versions. | Define retention, erasure, lawful use, mailbox verification and opt-out recovery procedures. Confirm removals with each downstream operator. |
| D08 | Medium | Local vector ranking is lexical. Translation and broader language generation depend on an enabled external or local model. Agent instructions cannot guarantee safe responses. | Start with approved exact passages. Review each agent and model against multilingual safety and retrieval cases. Handle sensitive operations manually. |
| D09 | Medium | Reporting uses retained data, single-touch attribution and form loads. Repeat visitors and bots can change rates. | Do not interpret visits as unique viewers. Reconcile against source transactions and use warehouse reporting where multi-touch analysis is required. |
| D10 | Medium | Anonymous widget continuity depends on browser storage. Visitor file uploads and authenticated customer binding are absent. | Do not approve account actions based on a widget identity. Test real site embeds, storage blocking, keyboard and screen reader use on target browsers. |
| D11 | Medium | Only internal development upgrades and bounded local load tests have run. There is no previous stable production release to exercise. | Complete a deployment-specific soak, restore with the actual object store, fault drills and a rehearsal against the supported prior release when one exists. |

## External gates

| ID | Access or evidence required | Current boundary |
|---|---|---|
| E01 | Approved Meta apps, professional Instagram account, authorized Page, WABA, test phone and recipients | Both comment-to-lead journeys use local fixtures. Verify Graph version, scopes, timestamps, sender ID continuity, private replies, delivery, WhatsApp template approval and revocation. Restricted follower and Live features remain unavailable. |
| E02 | Approved TikTok Login Kit and Display API grants, account, signed callbacks and separate Business Messaging terms | Profile and video contracts tested with fixtures. Token renewal, real callback routing and revoke require authorized staging. See D02. |
| E03 | Telegram, LINE, Viber, Resend, Twilio and YouTube credentials, registrations and authorized endpoints | Official API fixtures only. Confirm message formats, media, cancellation, receipts, opt-out, quotas and public read access as applicable. The public Bluesky response check covers one profile and feed. |
| E04 | Ownvero tenant credentials and versioned counterpart contracts | Confirm signed delivery, read scopes, CSV exchange and field mapping in each authorized system. See D03. |
| E05 | Customer-approved inference endpoints, production object storage and test websites | Provider fixtures, a loopback model stub and a local S3-compatible service passed. Model behavior, live ingestion, cloud permissions and storage lifecycle still need validation. |

## Issues corrected during verification

| Symptom | Correction and regression evidence |
|---|---|
| Adding a Facebook template shifted sample names and active states | Use template IDs and names. Initialize a fresh sample database twice and run both editor journeys. |
| A stale draft response could conflict with pending edits | Revision-based save queue, explicit conflicts and draft recovery tests in `test/editor.integration.ts`. |
| Late unsubscribe or large numeric message tokens could misroute provider state | Persist revocations independently of arrival order and preserve Viber token digits. Social unit and integration tests cover both. |
| Large contact setup timed out and overlapping DDL blocked work | Index suppression checks, adjust audience planning, bound migration lock waits and rerun the isolated 100,000-contact case. |
| Form controls, dashboard charts and workspace navigation exposed accessibility issues | Correct names and semantics, then rerun the desktop and mobile axe checks. No flagged violations on the final 24 scans. |
| The same external effect could be retried after interruption | Persist send intent and HTTP reservations. Tests cover interrupted transactions, expired claims and quarantine. Residual uncertainty is tracked in D05. |

There were no skipped or failing cases in the final core suite. Unverified capabilities remain open regardless of that result.
