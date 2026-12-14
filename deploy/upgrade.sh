#!/usr/bin/env bash
# Safe self-hosted upgrade: pre-flight checks, pre-upgrade encrypted backup,
# image build, idempotent migration apply, service restart, and health verification.
set -euo pipefail
cd "$(dirname "$0")/.."

skip_backup=0
for arg in "$@"; do
  case "$arg" in
    --skip-backup) skip_backup=1 ;;
    *) echo "Unknown option: $arg (supported: --skip-backup)" >&2; exit 1 ;;
  esac
done

compose=(docker compose)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then compose=(sh deploy/instagram/compose.sh); fi

command -v docker >/dev/null || { echo 'Docker is required.' >&2; exit 1; }

if [ "$skip_backup" -eq 0 ]; then
  if [ -n "${OWNVERO_BACKUP_KEY_FILE:-}" ] && [ -s "$OWNVERO_BACKUP_KEY_FILE" ]; then
    echo "Creating pre-upgrade encrypted backup..."
    backup_path=$(bash deploy/backup.sh)
    echo "Pre-upgrade backup saved to: $backup_path"
  else
    echo "Set OWNVERO_BACKUP_KEY_FILE for an automatic pre-upgrade backup, or re-run with --skip-backup." >&2
    exit 1
  fi
fi

echo "Building updated images..."
"${compose[@]}" build

echo "Applying database migrations..."
"${compose[@]}" run --rm api node --import tsx scripts/migrate.ts

echo "Restarting services..."
"${compose[@]}" up -d --remove-orphans

echo "Waiting for health check..."
for i in $(seq 1 30); do
  if "${compose[@]}" exec -T api node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "Upgrade complete. API health check passed."
    exit 0
  fi
  sleep 2
done

echo "API did not pass health check within 60 seconds. Inspect logs with: docker compose logs api worker" >&2
exit 1
