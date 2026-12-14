#!/usr/bin/env bash
# Safe self-hosted upgrade: pre-flight checks, pre-upgrade encrypted backup,
# image build, idempotent migration apply, service restart, and health verification.
set -euo pipefail
cd "$(dirname "$0")/.."

skip_backup=0
no_build=0
for arg in "$@"; do
  case "$arg" in
    --skip-backup) skip_backup=1 ;;
    --no-build) no_build=1 ;;
    *) echo "Unknown option: $arg (supported: --skip-backup, --no-build)" >&2; exit 1 ;;
  esac
done

compose=(docker compose)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then compose=(sh deploy/instagram/compose.sh); fi

command -v docker >/dev/null || { echo 'Docker is required.' >&2; exit 1; }

"${compose[@]}" config -q
if [ "$skip_backup" -eq 0 ] && [ ! -s "${OWNVERO_BACKUP_KEY_FILE:-}" ]; then
  echo "Set OWNVERO_BACKUP_KEY_FILE for an automatic pre-upgrade backup, or re-run with --skip-backup." >&2
  exit 1
fi
if [ "$no_build" -eq 0 ]; then
  echo "Building updated image while the previous version is available..."
  "${compose[@]}" build migrate
else
  while read -r image; do
    docker image inspect "$image" >/dev/null
  done < <("${compose[@]}" config --images)
fi

echo "Stopping writers before taking the recovery snapshot..."
"${compose[@]}" stop web api worker
if [ "$skip_backup" -eq 0 ]; then
  if ! backup_path=$(bash deploy/backup.sh) || ! bash deploy/verify-backup.sh "$backup_path"; then
    echo "Backup verification failed. No migration attempted. Restarting previous containers." >&2
    "${compose[@]}" start api worker web
    exit 1
  fi
  echo "Verified backup saved to $backup_path"
fi
echo "Applying migrations as the installation owner and waiting for all services..."
"${compose[@]}" up -d --no-build --wait --wait-timeout 240
"${compose[@]}" exec -T api node -e '
fetch("http://127.0.0.1:3101/api/v1/health").then(r=>r.json()).then(h=>{
  if(!h.ok || !h.database || !h.worker)process.exit(1)
}).catch(()=>process.exit(1))'
echo "Upgrade complete. Database, API and worker are healthy."
