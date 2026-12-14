# Local product acceptance · 14 December 2026

Six Playwright journeys passed against an isolated Forma Studio demo, a production Next.js build, the local API, PostgreSQL 17.12 and one worker. The run used Node 24.22.3, Playwright 1.66.0 and headless Chromium 156.0.8078.79 on a shared Linux host. The production build included the CRM and toast fixes. The new simulator validation ran directly in Playwright and the graph tests. The tablet journey passed a second time with extra motion and magnification checks. The tablet case also passed separately on Firefox and WebKit. WebKit initially lacked libGLESv2 in the system search path. Its successful run used locally unpacked Debian libraries through LD_LIBRARY_PATH with the Playwright host-library preflight disabled.

## Observed task durations

Each value is one observation from the same successful six-test run. The runner uses a monotonic clock from the first action through the corresponding visible assertion or server acknowledgement. The browser fills text automatically. The measurements include waits for the interface and API and exclude workspace startup. Shared host load varied. No percentiles, human completion times, comparisons or provider latencies can be inferred.

| Task | Elapsed | Completion check |
|---|---:|---|
| Generate and review an Instagram comment reply | 4.121 s | The saved draft opened with two nodes |
| Edit in natural language | 2.131 s | Reviewed two changes, added a reply wait and tag, saved four nodes |
| Diagnose a mismatched trigger in the simulator | 1.006 s | Corrected the keyword, supplied a reply and inspected the tag trace |
| Roll back a published automation | 3.056 s | Republished the first version as version three, verified all three snapshots |
| Find a customer and take over by keyboard | 0.814 s | The thread showed a pause and offered to allow automation again |
| Configure a sales adviser and test escalation | 2.812 s | Instagram only, zero model tokens, a custom quote required human review |
| Qualify a prospect and book a slot | 5.663 s | Confirmed four criteria, saw the estimated deal value and reserved an existing slot for that contact |
| Inspect the outcome | 3.446 s | Found the appointment in contact history, filtered for bookings, then confirmed zero payments |
| Review campaign eligibility and queue one recipient | 2.682 s | Eligible and excluded counts balanced, an unsubscribe link appeared and the API scheduled one test |
| Diagnose and recover a failed automation | 7.809 s | Repaired the missing field in Contacts, confirmed replay and checked the completed step |

The calendar service, slot and pipeline existed before the qualification timer began. The booking was cancelled after inspection. The campaign worker subsequently recorded one demo message and zero conversions. The campaign approval checkbox applies to broadcasts. The preview explicitly warns that one-recipient tests bypass that wait. Only the one-recipient test was submitted.

The recovery setup created a fictional contact with no channel identity and a webhook workflow that only updates its lifecycle stage. Duplicate submissions with the same event ID yielded one failed run. The simulator rejected the same missing field without changing the test contact. The operator corrected the profile, replayed the original input once and checked the stored stage. The original failed run then refused another replay. This exercises an internal CRM mutation, with no ambiguous provider write.

## Access and presentation

At 820 × 1180 CSS pixels the test searched with the slash key, moved to a result with the down arrow, opened it with Enter and used T to take over and restore automation. It checked named regions, the message textbox, button names and keyboard focus. An axe scan of this Inbox state returned no violations under the WCAG 2.0 and 2.1 A and AA tags. The first scan found 4.25 to 1 contrast on a success notification. The light theme now uses the workspace green for that text.

The test enabled reduced motion and checked computed transition and animation durations. At 640 × 480 it verified reflow at the CSS viewport equivalent of a 1280 × 960 window zoomed to 200%, command palette focus, the search status announcement, a named outcome selector and no main-region horizontal overflow. Chromium separately reported 2× visual viewport magnification under pinch emulation and the keyboard changed the outcome filter.

Automated semantics cannot confirm spoken output or every focus transition. Native screen readers, physical tablets, browser-menu zoom, touch gestures and a full WCAG audit remain unverified. No real Instagram event, delivery, provider token, paid AI call or payment was involved. These checks cannot establish live activation in under a minute.

## Reproduce

Use a disposable seeded preview database and loopback addresses. Start the web application, API and worker with the same preview configuration. The journeys create persistent demo records. Use separate databases or run browser suites serially to avoid collisions.

```sh
TEST_URL=http://127.0.0.1:3255 CHECK_DEMO_WORKER=1 npm run test:browser -- e2e/experience.spec.ts
node --import tsx --test --test-concurrency=1 test/gallery.test.ts test/editor.test.ts test/engine.test.ts test/v1-studio-engine.test.ts
```

Set TEST_BROWSER to firefox or webkit and append the Playwright option `-g tablet` to repeat the tablet case on those engines.

The suite checks preview mode and demo workspace identity before mutations. It blocks campaign creation outside a single test recipient and rejects simulator API writes. Without `CHECK_DEMO_WORKER=1` the campaign test stops at queue acceptance and the recovery case is skipped. Each timed step prints a `demo-task` JSON line and attaches that record to the Playwright result. The four focused unit suites passed 68 tests.
