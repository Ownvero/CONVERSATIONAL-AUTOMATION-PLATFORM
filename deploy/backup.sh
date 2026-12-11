#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
: "${OWNVERO_BACKUP_KEY_FILE:?Supply the absolute path of the separate backup passphrase file}"
test -s "$OWNVERO_BACKUP_KEY_FILE"
mkdir -p backups
dest="backups/ownvero-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump.gpg"
db="${1:-ownvero}"
[[ "$db" =~ ^[a-z][a-z0-9_]{0,60}$ ]]
compose=(docker compose)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then compose=(sh deploy/instagram/compose.sh); fi
"${compose[@]}" exec -T db pg_dump -U ownvero -Fc "$db" | gpg --batch --symmetric --cipher-algo AES256 --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" --output "$dest.partial"
mv "$dest.partial" "$dest"
sha256sum "$dest" > "$dest.sha256"
printf '%s\n' "$dest"
