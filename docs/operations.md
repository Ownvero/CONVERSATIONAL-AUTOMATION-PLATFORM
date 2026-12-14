# Operator guide

Use the [installation commands](../README.md#install-with-docker-compose) with a dedicated project directory and a private host. Read the [open release gates](../RELEASE-STATUS.md) before considering customer traffic. This guide describes a single-host Compose deployment. High availability, failover, certificate issuance, monitoring and off-site backups require operator infrastructure.

## Provision an installation

1. Confirm sufficient space for the image build, PostgreSQL growth, WAL, encrypted backups and a restore alongside the live database. Prefer an overlay filesystem for Docker. Disk consumption is much higher with the VFS driver. Use native Linux AMD64 or ARM64 images built on the destination hardware. Check the release report for the validation limits of each architecture.
2. Run `sh deploy/init.sh owner@example.org https://chat.example.org` using your own address and exact public origin. The installer sets a private umask, generates random credentials with OpenSSL and preserves an existing `.env`. Review [.env.example](../.env.example). Keep `PREVIEW=false`. Choose a workspace name and administrator display name if needed. Never send the file, expanded Compose config or container inspection output to support.
3. Use Docker Compose v2 and BuildKit. Only `migrate` defines the image build. All three app processes use that image. The default name is `ownvero:local`. For repeatable deployments set `OWNVERO_IMAGE` to a unique tag for the build and record its digest, source commit and base image. Run `docker compose config -q` and `docker compose build migrate`. If the registry requires a private certificate, use the optional BuildKit secret `proxy_ca` with Docker build. Preserve TLS validation.
4. Run `docker compose up -d --no-build --wait`. The first start initializes a PostgreSQL 17 cluster in the project volume, runs migrations and creates the owner. Verify `docker compose ps -a` and `docker compose logs --tail=40 migrate`. A successful migrator exits with code 0. Confirm the web, API, worker and database checks. Open the configured origin, sign in and change the initial password in **Settings**. The password change ends all sessions for that user. Setup preserves existing users on restart.
5. Create client workspaces using the workspace switcher. Add members to the correct workspace in **Settings**. Verify the email and intended role first. New users need an initial password of at least 12 characters. Deliver it privately and require them to change it. Existing accounts keep their password. No invitation email is sent. Only owners may appoint admins. Remove stale users and audit API keys independently.
6. Keep outbound access limited to approved destinations. Start with [website chat](inbox.md) and one test workspace. [Connect providers](channels.md) only after authorized staging tests. Test consent withdrawal and takeover before publishing an automation.

## Network and secrets

| Setting | Operational requirement |
|---|---|
| `APP_ORIGIN` | Exact scheme, hostname and optional port. Use HTTPS except on loopback for local tests. No path. A change affects cookies, OAuth redirect addresses, webhook signatures, generated links and embeds. |
| `BIND_ADDRESS` and `PORT` | Web only, default `127.0.0.1:3000`. Keep the API, worker and PostgreSQL private. Put TLS termination on a trusted ingress. |
| `TRUST_PROXY` | Default 0. Set to 1 only when all traffic passes through a trusted proxy that overwrites `X-Real-IP` with the actual client address and blocks direct access. Otherwise clients can forge the rate-limit key. |
| `MASTER_KEY` and `MASTER_KEY_PREVIOUS` | Primary 32-byte hex key for the API and worker (provider credentials, tokens, MFA secrets, file ciphertext and pending channel data). Keep an offline copy separate from backups. Back up first. Stop all writers, set the new key in `MASTER_KEY` and the old key in `MASTER_KEY_PREVIOUS`. Run `node --import tsx scripts/rotate-keys.ts` as the migration owner against the intended database. The script refuses external encrypted objects and restricted database roles. Verify decryption before retiring the previous key from runtime. Retain keys for archived backups separately. |
| `POSTGRES_PASSWORD` and `RUNTIME_PASSWORD` | Separate cluster owner and runtime passwords. Updating the file alone does not reset an existing cluster owner. Migration sets the cluster-wide runtime role password. Coordinate changes for every database in that cluster. |
| `DB_NAME` | Defaults to `ownvero`. A custom database must exist before migration. Keep live data and disposable installations in different clusters. |
| Provider, AI and object storage variables | Optional. Review [channel grants](channels.md), [AI data handling](ai.md) and [attachment storage](inbox.md). Keep the bucket private and use a separate prefix policy. Only the operator should set local model and S3 endpoints. |

Preserve webhook bodies, query strings, method, origin, cookies and signature headers. Disable caching on API routes. Disable buffering and set an idle timeout above 20 seconds for `/api/v1/live`. Preserve the widget and form frame policies. Apply HSTS only after verifying HTTPS. Redact query strings, tokens in paths, headers, personal data and request bodies in access logs. Leave `DEBUG_LOCAL` unset. The API accepts at most 10 MiB per ordinary request and 2 MiB per provider callback, with smaller limits on individual fields. Apply bounded body sizes and request rates at ingress too.

Each API process has fixed one-minute buckets of 15 login requests and 600 other requests per apparent address. Without trusted forwarding, proxied clients can share a bucket. Configure centralized throttling when scaling. Restrict the administration origin with network or identity controls appropriate to the deployment. Built-in authentication supports passwords, RFC 6238 TOTP two-factor authentication with single-use recovery codes, active session revocation, expiring/rotatable API keys, admin-issued one-hour password reset links (`/#reset/<token>`), and offline operator password recovery via `npx tsx scripts/reset-password.ts <email>`.

Application containers run as the Node user with all capabilities dropped, a read-only filesystem, a writable temporary mount and no new privileges. The stock PostgreSQL image initializes storage before dropping privileges to the postgres user. The optional bundled database image uses the upstream postgres user throughout. Use named volumes writable by that identity. Verify ownership on copied volumes before switching. The installation owner performs DDL. API and worker log in as `ownvero_server` and switch to `ownvero_tenant` inside scoped transactions. The runtime has limited cross-workspace grants for sign-in, membership, keys, job claims and health. The server and database administrators are trusted. Keep credentials and database access outside end-user environments.

## Monitoring and recovery

```sh
bash deploy/diagnostics.sh
docker compose ps -a
curl --fail --silent --show-error http://127.0.0.1:3000/api/v1/health
docker compose logs --since=15m api worker
```

Substitute the selected database and port. Monitor all three health booleans. HTTP success alone can coexist with a stale worker. The worker updates its heartbeat every 30 seconds and the API checks for one in the past 90 seconds. The signal covers at least one worker. Also watch queue age, error trends, failed and uncertain sends, account checks, disk space, database connections, backup age and object deletion backlog.

* **Settings → Delivery & jobs** shows job counts and recent failures. Jobs have a 180-second lease. Interrupted work becomes claimable after expiry. Five failed attempts place a job in dead letters. Resolve the cause, check the provider and retry only eligible jobs. API retry excludes `send`, `flow.step` and `flow.http`.
* For an uncertain delivery, inspect provider history, timestamp, account and recipient. Record the confirmed result and a reference using the review controls. Leave unresolved outcomes uncertain. Reconciliation does not itself resend. Review the corresponding conversation, automation and campaign before proceeding. Replaying a flow can repeat external effects.
* For a compromised connection, pause affected workflows and campaigns, revoke access at the provider, disconnect locally, rotate affected credentials and inspect **Settings → Audit log**. Preserve necessary incident evidence privately. Disconnecting can discard pending channel data.

## Back up, verify and restore

Use Bash, GnuPG and SHA-256 utilities on the host. Create a high-entropy backup passphrase file in secure storage outside the checkout. Restrict its permissions and back it up separately. Run from the repository root. Replace the key path and database name as appropriate.

```sh
export OWNVERO_BACKUP_KEY_FILE=/secure/separate/ownvero-backup-key
file=$(deploy/backup.sh ownvero)
bash deploy/verify-backup.sh "$file"
deploy/restore.sh "$file" restore_check
```

The backup uses a PostgreSQL custom dump streamed into AES-256 symmetric GPG encryption. It writes under `backups/` and produces a checksum file. `deploy/verify-backup.sh` verifies the SHA-256 checksum, decrypts the dump, restores it into a disposable `restore_verify_*` database, checks core table integrity and drops the disposable database without touching the live database. Copy both backup files off-host together, preserving their relative paths for verification. Retain trusted checksums separately. Schedule backups at an interval that meets the required recovery point. Test restores regularly. Back up the master key, private configuration, image identifiers and matching object-store versions separately. The database dump excludes cluster roles and external files.

The restore helper creates an unused `restore_` database in the running Compose cluster. It validates the checksum and restores in one transaction with error checking. Use a fresh name after any failed attempt. A replacement cluster needs the original owner and runtime roles, extensions and grants. Provision those in isolation first. Never start a second worker against restored live jobs while the original integration is active.

For recovery, isolate writes and external traffic. Validate migration checksums, key access, row counts, sample histories, attachment retrieval and outstanding jobs. Invalidate restored sessions and stale credentials, reconcile sends against providers and reapply withdrawals and erasures since the snapshot. Restore the corresponding bucket state. Switch `DB_NAME` only after the checks. Start one deployment and verify queue progress before reopening traffic. Keep the previous database isolated for the agreed rollback period.

## Upgrades, rollback and uninstall

1. Rehearse against a restored clone with network egress disabled. Preserve the previous image and environment.
2. Run `OWNVERO_BACKUP_KEY_FILE=/secure/key bash deploy/upgrade.sh` after selecting the image. Append `--no-build` for preloaded images. The script stops writers, takes a snapshot and performs a test restore before migration. Reserve space for a second database. For manual upgrades, build the tagged image first, stop writers, make and verify the backup, then run `docker compose up -d --no-build --wait`. Migration uses an advisory lock, a five-second lock timeout, SHA-256 checksums and one transaction per file. Never edit applied migrations or mark a failed file complete.
3. Verify health (`bash deploy/diagnostics.sh`), login, tenant membership, a controlled website chat, job processing and the audit log before allowing traffic.
4. There are no automatic down migrations. If incompatible, stop the new processes and restore the pre-upgrade backup to a fresh database. Use the matching previous image and keys. Review any intervening writes and uncertain sends before cutover. Never remove a live volume as an upgrade step.
5. To tear down a self-hosted installation safely, run `bash deploy/uninstall.sh --confirm` (preserves database volumes) or `bash deploy/uninstall.sh --confirm --purge-volumes` after confirming an off-host encrypted backup.

## Privacy and retention

Protect host disks and backup media. Conversation text and profile fields remain readable to authorized database operators. Attachment content and provider secrets use authenticated encryption. Set appropriate retention in **Settings**. Zero disables age-based message pruning. Hourly maintenance clears old terminal workflow inputs, old channel payloads and eligible messages. Queued, sending and uncertain messages remain for review. Completed jobs are pruned after 30 days. Contact inactivity review, suppression, export and deletion are separate [CRM controls](crm.md#privacy-controls).

Document a lawful basis, privacy notice, promotional permission per channel, unsubscribe procedure, processor agreements, transfer safeguards, retention schedule and a rights-request process. Treat suppression fingerprints and event identifiers as potentially personal data. Include backups, audit records, exports, downstream integrations, bucket versions and AI providers in any review. Honor opt-outs after a restore. These controls support GDPR and PECR processes. Legal compliance requires assessment for the actual jurisdiction and deployment.

## Internal kit 1.0.0-rc.2

The packaged images target Linux AMD64. The installation scripts use POSIX shell, Bash, OpenSSL and Docker Compose v2. The demo and a protected installation must have distinct project directories, environments and storage. Reserve the cluster for one installation. Its PostgreSQL roles are cluster-wide. Do not run migrations for different databases in one cluster concurrently. In a parallel test on two databases the final ALTER ROLE returned XX000, tuple concurrently updated. The recorded migrations were intact. Confirm the cluster is dedicated, stop competing provisioning, check the intended password source and rerun the same installer. Never share an application role across unrelated customers.

Before upgrading read [the security migration notes](security-review.md) and check available space. Migration 130 builds a lookup row per distinct contact tag and indexes team queues. Plan a maintenance window for the backfill. The 134 series binds files to messages within one workspace, adds a deadline to old undated keys and invalidates outstanding team resets. Review any orphaned references with the operator before migration. Reissue team links through the authorised administrator. Back up the keys, database and any external bucket consistently. Restore an older database with its matching binaries if rollback is required.

Use the [worker monitor](monitoring.md) for pending reconciliations, queue age, failure counts and optional SMTP notifications. Keep provider callback URLs on the HTTPS origin of the protected installation. See the [Instagram operator procedure](instagram-live.md) and [channel guide](channels.md) for route and subscription details.

### Additional platform checks

| Platform | Operator steps and current evidence |
| --- | --- |
| Linux AMD64 | Use the [testing guide](../INTERNAL-TESTING-GUIDE.md). Docker 29.9.2 and Compose 2.40.3 on the test host. |
| Linux ARM64 | In a new source checkout use a native builder, verify the Docker architecture with `docker info --format '{{.Architecture}}'`, then run `sh deploy/demo.sh build` and `sh deploy/demo.sh start`. Both pinned bases have ARM64 variants. Only a subset ran under user-mode emulation. |
| macOS | Use Docker Desktop with Linux containers and Compose v2. Work from Terminal. Verify with `shasum -a 256 -c SHA256SUMS`. Use a native source build on Apple Silicon. On Intel, load the AMD64 archive. Confirm loopback forwarding and volume persistence after a stop and restart. Untested here. |
| Windows | Use Docker Desktop in Linux container mode, with WSL2 integration enabled for a Linux distribution. Extract under the Linux home directory and run the Linux instructions inside WSL with LF line endings. Verify with `sha256sum -c SHA256SUMS`. Check the Windows browser can reach localhost port 3080 and the port stays private. Untested here. |

On every target, verify the migrator exits 0, the four services are healthy and the health URL returns database and worker true. Save a synthetic edit, stop, restart and verify persistence. Run backup and isolated restore before using an installation with protected data. Record OS, CPU, image digests, Docker versions, results and any emulation separately.
