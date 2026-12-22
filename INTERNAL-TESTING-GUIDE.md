# Internal testing guide · Ownvero Chat 1.0.0-rc.2

## First run without signing in

Use a private computer with Docker Engine, Compose v2, OpenSSL and an available loopback port 3080. Use a fresh directory. The offline kit includes Linux AMD64 images. Check the SHA-256 digest of the kit against the separate handover manifest before extracting it. Only use these tags on a test host. Docker loading can replace an existing local tag.

From the extracted kit directory run the following.

```sh
sha256sum -c SHA256SUMS
docker load -i ownvero-linux-amd64-images.tar.gz
cd ownvero
sh deploy/demo.sh start
sh deploy/demo.sh status
```

For a source-only checkout use `sh deploy/demo.sh build` in the project root before `sh deploy/demo.sh start`. That path requires registry access and a native build. ARM64 hardware has not been tested here.

Open **http://localhost:3080** on the same computer. Use only sample information. This profile assumes any local visitor can edit the synthetic tenant. It creates `.env.demo-rc2` and a separate `ownvero-demo-rc2` Compose project. The database, worker and API use an internal Docker network. Only the web frontend publishes a port, bound to loopback. The demo does not need provider credentials, a hosted AI account or a platform subscription. Never expose it to the internet or turn a sample database into a customer installation.

## Acceptance walkthrough

| In the sample | Expected result |
|---|---|
| Home → Instagram rules, then Growth → Creator → Comment to DM → Create draft | Account status and a reviewable flow. No external connection or message. In the editor, supply GUIDE as a test comment and exercise the reply or timeout path. |
| Automations → Guided setup → Instagram Comment to DM | Enter two keywords and inspect the match preview. Save a draft. Edit it, undo, reload, inspect saved drafts and restore a prior version. Check the trace and review any missing connection. |
| Templates | Browse 41 workflows. Open a creator, ecommerce, services and agency example. Check trigger, data capture and exit path separately. |
| Inbox → an active conversation | Search with Ctrl or Cmd + K. Assign, add a private note and take over. Reopen the conversation and confirm note visibility, delivery state and paused automation. |
| Contacts and Campaigns | Review a profile, consent and exclusion reasons. Preview the campaign audience. Do not use real addresses or approve production sends. |
| AI Agents and Knowledge | Choose a specialist. Ask a question answered in a source and inspect the citation. Ask for a sensitive action and expect escalation. Inspect the knowledge gap and review before saving new material. |
| Sales | Add a sample service, offer two times, reserve one, reschedule and cancel. Confirm each action against the contact timeline and the calendar. Verify no payment is recorded. |
| Analytics | Change period, channel, score and outcome filters. Check that operator entries and test links never count as verified payments. Inspect attribution and stalled steps. |
| Demo data | Switch through [all four presets](docs/demo-workspaces.md). Open a stale tab after switching and verify it cannot save into the other workspace. |

The [provider report](PROVIDER-ACCEPTANCE.md) distinguishes this walkthrough, signed integration fixtures and live account requirements. Record defects with build ID, browser, role, viewport, route, expected result and observed result. Use synthetic screenshots. Keep customer content, credentials, cookies and webhook payloads out of reports.

## Stop and recover

Run `sh deploy/demo.sh stop` from the source directory to stop the preview. It preserves its database and generated keys for the next start. To inspect startup problems use `sh deploy/demo.sh status` and check the local port and installed image tags. The successful migrator should exit with status 0. Investigate the first failing service privately before sharing redacted excerpts.

For a **separate protected installation**, follow [operations](docs/operations.md). In another clean source directory generate fresh private settings with `sh deploy/init.sh owner@example.test http://localhost:3000`. Set `OWNVERO_IMAGE=ownvero:1.0.0-rc.2` and `OWNVERO_DB_IMAGE=ownvero:postgres17-rc2` in that new .env to select the preloaded images. Leave PREVIEW false. Use `docker compose up -d --pull never --no-build --wait`. Check `bash deploy/diagnostics.sh`. This profile protects real data with authentication.

