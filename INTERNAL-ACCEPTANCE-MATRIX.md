# Internal acceptance matrix · 1.0.0-rc.2

14 December 2026. Use with the [feature inventory](FEATURE-COMPLETION-MATRIX.md), [operator scenarios](INTERNAL-TESTING-GUIDE.md) and [live evidence requirements](PROVIDER-ACCEPTANCE.md).

**VERIFIED** means the named check passed within its stated scope. **PARTIAL** means incomplete coverage or an observed miss. **MISSING** indicates an absent feature or result. **BLOCKED** means a necessary dependency or authorisation was unavailable. **NOT APPLICABLE** means that the row has no external acceptance step. Every result is for synthetic data unless the row explicitly identifies another source. No third-party live acceptance is claimed.

| Programme requirement | Implementation | Local test or fixture | Live or independent gate | Evidence and next acceptance action |
| --- | --- | --- | --- | --- |
| 1–2 Git history, architecture, licences and pinned foundations | VERIFIED | VERIFIED | NOT APPLICABLE | Preserve RC1 and earlier checkpoints. Review [source pins](docs/RESEARCH.md) and [licences](LICENCE-REGISTER.md). |
| 3 Prior evidence and defect reconciliation | VERIFIED | PARTIAL | NOT APPLICABLE | [Defect register](DEFECTS.md) lists reproduced regressions and remaining journeys. Prior reports remain in Git. |
| 4 Instagram professional accounts, selection, OAuth state, scopes, token renewal, disconnect and reconnect | VERIFIED | VERIFIED | BLOCKED | [Account checks](docs/instagram-live.md) require a preconnected restricted account. Verify actual grants and portfolio removal separately. |
| Post and reel triggers, text, phrases, deterministic intent, content selection, competing rules, one private reply and public replies | VERIFIED | VERIFIED | BLOCKED | [Rule test](test/instagram-rules.integration.ts) and browser activation. Require one received DM and verified provider references per test. |
| Stories, mentions, direct messages, rich replies, starters, referrals and ad attribution | PARTIAL | PARTIAL | BLOCKED | Confirm selected events, attachment types, permitted destinations and reply windows individually. |
| Instagram Live and follower automation | PARTIAL | PARTIAL | BLOCKED | Live is gated on entitlement and a current broadcast. Follow-to-DM is MISSING without a supported event contract. |
| Lead magnet, contact capture, AI, takeover, routing, opt-out, follow-up, appointment, sale and content conversion | PARTIAL | VERIFIED | BLOCKED | A local signed creator journey confirms an appointment in CRM. Payment and AI use separate fixtures. Reconcile provider IDs and opt-out races in staging. |
| Expired or changed credentials, stale scopes, rate limiting, delivery receipts, duplicates and unknown writes | VERIFIED | VERIFIED | BLOCKED | Use the restricted reconciliation checklist. Do not resend an ambiguous effect. |
| 5 Page comments, Messenger referrals and messages, WhatsApp onboarding, templates, media and receipts | PARTIAL | VERIFIED | BLOCKED | [Provider contracts](docs/channel-acceptance.md). Verify account, number, positional variables, media limits and revocation. |
| TikTok discovery, attribution and separate partner messaging | PARTIAL | PARTIAL | BLOCKED | Discovery does not grant DM access. Partner grant provisioning and live payload verification are outstanding. |
| Telegram, LINE, Viber, email and SMS | PARTIAL | VERIFIED | BLOCKED | Test each supported inbound and outbound format, signed callback, account binding and removal in its own sandbox. |
| Website chat, first-party thread and agent response | VERIFIED | VERIFIED | BLOCKED | Cross-origin Chromium check. External HTTPS proxy and customer domain acceptance outstanding. |
| 6 Roles, API keys, MFA, recovery, session revocation, tenant access, private notes, exports, media | VERIFIED | VERIFIED | BLOCKED | [Security review](docs/security-review.md) and 12 mutations. Arrange independent assessment. |
| OAuth, webhook authenticity, replay, origin, URL, query, upload and knowledge boundaries | PARTIAL | PARTIAL | BLOCKED | [Security scope](SECURITY-REPORT.md). Require further independent review of untrusted documents, network and browser controls. |
| Consent, suppression, role changes, stale approvals, concurrent editing, deletion, retention and identity merges | PARTIAL | VERIFIED | BLOCKED | Review external replicas and historical orphaned records. |
| Encrypted data, backup integrity, restore and resumed access | VERIFIED | VERIFIED | PARTIAL | Local PostgreSQL restore checked. Rehearse separate off-site object and key recovery. |
| 7 Transactional jobs, leases, retries, waits, schedule, cancellation, concurrency, broadcast locks, quotas, fairness, dead letters | VERIFIED | VERIFIED | PARTIAL | [Engine](docs/engine.md) and [drill](docs/reliability-drill.md). Longer saturation and noisy tenants need observation. |
| Worker loss, database restart, broken transport, duplicate prevention, idempotency, approvals and reconciliation | VERIFIED | VERIFIED | BLOCKED | Process and socket failures exercised locally. Real provider outage evidence unavailable. |
| Monitoring, failure alerts and recovery | VERIFIED | VERIFIED | BLOCKED | [Operator monitor](docs/monitoring.md). Configure the operator's incident service and verify authorised relay delivery. |
| 8 Scale, concurrent inbox, bursts, schedules, resource profile and targets | VERIFIED | PARTIAL | NOT APPLICABLE | [Scale report](PERFORMANCE-REPORT.md) includes saturation failures and the RAM-backed maximum. |
| 9 Seven agent presets, tools, budget, escalation, sources, citations, optional embeddings, versioning, reviewed learning | PARTIAL | VERIFIED | BLOCKED | [Agents](docs/ai.md). External model quality and subscriptions remain unaudited. |
| Held-out intent, answer, grounding, abstention, escalation, languages and unsafe instructions | VERIFIED | PARTIAL | BLOCKED | [Frozen set](docs/ai-evaluation.md). Initial abstention misses preserved. Get an independent new corpus. |
| Guided creation, typed natural-language generation and edits, dependency review | PARTIAL | VERIFIED | NOT APPLICABLE | Supported grammar only. Confirm warning and editable graph before publication. Offline API publication remains possible. |
| Canvas, branching, subflows, templates, version history, rollback, simulation, recovery and replay | VERIFIED | VERIFIED | NOT APPLICABLE | [Studio](docs/editor.md), 41 template paths, dry-run assertions and failed-run repair. |
| 10 Inbox, routing, profiles, search, CRM and conversation signals | VERIFIED | VERIFIED | PARTIAL | [Inbox](docs/inbox.md) and [CRM](docs/crm.md). Review heuristic claims against evidence and downstream privacy. |
| Sales, catalogue, stock, qualification, recommendations, booking, quote, checkout and verified outcome | PARTIAL | VERIFIED | BLOCKED | [Sales](docs/sales.md). Native slots and payment fixtures. External calendar and stock synchronisation and full refund handling are MISSING. |
| Growth, campaigns, creator assets, exclusions, sequences and A/B logic | PARTIAL | VERIFIED | BLOCKED | Inspect preview, timing, opt-outs, approval and single test. No customer broadcast. |
| Acquisition, qualification, revenue, team, AI costs and channel analytics | PARTIAL | VERIFIED | BLOCKED | Check filterable fixed funnel, timestamps and evidence types. No causal attribution or arbitrary funnel builder. |
| Ownvero CRM, Ownvero Leads, Ownvero Sign, Ownvero Rank, Ownvero Automate and Customer Service OS | PARTIAL | PARTIAL | BLOCKED | [Independent exchange contracts](docs/ownvero-exchange.md). No live round trips. |
| All primary routes, four presets, themes, responsive controls, keyboard, accessibility and timed journeys | PARTIAL | PARTIAL | BLOCKED | [Experience record](docs/experience-acceptance.md). Native screen reader, manual zoom and timed human activation remain open. |
| 11 Docker Compose, private first run, generated keys, health, upgrade, rollback and uninstall | VERIFIED | PARTIAL | NOT APPLICABLE | [Operations](docs/operations.md). Linux AMD64 only. Do not purge a real volume for acceptance. |
| Native ARM64, Docker Desktop macOS and Windows | PARTIAL | PARTIAL | BLOCKED | ARM64 emulated component tests only. Clean target host installs are MISSING. |
| Optional SMTP, storage, HTTPS callbacks and authorised inference | VERIFIED | PARTIAL | BLOCKED | Local TLS relay, S3 protocol fixture and model adapters. Check each configured service independently. |
| 12 Independent hosting and no compulsory software subscription, hosted AI or per-contact fees | VERIFIED | VERIFIED | BLOCKED | No commercial terms issued. Provider costs and licensing review are separate. |
| SBOMs, attribution, dependency, image and secret scans | VERIFIED | VERIFIED | BLOCKED | See [licence register](LICENCE-REGISTER.md). Resolve uncertain licences and corresponding source before distribution. |
| 13 Testing kit, source, measurements and checksums | VERIFIED | VERIFIED | NOT APPLICABLE | Validate the external package hash, then the embedded manifest before loading images. |
| Ten-minute endurance and procedures for 24 hours and seven days | VERIFIED | PARTIAL | NOT APPLICABLE | Real elapsed time in the performance report. Full-day and full-week results MISSING. |
| 14 Founder review, independent approval, commercial release | NOT APPLICABLE | NOT APPLICABLE | BLOCKED | Record separate decisions in the [release register](RELEASE-STATUS.md). |

## Founder record

No founder result is recorded. Use a separate signed record for each task with build hash, role, viewport, start and finish, expected outcome, observed result, defect references, reviewer, decision and date. Keep identities, credentials, raw payloads and customer details outside the record.
