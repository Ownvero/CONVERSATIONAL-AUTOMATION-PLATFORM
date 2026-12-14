#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
: "${OWNVERO_BACKUP_KEY_FILE:?Supply the absolute path of the separate backup passphrase file}"
test -s "$OWNVERO_BACKUP_KEY_FILE"
mkdir -p backups
dest="backups/ownvero-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump.gpg"
db="${1:-ownvero}"
compose=(docker compose)
if [ -z "${1:-}" ]; then
  configured="${DB_NAME:-$(sed -n 's/^DB_NAME=//p' .env 2>/dev/null | tr -d '\r' || true)}"
  db="${configured:-ownvero}"
fi
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then
  compose=(sh deploy/instagram/compose.sh)
  if [ -z "${1:-}" ]; then
    # A recovered installation can use a different database in the same volume.
    db=$(sed -n 's/^DB_NAME=//p' .env.instagram | tr -d '\r')
  fi
fi
[[ "$db" =~ ^[a-z][a-z0-9_]{0,60}$ ]] || { echo 'Check the database name before backing up.' >&2; exit 1; }
sha=(sha256sum)
if ! command -v sha256sum >/dev/null; then sha=(shasum -a 256); fi
command -v "${sha[0]}" >/dev/null || { echo 'Install sha256sum or shasum first.' >&2; exit 1; }
trap 'rm -f "$dest.partial"' EXIT
"${compose[@]}" exec -T db pg_dump -U ownvero -Fc "$db" | gpg --batch --no-symkey-cache --symmetric --cipher-algo AES256 --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" --output "$dest.partial"
mv "$dest.partial" "$dest"
"${sha[@]}" "$dest" > "$dest.sha256"
printf '%s\n' "$dest"
