# Performance report · 1.0.0-rc.2 · 14 December 2026

**Limited local evidence.** At 1 million contacts with 10 million historical messages, the measured p95 targets passed in a short run on RAM-backed PostgreSQL. The saturated run on shared storage failed every latency target. Results describe these workloads only. They establish neither safe customer capacity nor a competitor ranking.

## Test conditions

Linux x86-64, AMD EPYC 9V74 host, cgroup quota of four CPUs and 16 GiB memory. Node 24.22.3, PostgreSQL 17.12 on loopback with tenant scope. Docker used the vfs storage driver. Only the 10M history used an 8 GiB tmpfs database volume. Both fsync and synchronous_commit were enabled there. tmpfs cannot establish persistent-storage durability or latency. Other runs used the shared host filesystem. Builds and other tests competed for resources during the earlier runs. No dedicated hardware, remote client or internet timings.

One synthetic workspace, one identity and thread per ten contacts, six or 100 alternating turns per thread. Four owner identities read the Specialists team list with totals and the Consultation segment with exact count and page. Each type has 100 samples. There are 25 bursts of 12 distinct signed Instagram comment fixtures sent through Fastify injection. The script waits for each burst to drain and targets at least 500 ms between burst starts. Four concurrent worker loops claim and run the jobs. The workflow triggers on GUIDE and updates a score. All 300 events per run generated 300 completed workflows, 600 steps, no retries, no unfinished jobs and no outbound effects. Queue times use creation to claim, not time to completion. Each claim series contains 300 ingest or 600 workflow step samples. Drain includes the readers. p99 for 25 drains is the maximum.

## Observed latency

Values are **p50 / p95 / p99 milliseconds**. Targets apply to p95 below 200 ms for lists, 250 ms for the durable acknowledgement and 1,000 ms for scheduling. In-process acknowledgement excludes TLS, ingress and provider latency.

| Contacts / messages | Team inbox | Tagged contacts | Webhook ack | Ingest claim | Step claim | Whole burst drain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10k / 6k | 34.09 / 182.04 / 249.72 | 15.99 / 33.31 / 70 | 34.6 / 200.12 / 249.23 | 100.02 / 276.59 / 409.05 | 91.37 / 268 / 532.22 | 403.53 / 1092.4 / 1110.32 |
| 100k / 60k | 50.66 / 100.99 / 320.52 | 35.98 / 107.9 / 276.24 | 44.79 / 104.5 / 308.29 | 166.68 / 498.84 / 708.99 | 179.79 / 477.99 / 721.85 | 811.75 / 1217.44 / 1243.1 |
| 1M / 600k, saturated | 124.99 / 707.51 / 1096.47 | 150.27 / 651.8 / 699.61 | 97.55 / 521.04 / 709.84 | 520.93 / 1367.83 / 1596.13 | 572.99 / 1092.72 / 1502.65 | 2311.54 / 3509.34 / 3759.13 |
| 1M / 10M, RAM | 21.89 / 54.48 / 99.53 | 37.96 / 100.35 / 136.52 | 19.98 / 41.74 / 74.52 | 74.58 / 156.7 / 213.15 | 43.63 / 116.03 / 182.2 | 208.22 / 344.97 / 353.72 |
| 1M / 600k, repeat | 25.08 / 44.62 / 125.14 | 21.69 / 46.71 / 61.13 | 22.35 / 34.92 / 141.49 | 67.51 / 136.46 / 239.98 | 46.38 / 106.26 / 217.6 | 202.94 / 368.53 / 418.21 |

| Contacts / messages | Seconds | Flows/s | Reads/s | Node CPU ms | Peak Node RSS MiB | Database MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 10k / 6k | 15.082 | 19.89 | 13.26 | 4440 | 242 | 28 |
| 100k / 60k | 20.008 | 14.99 | 10 | 4285 | 245 | 133 |
| 1M / 600k, saturated | 59.009 | 5.08 | 3.39 | 5461 | 244 | 1186 |
| 1M / 10M, RAM | 12.182 | 24.63 | 16.42 | 2844 | 225 | 5505 |
| 1M / 600k, repeat | 12.185 | 24.62 | 16.41 | 3197 | 223 | 1183 |

