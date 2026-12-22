#!/usr/bin/env bash
# Verify an encrypted Ownvero Chat backup by checking its SHA-256 digest, decrypting it,
# restoring into a disposable verification database, checking core schema/tables,
# and dropping the disposable database cleanly. Never touches the live database.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${OWNVERO_BACKUP_KEY_FILE:?Supply the absolute path to the original backup passphrase file}"
: "${1:?Provide a backup path (.dump.gpg) from the repository root}"
test -s "$OWNVERO_BACKUP_KEY_FILE"
test -s "$1"
test -s "$1.sha256"

sha=(sha256sum)
if ! command -v sha256sum >/dev/null; then sha=(shasum -a 256); fi
expected=$(awk 'NR==1 {print $1}' "$1.sha256")
actual=$("${sha[@]}" < "$1" | awk '{print $1}')
[[ "$expected" =~ ^[0-9a-f]{64}$ && "$actual" == "$expected" ]] || {
  echo 'Backup checksum mismatch. Verification failed.' >&2
  exit 1
}

# Complete decryption and the integrity check before opening pg_restore.
# The checksum is only a transport check and can be replaced with the dump.
gpg --batch --no-symkey-cache --decrypt --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" "$1" >/dev/null
db=(docker compose exec -T db)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then db=(sh deploy/instagram/compose.sh exec -T db); fi

verify_db="restore_verify_$$"
cleanup() {
  "${db[@]}" dropdb --if-exists -U ownvero "$verify_db" >/dev/null 2>&1 || true
}
"${db[@]}" createdb -U ownvero "$verify_db"
trap cleanup EXIT
gpg --batch --no-symkey-cache --decrypt --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" "$1" \
  | "${db[@]}" pg_restore --exit-on-error --single-transaction -U ownvero -d "$verify_db"

"${db[@]}" psql -U ownvero -d "$verify_db" -v ON_ERROR_STOP=1 -c \
  'select (select count(*) from migrations) as migrations, (select count(*) from workspaces) as workspaces, (select count(*) from contacts) as contacts, (select count(*) from messages) as messages, (select count(*) from flows) as flows;'

echo "Backup verified cleanly against disposable database ($verify_db dropped)."
