# Monitor a self-hosted worker

Use a scheduler on a trusted management host. Run the following command in the installation directory every minute. Capture stdout and exit status. Alert separately on a missing check, a timed-out Docker command or malformed output.

```sh
docker compose exec -T worker node --import tsx scripts/monitor-engine.ts
```

An exit status of 0 means healthy, 1 means warning and 2 means critical. This reports aggregate counts across the installation. Access belongs to operators. Do not expose it at a public route. Alert on the transition into an incident, deduplicate by code in the scheduler, and resolve after two healthy samples. A stopped worker can fail before starting the command. Check Compose health and use a separate host-level monitor for the database, web, disk, clock and TLS certificate.

| Signal | Response |
| --- | --- |
| No heartbeat or at least 90 seconds stale | Check the worker, PostgreSQL and connection limits. Restore database access first. Examine overdue leases before scaling. |
| Oldest ready item 60 seconds, critical at 300, or 1,000 waiting | Check provider throttles and slow queries. Pause new bulk imports and broadcasts. Sample again before increasing concurrency. |
| Dead letter, failed workflow or expired lease | Inspect the trace, fix the cause and check for recorded effects before authorising replay. |
| Uncertain message, HTTP request, public reply or registration | Freeze repeats. Match the remote ID, recipient and timestamp against the provider ledger. Record evidence and reconcile in the affected workspace. Escalate a missing receipt. |
| MONITOR_UNAVAILABLE | Check the schema and database connectivity. This result carries no assurance of queue health. |

## Optional SMTP notification

Operator alerts are separate from customer email delivery. Protect a local `.env.smtp` file with mode 0600. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM and SMTP_TO. Supply one sender and one authorised on-call recipient. Port 465 uses implicit TLS. Other ports require STARTTLS with certificate verification. SMTP_CA accepts a trusted PEM certificate. Leave notification disabled in a sample environment.

```sh
docker compose run --rm -T --no-deps --env-from-file .env.smtp worker node --import tsx scripts/notify-ops.ts
```

The command checks status without sending. Only on an authorised incident transition append `--notify`. Use Compose with `run --env-from-file` support. Credentials go only to this one-off worker. The message carries codes, numbers and time. Exit 3 means incomplete configuration or an uncertain relay response. Consult the relay log before a human decides on any repeat. Relay acceptance alone gives no proof of inbox delivery.

See [failure and restore drills](reliability-drill.md) and [the operator guide](operations.md).
