# Security and privacy verification · 1.0.0-rc.2 · 14 December 2026

Scope is the local development candidate, synthetic tenants, PostgreSQL 17 and the bundled Linux AMD64 runtime. No external account was accessed for provider testing. No public deployment, production assessment or independent penetration test was performed.

## Controls and checks

| Boundary | Implementation and verification |
|---|---|
| Accounts | Passwords, TOTP, hashed recovery codes, session revocation and scoped expiring keys. Recovery links now bind to membership and cannot reset a shared credential from one workspace. Prior reset links were invalidated. [Recovery regression](test/recovery.integration.ts) and [account tests](test/v1-security.integration.ts). |
| Tenancy | Workspace-scoped transactions, RLS and membership checks, stale-tab rejection, isolation of preview sessions and role checks. [Blank installation](test/install.mjs), [workspace](test/workspace.integration.ts), [preview](test/demo-presets.integration.ts) and [inbox](test/v1-inbox.integration.ts) cases exercise representative paths. The migration owner and administrators remain privileged. |
| Inputs | Same-site session checks, scoped OAuth state, exact callback signature bytes, duplicate IDs, origin-restricted widget, file signatures, recipient validation, network destination controls, public form escaping, hidden content removal and source review. Negative tests exercise representative unsafe links, attachment mismatches, forged or malformed callbacks and model instructions. |
| Sending | Recheck state and permissions at dispatch, scoped identities, suppression, takeover, private reply limit, pacing and retry budgets. [Worker interruption](test/jobs.integration.ts) and [socket failure](test/transport-recovery.integration.ts) preserve an uncertain record for review. |
| Credential storage | AES-GCM for sealed application secrets and attachments. Transactional re-encryption covers provider, OAuth, pending callback, gateway and handoff fields. [Rotation tests](test/rotation.integration.ts). External encrypted objects must be handled separately before retiring a key. |
| Data lifecycle | Contact merge checks include appointment overlap and queued handoffs. New activity references cascade on message removal. [Erasure migration](migrations/120b_instagram_erasure.sql) is initially NOT VALID. It enforces new references while permitting legacy orphan rows to remain pending review. |
| Operations | Separate migration and runtime roles. Containers run without application root privileges. The optional database image runs as postgres. Backup preflight checks the digest, decrypts fully and checks integrity before database creation. A disposable restore and separate recovery database succeeded. The wrong key failed before creation. |

## RC2 threat model and verification

Principal trust boundaries are the public callback, operator session, workspace member, API key, job queue, provider adapter, private bucket and backup key. The SQL server administrator and host operator remain trusted. An external participant must never gain tool, approval or workspace authority through a message or a knowledge document.

- The [targeted review](docs/security-review.md) records seven reproduced issues, access changes and migration effects. Nine baseline cases passed on the integrated branch. All 12 intentional changes to access, consent, identity and privacy checks caused their expected test assertions. See [the isolated script](scripts/check-security-mutations.mjs). This is a bounded set of regressions.
- A [loopback object store](test/object-storage.integration.ts) exercised the actual S3 client with synthetic keys. It checked signed request form, denied PUT with retained local ciphertext, successful offload, authorised decryption, cross-workspace ticket rejection, private cache policy, erasure and one garbage collection request. External IAM, bucket version retention and disaster recovery remain operator checks.
- A local TLS relay accepted a test alert. A disconnect after submission led to an uncertain outcome without retry. The [monitor](docs/monitoring.md) exposes aggregate codes and counts. The protected installation and [isolated crash drill](docs/reliability-drill.md) checked restricted database access after provisioning and recovery. The merged recovery drill and installer used 28 migrations. Both access probes confirmed tenant RLS and denied all three forbidden operations.
- Regression coverage includes CSRF, session isolation, API-key scope, TOTP replay, campaign approval, callback integrity, signed downloads, URL policy, upload rules, conflicting sources, model failure and budgets. Source review and these tests do not establish complete XSS, SSRF, redirect, SQL injection, document parser or prompt-injection resistance. Arrange independent verification before opening affected paths to untrusted traffic. No independent security approval has been issued.

## Supply chain

The [licence register](LICENCE-REGISTER.md) describes the AMD64 kit inventories. npm audits reported zero advisories for both production and the full lock. Trivy 0.77.0 returned zero vulnerability records on the source tree including development dependencies, and both final images, with the 13 December 2026 19:11 UTC feed. The scanner warned that Alpine 3.25 was outside its EOL list. Findings depend on package and feed coverage. Gitleaks 8.30.1 flagged two historical generic-key strings in test/v1-channels.test.ts and test/v1-channels.integration.ts at 1f915fb4. Reviewed as non-functional placeholders. No live secrets bundled. Repeat against the final source and refresh feeds before any distribution. Any unresolved critical or high finding blocks the affected release.

## Remaining risk

Keep the preview on loopback. Any local visitor has owner access to synthetic data. On a real installation retain authentication, restrict ingress, use TLS, centralise request limits across replicas, protect backups separately from keys, rotate credentials and redact webhook and token paths. Avoid operational logs containing private content. Test external object storage, data deletion across linked services and a restore with representative files before processing customer data. A restore of the empty protected installation does not establish recovery at production scale.

A complete adversarial assessment of CSRF, XSS, SSRF, SQL and model injection, file parsing, DNS and proxy behaviour, every API role, export, notification and browser interaction is still outstanding. See [operations](docs/operations.md) and [open defects](DEFECTS.md).
