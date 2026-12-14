#!/bin/sh
# Each fresh Playwright context starts a new sample session. Spread logins
# across separate one-minute windows and leave server throttling enabled.
set -eu
: "${TEST_URL:?Set TEST_URL to the isolated local demo origin}"
case "$TEST_URL" in http://127.0.0.1:*|http://localhost:*) ;; *) echo 'Use a local test server.' >&2; exit 1;; esac
case "${TEST_BROWSER:-chromium}" in chromium|webkit|firefox) ;; *) exit 1;; esac
for shard in 1 2 3; do
  if [ "$shard" != 1 ]; then sleep 61; fi
  npx playwright test --shard="$shard/3" --output="test-results/${TEST_BROWSER:-chromium}/$shard"
done
