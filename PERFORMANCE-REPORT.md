# Local performance measurements · 14 December 2026

## Contact scale

Linux AMD64 container, four CPU quota, Node 24.22.3, PostgreSQL 17.12 on loopback, shared storage and CPU with other development checks. The [scale runner](scripts/bench-scale.ts) used one freshly migrated database per size. Ten percent of contacts had a six-message history with alternating inbound and outbound activity. After ANALYZE, ten bursts of 12 HMAC-signed synthetic Instagram comments entered the real Fastify handler in process. Each burst drained on four concurrent tenant-specific worker loops alongside a first-page inbox and contacts request. There were 120 acknowledgements and ten samples of each list per run.

All times below are milliseconds. List p95 is the maximum of just ten samples. Each size processed 120 of 120 events. No unfinished or retried job was found at the final check.

| Initial contacts | Historical messages | Ack median / p95 | Enqueue to first claim p95 | Ingest completion p95 | Inbox median / p95 | Contacts median / p95 | Events/s |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10,000 | 6,000 | 20.11 / 186.83 | 168 | 170 | 14.59 / 24.72 | 13.42 / 34.72 | 59.17 |
| 100,000 | 60,000 | 20.76 / 75.11 | 125 | 129 | 19.75 / 29.87 | 38.13 / 67.07 | 78.49 |
| 1,000,000 | 600,000 | 33.96 / 245.60 | 474 | 480 | 105.10 / 222.91 | 198.01 / 389.72 | 28.98 |

| Initial contacts | Seed and analyse seconds | Timed workload seconds | DB size MiB | Peak benchmark Node RSS MiB |
|---:|---:|---:|---:|---:|
| 10,000 | 0.93 | 2.03 | 21 | 160 |
| 100,000 | 8.88 | 1.53 | 102 | 143 |
| 1,000,000 | 88.60 | 4.14 | 899 | 148 |

The initial million-contact profile measured median inbox 534.58 ms and median contacts 143.48 ms. The later run used a narrower inbox count query. Contacts reads and acknowledgement tails were slower in that run. Concurrent activity and warm caches varied. These two samples cannot isolate causation. Measurements were taken during development before final packaging. Raw initial and subsequent JSON is included in the handover.

Throughput includes reads and draining between bursts. These trials exclude public networking, TLS, real providers and outbound delivery. They do not measure sustained million-person activity, independent worker processes, cross-tenant fairness, analytics scans, arbitrary history depth or full-system memory. They establish no production service level.

## Engine and recovery

- [Engine workload](scripts/bench-engine.ts) ran 60.68 s with eight concurrent inputs, 40 conversations, four loops and a trigger, variable, tag and score graph. All 1,760 runs completed, with 7,040 transitions and 1,760 score increments. The observed rate was 29.01 runs/s, p95 run duration 981 ms, retries zero, unfinished jobs zero.
- [Endurance runner](scripts/soak-engine.ts) smoke mode measured 15.15 s of workload. All 56 runs completed. Fourteen duplicate inputs created no extra score increments. There were three slow bursts and zero unfinished jobs. Run p95 was 1,074 ms. Only this short smoke result is counted here.
- Local integration cases cover an interrupted worker and lease recovery, PostgreSQL socket loss around an injected provider response, stale claims, opt-out races and duplicate events. See [jobs](test/jobs.integration.ts), [engine](test/engine.integration.ts) and [transport recovery](test/transport-recovery.integration.ts). No production recovery time objective was measured.

To repeat, set DATABASE_URL to a new empty `bench_*` PostgreSQL database, migrate it and run `node --import tsx scripts/bench-scale.ts 10000`, repeating with 100000 and 1000000 in separate databases. Use disposable data and no other worker in that cluster. The scale runner preserves the corpus for profiling. The separate engine and soak scripts dispose of their own fixtures.

For longer isolated runs use `node --import tsx scripts/soak-engine.ts 24h` and `node --import tsx scripts/soak-engine.ts 7d`. Save JSONL privately and require the final passed record with the actual elapsed duration. **Neither long-duration run has been completed.**

## Business metrics

Acquisition is each contact’s first inbound message within the UTC reporting period. The channel filter applies after entry selection. Engagement requires a reply on that thread. Qualification uses the current score. A verified outcome must occur within 30 days of entry and have an active native booking or settled live Stripe order. Outcome totals can include people who skipped a funnel stage. Gross payments are grouped by currency. Clicks, unconfirmed links, manual CRM records and test charges cannot create verified payment totals. Attribution is descriptive. A supplied model rate produces an estimate, independent of a provider invoice.
