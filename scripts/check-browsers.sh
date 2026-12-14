#!/bin/sh
# Each fresh Playwright context starts a new sample session. Spread logins
# across separate one-minute windows and leave server throttling enabled.
set -eu
: "${TEST_URL:?Set TEST_URL to the isolated local demo origin}"
case "$TEST_URL" in http://127.0.0.1:*|http://localhost:*) ;; *) echo 'Use a local test server.' >&2; exit 1;; esac
case "${TEST_BROWSER:-chromium}" in chromium|webkit|firefox) ;; *) exit 1;; esac
npx playwright test --shard=1/2 --output=test-results/first
sleep 61
npx playwright test --shard=2/2 --output=test-results/second
