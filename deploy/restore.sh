#!/usr/bin/env bash
# Never restore over a live database. Use a new database in the existing cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${OWNVERO_BACKUP_KEY_FILE:?Supply the absolute path to the original backup passphrase file}"
: "${1:?Provide a backup path from the repository root}" "${2:?Provide an unused database name starting with restore_}"
[[ "$2" =~ ^restore_[a-z0-9_]{1,48}$ ]] || { echo 'Invalid restore database name' >&2; exit 1; }
# Match the supplied dump, even after moving it to a new directory. Do not
# trust a filename from the checksum file or create a database on mismatch.
test -s "$OWNVERO_BACKUP_KEY_FILE"
test -s "$1"
sha=(sha256sum)
if ! command -v sha256sum >/dev/null; then sha=(shasum -a 256); fi
expected=$(awk 'NR==1 {print $1}' "$1.sha256")
actual=$("${sha[@]}" < "$1" | awk '{print $1}')
[[ "$expected" =~ ^[0-9a-f]{64}$ && "$actual" == "$expected" ]] || { echo 'Backup checksum mismatch. Restore cancelled.' >&2; exit 1; }
# Complete decryption and the integrity check before opening pg_restore.
# The checksum is only a transport check and can be replaced with the dump.
gpg --batch --no-symkey-cache --decrypt --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" "$1" >/dev/null
db=(docker compose exec -T db)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then db=(sh deploy/instagram/compose.sh exec -T db); fi
"${db[@]}" createdb -U ownvero "$2"
gpg --batch --no-symkey-cache --decrypt --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" "$1" | "${db[@]}" pg_restore --exit-on-error --single-transaction -U ownvero -d "$2"
"${db[@]}" psql -U ownvero -d "$2" -v ON_ERROR_STOP=1 -c 'select (select count(*) from migrations) migrations, (select count(*) from contacts) contacts, (select count(*) from messages) messages;'
