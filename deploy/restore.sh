#!/usr/bin/env bash
# Never restore over a live database. Use a new database in the existing cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${OWNVERO_BACKUP_KEY_FILE:?Supply the absolute path to the original backup passphrase file}"
: "${1:?Provide a backup path from the repository root}" "${2:?Provide an unused database name starting with restore_}"
[[ "$2" =~ ^restore_[a-z0-9_]{1,48}$ ]] || { echo 'Invalid restore database name' >&2; exit 1; }
sha256sum --check "$1.sha256"
db=(docker compose exec -T db)
if [ "${OWNVERO_INSTAGRAM:-}" = 1 ]; then db=(sh deploy/instagram/compose.sh exec -T db); fi
"${db[@]}" createdb -U ownvero "$2"
gpg --batch --decrypt --pinentry-mode loopback --passphrase-file "$OWNVERO_BACKUP_KEY_FILE" "$1" | "${db[@]}" pg_restore --exit-on-error --single-transaction -U ownvero -d "$2"
"${db[@]}" psql -U ownvero -d "$2" -v ON_ERROR_STOP=1 -c 'select (select count(*) from migrations) migrations, (select count(*) from contacts) contacts, (select count(*) from messages) messages;'
