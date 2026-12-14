# Worker recovery and monitoring

Run `bash scripts/reliability-drill.sh` from a source checkout with Node 24, project dependencies installed, Docker Compose v2 on a local Unix socket, Bash, OpenSSL, GnuPG and a SHA-256 utility. The script uses the PostgreSQL 17 Alpine image pinned in the repository. Docker may fetch that image on first run.

## Isolation

The script creates a random Compose project with one database, a new named volume and a loopback-only port. It generates separate temporary migration, runtime, encryption and backup credentials. The application subprocesses use a clean environment with dotenv disabled. No application installation, external provider account, network delivery or active workspace is required. The PostgreSQL kill signal and volume cleanup target only the generated Compose project. The drill destroys its temporary backup and key on exit.

## What the drill checks

1. Apply migrations as the installation owner, then run application code as `ownvero_server`. Use two disposable workspaces. Webchat and campaign data are isolated in a demo workspace. Separate message and HTTP adapters return local fixtures.
2. Create one completed flow, one reply wait, one sleeping timer and one rejected message. Hold an HTTP callback, a message callback and a SQL update open. The HTTP and message reservations commit before their callbacks.
3. Terminate the database with SIGKILL. Start the same container on its own volume. Confirm that PostgreSQL has a new start time and the original Node process recovers. Verify rollback of the open SQL mutation and persistence of prior work, waits and send reservations.
4. Run the existing encrypted backup, verification and restore tools with the isolated project. Restore into a different database on the same cluster. Verify runtime permissions and tenant isolation before and after the migration check. Confirm the runtime role cannot bypass RLS, the tenant cannot read password hashes or write another tenant’s contacts, and restored credentials can be decrypted.
5. Revisit both interrupted effects with injected transports that count any duplicate attempt. Require both outcomes to be uncertain, reject blind workflow replay and exercise administrative reconciliation against fixture evidence. The drill uses two-second simulated claim deadlines to exercise expiration. Production leases remain 180 seconds.
6. Redeliver one reply twice, enqueue concurrent workflows and two overlapping broadcasts, and revoke one recipient before dispatch. Start the real four-lane worker process. Verify distinct recipients, rate deferrals, exact score increments, preservation of completed actions, delayed work and a single correlated answer.
7. Inject a final unsuccessful attempt for an effect-free invalid job. Require both the dead-letter event and the monitoring alert. A diagnostic line identifying `drill.invalid` is expected.

Successful runs emit a JSON object with `event` set to `passed` and exit zero. A failed assertion or failed external command terminates the drill with a non-zero status. The counts concern local fixtures. No real provider delivery or externally confirmed business outcome is measured.

## Installation monitoring

Run `node --import tsx scripts/monitor-engine.ts` against the intended installation using its existing runtime database configuration. The command emits one JSON report and exits. A scheduler can invoke it once per minute. The report includes aggregate counts only. It never reschedules jobs, reconciles writes or sends messages.

| Exit | Status | Response |
| --- | --- | --- |
| 0 | ok | No threshold was reached at observation time. |
| 1 | warning | Check queue delay, expired leases, backpressure or recent workflow and delivery failures. |
| 2 | critical | Check the database and worker first. Investigate dead letters or uncertain effects before retrying. |

The heartbeat threshold is 90 seconds. Ready work aged at least 60 seconds is a warning and at least 300 seconds is critical. A backlog of 1,000 ready jobs or any expired claim is a warning. Future waits, scheduled jobs and unexpired leases are excluded. Recent failure counts cover 15 minutes. Dead letters, ambiguous deliveries, unreconciled HTTP requests, uncertain WhatsApp registrations and uncertain public replies remain critical until reviewed. A database or schema error produces `MONITOR_UNAVAILABLE`.

Use Settings → Delivery & jobs and the original provider records to review uncertain work. Check the original request or delivery identifier before recording any outcome. For a real restore, keep sending disabled until effects occurring after the backup have been reconciled against the provider. A database snapshot cannot prove what happened externally after its capture.

## Local drill evidence, 14 December 2026

The isolated PostgreSQL 17.12 run on x86-64 Linux used the worker code at `06f5be6` and 27 migrations. The backup contained two workspaces, 16 contacts, seven messages and four published flows. All three interrupted transactions rejected and the original Node process reconnected after the database restarted. The restored database passed three denied operations and cross-tenant read checks, both before and after checking migrations.

The drill reproduced two defects during development. A socket loss between queries had emitted an unhandled client error. Checked-out clients now mark the transaction interrupted and discard the connection. Two overlapping campaigns had deadlocked on conversation upserts with PostgreSQL code `40P01`. Workers now select recipients by deadline and acquire conversation locks in a common identity order within each selected batch.

The final run recorded zero repeated transport calls, two reconciled fixture outcomes and one blocked replay. Four worker lanes drained the concurrent load in 16,873 ms. The sampled peaks were 57 ready jobs and 20 deferred sends. The final totals included 38 workflow replies and 22 broadcast messages in demo mode, two opt-out exclusions, and no external sends. The injected dead letter generated an alert. The run completed without a reported deadlock and removed the container, volume and network. These figures describe one local run, including the campaign completion poll.
