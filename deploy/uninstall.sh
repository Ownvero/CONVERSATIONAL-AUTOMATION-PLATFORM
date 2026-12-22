#!/usr/bin/env bash
# Safe self-hosted uninstall script. Requires --confirm to stop and remove containers.
# Database volumes are preserved unless --purge-volumes is ALSO explicitly passed.
set -euo pipefail
cd "$(dirname "$0")/.."

confirmed=0
purge_volumes=0
for arg in "$@"; do
  case "$arg" in
    --confirm) confirmed=1 ;;
    --purge-volumes) purge_volumes=1 ;;
    *) echo "Unknown option: $arg (usage: bash deploy/uninstall.sh --confirm [--purge-volumes])" >&2; exit 1 ;;
  esac
done

if [ "$confirmed" -ne 1 ]; then
  echo "Refusing to uninstall without --confirm." >&2
  echo "Usage: bash deploy/uninstall.sh --confirm [--purge-volumes]" >&2
  echo "Create an encrypted backup first: OWNVERO_BACKUP_KEY_FILE=/path/to/key bash deploy/backup.sh" >&2
  exit 1
fi

compose=(docker compose)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then compose=(sh deploy/instagram/compose.sh); fi

if [ "$purge_volumes" -eq 1 ]; then
  echo "Stopping Ownvero Chat services and permanently removing Docker volumes..."
  "${compose[@]}" down -v --remove-orphans
  echo "Services and volumes removed. Local encrypted backups in ./backups were NOT deleted."
else
  echo "Stopping Ownvero Chat services (preserving database volumes)..."
  "${compose[@]}" down --remove-orphans
  echo "Services stopped and removed. Database volumes are preserved."
fi
