#!/usr/bin/env bash
# Self-hosted diagnostics: inspects database connectivity, migrations, job queues,
# uncertain deliveries, worker activity, key-ring configuration, and TLS posture.
# Never prints secrets, tokens, or MASTER_KEY values.
set -euo pipefail
cd "$(dirname "$0")/.."

compose=(docker compose)
db_name="${1:-ownvero}"
if [ -z "${1:-}" ]; then
  configured="${DB_NAME:-$(sed -n 's/^DB_NAME=//p' .env 2>/dev/null | tr -d '\r' || true)}"
  db_name="${configured:-ownvero}"
fi
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then
  compose=(sh deploy/instagram/compose.sh)
  if [ -z "${1:-}" ] && [ -f .env.instagram ]; then
    db_name=$(sed -n 's/^DB_NAME=//p' .env.instagram | tr -d '\r')
  fi
fi

echo "=== Ownvero Chat Diagnostics ($(date -u +%Y-%m-%dT%H:%M:%SZ)) ==="
echo "Architecture: $(uname -s) $(uname -m)"

echo ""
echo "--- Key-Ring & Posture (redacted) ---"
if [ -n "${MASTER_KEY:-}" ]; then echo "MASTER_KEY: set (length ${#MASTER_KEY})"; else echo "MASTER_KEY: env not exported in shell (check .env / compose)"; fi
if [ -n "${MASTER_KEY_PREVIOUS:-}" ]; then echo "MASTER_KEY_PREVIOUS: set (rotation in progress)"; else echo "MASTER_KEY_PREVIOUS: unset"; fi
echo "PREVIEW: ${PREVIEW:-unset}"
echo "APP_ORIGIN: ${APP_ORIGIN:-unset}"

if command -v docker >/dev/null 2>&1; then
  echo ""
  echo "--- Container Status ---"
  "${compose[@]}" ps || true

  echo ""
  echo "--- Database & Queue Health ---"
  "${compose[@]}" exec -T db psql -U ownvero -d "$db_name" -v ON_ERROR_STOP=1 -c "
    select
      (select count(*) from migrations) as applied_migrations,
      (select count(*) from workspaces) as workspaces,
      (select count(*) from workspaces where demo) as demo_workspaces,
      (select count(*) from jobs where status='pending') as jobs_queued,
      (select max(last_at) from heartbeats where name='worker') as worker_seen,
      (select count(*) from jobs where status='working') as jobs_working,
      (select count(*) from jobs where status='dead') as jobs_dead,
      (select count(*) from messages where status='uncertain') as uncertain_deliveries;
  " || echo "Database query failed (is the stack running?)"
else
  echo "Docker not available in PATH."
fi
