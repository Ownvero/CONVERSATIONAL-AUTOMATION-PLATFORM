# Developer guide

## Code map

| Source | Responsibility |
|---|---|
| [App shell](../src/app/page.tsx) and [UI kit](../src/ui/kit.tsx) | Next.js App Router, React, Tailwind, local Radix and class-variance-authority components following shadcn/ui conventions, theme, workspace navigation, data refresh and error states. Domain views live in `src/ui`. |
| [API proxy](../src/app/api/%5B...path%5D/route.ts) and [Fastify](../src/server/api.ts) | Same-origin requests, raw webhook bytes, role and key checks, action registration, error shaping, PostgreSQL LISTEN and server-sent events. |
| [Core](../src/server/core.ts) and [auth](../src/server/auth.ts) | Session and password handling, transaction boundaries, encryption, event ledger, outbox, workspace role context and audit. |
| [Channels](../src/server/channels.ts) and [dispatch](../src/server/deliveries.ts) | Account lifecycle, verified callbacks, encrypted inbound queue, media access, policy, accounting for private replies and uncertain send outcomes. |
| [Graph](../src/shared/graph.ts), [editor](../src/ui/editor.tsx), [engine](../src/server/engine.ts) and [interpreter](../src/server/engine-runtime.ts) | Serializable React Flow graph, validation, preview, pinned versions, transitions, reply waits, history and controls. |
| [Inbox](../src/server/inbox.ts), [CRM](../src/server/crm.ts), [metrics](../src/server/metrics.ts) | Contact and conversation ownership, assignment, profile data, consent, forms, social attribution, campaigns, reporting and reconciliation. |
| [AI](../src/server/ai.ts), [integrations](../src/server/integrations.ts) and [network checks](../src/server/safe.ts) | Provider gateway, rules, knowledge, restricted destinations, scoped keys, signed events and external mappings. |
| [Worker](../src/server/worker.ts) | Four claim loops per process, PostgreSQL leases, backoff, dispatch, dead letters, maintenance and heartbeats. |

PostgreSQL is the shared durable service. No separate message broker is required. The application uses Node 24, Next.js 16, React 19 and PostgreSQL 17. Use the lockfile, including platform-specific optional packages. Do not copy native dependencies across CPU architectures.

## Local source setup

Use a dedicated PostgreSQL 17 test cluster with a UTF-8 database and a migration account able to create roles. Set the database timezone to UTC. The [installer](../deploy/init.sh) generates `.env`. Compose builds its database URLs internally. A source checkout also needs `DATABASE_URL`, supplied privately to the process. Keep the owner connection separate from the application connection.

```sh
sh deploy/init.sh owner@example.test http://localhost:3000
npm ci
npm run typecheck
DATABASE_URL="$MIGRATION_URL" npm run migrate
DATABASE_URL="$MIGRATION_URL" npm run setup
```

Set `MIGRATION_URL` to the test database owner's PostgreSQL URL before the commands. For a seeded development install set `PREVIEW=true` in the dedicated test environment before setup. Start three processes from the same checkout in separate terminals. `RUNTIME_URL` should use `ownvero_server` with the `RUNTIME_PASSWORD` established during migration, on the same database.

```sh
DATABASE_URL="$RUNTIME_URL" npm run api
DATABASE_URL="$RUNTIME_URL" npm run worker
npm run dev
```

The web dev server binds all interfaces on port 3000. Use a private network. It proxies to `INTERNAL_API`, default `http://127.0.0.1:3101`. The API defaults to loopback. For a production web build use `npm run build` followed by `npm start`. The container uses `OWNVERO_STANDALONE=1 npm run build` and [pack-runtime.mjs](../scripts/pack-runtime.mjs) to collect Next standalone files and backend modules. Update the runtime package list and smoke-test the image after adding a server dependency.

## Test procedure

Use a separate migrated, disposable database. No worker should run against it. Fixtures create and delete their own records and need the test owner connection. Leave real service credentials unset. Test servers and Chromium must be isolated from public traffic.

```sh
export DATABASE_URL="$TEST_OWNER_URL"
export APP_ORIGIN=http://localhost:3000
export PREVIEW=false
npm run migrate
npm test
npm run test:integration
node --import tsx --test test/inbox.browser.ts
npm audit --omit=dev
git diff --check
gitleaks git --redact --no-banner
```

Use `CHROMIUM_PATH` for the isolated widget test. For the full browser tests start a separate, freshly seeded sample deployment. Run `TEST_URL=http://localhost:3000 CHROME_BIN=/usr/bin/chromium npm run test:browser` with the correct port and executable. The Playwright config uses one worker, no retries and a container-oriented Chromium launch configuration. Limit that browser to trusted local test pages. The surface checks use 1440px light and 390px dark layouts and WCAG 2.0 and 2.1 A/AA axe tags. A stale demo database created before a new template will lack that seed. Setup intentionally leaves existing workspaces alone.

Additional checks require their own infrastructure.

* For a blank installation create an empty database with a `verify_` prefix in a dedicated test cluster. Set `TEST_SETUP_URL` to the owner URL. Run `node --env-file=.env --import tsx test/install.mjs`. This sets the cluster runtime password, runs initialization twice and exercises authentication and the reduced runtime role. Never use a shared production cluster.
* For pgvector, enable the extension before the first migration and rerun `node --import tsx --test test/ai.integration.ts`. Inspect the embedding column. For object storage, configure a private test endpoint on `127.0.0.1` and an existing bucket beginning with `test-`. Run `node --import tsx --test test/objects.optional.ts`. It creates and deletes an encrypted test object.
* Run `node --import tsx scripts/bench-engine.ts 60` and `node --import tsx scripts/bench-crm.ts 100000` separately on an idle test database. Avoid concurrent DDL. Inspect table bloat and disk space after load tests.
* Follow the [operator guide](operations.md) for native image tests, upgrades and backup drills. Record the image and commit, exact environment, test output and unresolved failures in the [release report](../RELEASE-REPORT.md).

## Extension rules

1. Add narrow schemas and shared types under `src/shared`. Validate untrusted input at the server. Register the action with a minimum role and mark read-only operations explicitly. External key scopes require a separate allowlist change. Review whether both the request and response may contain customer data.
2. Use `tenant` and its transaction-bound `c.q`, with bound SQL parameters. The scoped transaction sets `app.wid` and the tenant role. Add append-only numbered SQL migrations with explicit workspace foreign keys and indexes. Verify new relations with two tenants, including a failed cross-tenant write. Shared pool queries require review because they run outside the scoped role.
3. Commit durable effects with `c.emit` and `c.job` using stable idempotency keys. Notifications are transient refresh signals. Workers claim due jobs with `FOR UPDATE SKIP LOCKED`. Use leases and deterministic state checks to neutralize stale work. Never treat a provider timeout as proof of failure.
4. A channel change spans the [catalog](../src/shared/channels.ts), account configuration, callback authentication, normalization, the [policy](../src/shared/policy.ts), dispatch, inbox, graph compatibility, capabilities and user documentation. Validate the official API and approval requirements. Test signatures, duplicates, recipient binding, retries, revocation, malformed responses and the demo boundary.
5. A new workflow block needs an editor default, inspector, graph and channel validation, interpreter behavior, trace, preview handling, fixtures and retry analysis. Keep preview side effects disabled and published graphs immutable. Add a browser journey for the user-facing behavior.
6. Run the relevant security tests, code checks, secret scanning and dependency audit. Review the release gates before adding a public integration claim. Never commit environment files, personal records, private callback payloads, credentials or backups.