Before updating, preserve the old source, image IDs, credentials and keys. Use `OWNVERO_BACKUP_KEY_FILE=/secure/backup-key bash deploy/upgrade.sh --no-build` with preloaded tags. If migration fails, keep writers stopped, restore to a fresh restore_ database with the previous image and matching keys, and reconcile outstanding work before cutover. See [backup and restore](docs/operations.md#back-up-verify-and-restore). `bash deploy/uninstall.sh --confirm` removes ordinary Compose services while preserving data volumes. Do not purge data as part of troubleshooting.

## Engineering verification

Use [developer setup](docs/development.md) on Node 24 with a disposable PostgreSQL 17 cluster. Keep the preview and test databases separate. No other worker should claim the test jobs. Some tests require an empty installation and permission to manage the test cluster. Do not use production credentials or a production database.

```sh
npm ci
npm run migrate
npm run typecheck
npm test
npm run test:integration
node --test deploy/instagram/installer.test.mjs
npm run build
TEST_URL=http://localhost:3080 node --import tsx --test --test-concurrency=1 test/*.browser.ts
node --import tsx --test --test-name-pattern='Creator journey' test/instagram-rules.integration.ts
```

For each Playwright engine use a fresh local demo and installed browser binaries. Set CHROME_BIN if Chromium is outside /usr/bin/chromium. Run `TEST_URL=http://localhost:3080 TEST_BROWSER=chromium CHECK_DEMO_WORKER=1 sh scripts/check-browsers.sh`, then repeat with firefox and webkit. The launcher splits the suite and waits between batches to respect login limits. Avoid parallel suites on the same sample tenant. For a new empty database named verify_delivery, point TEST_SETUP_URL to it, export the same test RUNTIME_PASSWORD and run `node --import tsx test/install.mjs`. Run `npm run build:demo` in a separate checkout to avoid replacing the ordinary Next output. No public deployment is needed.

## RC2 checks for the tester

Use [START-HERE.html](START-HERE.html) for the local commands. Record the source ID from BUILD.txt, clock time, browser and viewport on a private copy of the [acceptance matrix](INTERNAL-ACCEPTANCE-MATRIX.md). Run each scenario with a clean sample. Founder review is a separate decision.

1. Open Automations and use the text assistant to draft a comment trigger for GUIDE. Review the selected account and missing integration warnings. Change it to wait for a reply and tag the lead. Simulate a non-match, then GUIDE and a valid reply. Confirm the trace, no send, and that rollback produces a new published version. See [observed journeys](docs/experience-acceptance.md).
2. In AI Agents select sales and set a zero model budget. Check a sourced FAQ, a conflicting answer and a sensitive quote. Expect a citation for supported facts and human review where evidence or permission is missing.
3. In the inbox, use keyboard search to find a synthetic lead. Pause automation, add a note, qualify the contact and book a free slot. Inspect the contact timeline and booking funnel. Confirm a blocked overlap, and a payment total unchanged by a link click.
4. Preview a campaign with an opted-out contact. Confirm exclusion, review the audience and queue only the synthetic demo test. Verify the activity log. Open an intentionally failed contact update, inspect the trace, repair and replay once. Escalate any uncertain send instead of replaying it.
5. Check keyboard focus, Escape, reduced motion, 200% browser zoom and screen-reader announcements. Repeat the main journeys in both themes and on a phone and tablet. Record manual findings, including failures. See the [provider gate](PROVIDER-ACCEPTANCE.md) before any live test.

For a disposable local database, run the security sensitivity check using `SECURITY_TEST_DATABASE=<database-name> node scripts/check-security-mutations.mjs` with the exact local database name and matching DATABASE_URL. Run `node --import tsx scripts/ai-evaluation.ts development` and then the same command with `holdout`. These data have already been revealed. Use [the reliability drill](docs/reliability-drill.md) on a private test machine and the [performance procedures](PERFORMANCE-REPORT.md) for sustained workloads. Read [operator instructions](docs/operations.md) before upgrades.
