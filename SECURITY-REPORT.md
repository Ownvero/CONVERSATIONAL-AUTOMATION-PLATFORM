# Security and privacy verification · 14 December 2026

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

## Supply chain

- The delivery includes npm CycloneDX from the lockfile and Syft 1.57.2 CycloneDX inventories of the application and database images. The lockfile inventory covers 406 dependency entries including optional and development variants. Use `node deploy/inventory.mjs OUTPUT_DIR` after `npm ci` to reproduce the CSV and collect installed notice files.
- Initial Trivy reports flagged Debian runtime packages, npm dependencies and the PostgreSQL privilege-switch utility. The bundled app uses a digest-pinned Alpine Node build with package managers removed from the runtime filesystem. The optional non-root PostgreSQL image removes the redundant switch utility. The default upstream PostgreSQL tag in ordinary Compose is a different image. Use the bundled database tag to match this report.
- npm production and full lockfile audits reported zero advisories. Trivy 0.77.0 returned zero vulnerability records for the production source lockfile and each final image at scan time. The feed metadata reports 13 December 2026 at 19:11 UTC. Trivy warned that Alpine 3.25 was absent from its EOL list. This limits coverage. The scans cover detected packages in the effective runtime, and do not certify underlying layer history, development tools, native transitive code or unknown issues.
- Gitleaks 8.30.1 reported two generic-key matches on historical channel test literals. Both were reviewed as non-functional placeholders. Never substitute provider material into these fixtures.
- [Source and licence review](docs/RESEARCH.md) pins the four engineering references. Retain the supplied inventories, attribution and applicable notices. Unavailable platform-specific packages, bundled executables, base image source obligations, fonts and downstream redistribution rights require final legal review before any commercial distribution.

## Remaining risk

Keep the preview on loopback. Any local visitor has owner access to synthetic data. On a real installation retain authentication, restrict ingress, use TLS, centralise request limits across replicas, protect backups separately from keys, rotate credentials and redact webhook and token paths. Avoid operational logs containing private content. Test external object storage, data deletion across linked services and a restore with representative files before processing customer data. A restore of the empty protected installation does not establish recovery at production scale.

A complete adversarial assessment of CSRF, XSS, SSRF, SQL and model injection, file parsing, DNS and proxy behaviour, every API role, export, notification and browser interaction is still outstanding. See [operations](docs/operations.md) and [open defects](DEFECTS.md).