Database sizes are measured after the run. RSS and CPU measure the benchmark Node process with embedded API and worker loops. PostgreSQL and other processes are outside these values. A full per-service resource profile under sustained load is open. Raw observations are in the kit under measurements/. RC1 evidence remains in the [earlier report](https://github.com/kierantrestain/CONVERSATIONAL-AUTOMATION-PLATFORM/blob/bfd858e76907551977e5ab4b955b1655275ce0c7/PERFORMANCE-REPORT.md).

## Investigation and reproduction

An exact tag lookup under workspace RLS scanned the contact array despite its general GIN index. Four readers on one account, with no worker load, produced tagged-contact p95 of 584.54 ms at 1M / 600k and 223.53 ms at 1M / 10M before migration 130. These baselines each contain just 12 reads. [Migration 130](migrations/130_queue_filters.sql) maintains workspace, tag digest and contact keys and a partial recent-team index. The query still checks the original tag. [Regressions](test/queue-filters.integration.ts) cover scope, edits, deletion and exact results. The before and after workloads differ. No causal speedup ratio is claimed.

The 1M / 600k saturated case overlapped builds, test workers and a second bulk seed. Host load exceeded the four CPU quota. Provisioning the deepest history separately hit a 30-second statement timeout at 450k contacts. The seed resumed after verifying committed totals with 1,000-contact transactions. The large seed JSON time covers the resumed segment only. The successful 10M run verified final counts of 1,000,300 contacts and 10,000,300 messages including the 300 new events. The disk-backed repeat used the same sizes, roles and burst settings on a fresh database after competing work ended. All target percentiles passed in that repeat. Keep imports out of peak hours and remeasure on deployment storage.

Use an empty disposable local PostgreSQL 17 database named bench_rc2_10000, bench_rc2_100000, bench_rc2_1000000 or bench_rc2_large. Export the matching DATABASE_URL and generated local test keys. Do not run the normal worker against these fixtures. Use a different database per run. The workload script validates the seeded tenant before writing.

```sh
npm ci
npm run migrate
node --import tsx scripts/bench-corpus.ts 10000 6
node --import tsx scripts/bench-mixed.ts run > run-10000.json
```

Change both the database and the size for each test. Use 1000000 100 for the deep history. To compare pre-migration queries, migrate an empty database at bfd858e, use the RC2 seed and copy the RC2 mixed script into that earlier source tree for baseline mode. Switch back to the candidate, migrate once and run the mixed workload. Reuse the same local encryption key. A fresh candidate seed maintains the lookup index during insertion, whereas these measurements used the migration backfill.

## Recovery and endurance

The [reliability drill](docs/reliability-drill.md) restarted PostgreSQL after killing three active transactions. The same process recovered. The encrypted restore preserved the waits, completed effects and access checks. Two uncertain results were quarantined without a duplicate attempt. Four lanes drained the synthetic concurrent workload in 16.198 s, peaking at 58 ready and 18 deferred jobs. There were 38 workflow replies, 22 broadcast deliveries, two exclusions, one injected dead-letter alert and zero external effects. The drill shortens claim deadlines to two seconds. Production leases remain 180 seconds.

The measured endurance run lasted **600 seconds**, ending at 02:17:57 UTC on 14 December. Four concurrent loops completed 2,292 workflows with 9,168 transitions and 573 duplicate inputs, zero retries and zero unfinished jobs. There were 72 slow bursts. Full-run p95 was 1,068 ms, a different measure from the scheduling target. There were 2,292 demo replies and zero external sends. See measurements/soak-10m.jsonl.

The following procedures are prepared. **Neither 24 hours nor seven days has elapsed.** Run each separately on a freshly migrated disposable test database without other workers. Use a persistent host, capture CPU, memory, disk, WAL and connection counts separately and review the per-minute JSON samples. Archive the final elapsed seconds, counts, slow bursts and exit code. A cancelled or missing final result does not pass. Investigate queue drift, retries, missing or extra replies, growing memory, long pauses or data mismatches before proceeding.

```sh
node --import tsx scripts/soak-engine.ts 24h > /tmp/ownvero-24h.jsonl
node --import tsx scripts/soak-engine.ts 7d > /tmp/ownvero-7d.jsonl
```

For scripted UI timings see [experience checks](docs/experience-acceptance.md). No commercial conversion benefit was measured.
