#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
test -f .env.instagram || { echo 'Run sh install.sh first.' >&2; exit 1; }

# A shell variable takes precedence over Compose --env-file. Clear every
# interpolated key, even when an optional setting is absent from older files.
for key in $(grep -Eoh '\$\{[A-Z_][A-Z_0-9]*' compose.yaml deploy/instagram/https.yaml | cut -c3- | sort -u); do
  unset "$key"
done
unset COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_FILE
export NEXT_PUBLIC_OWNVERO_DEMO=0 PREVIEW=false INSTAGRAM_LOGIN=unified

# The installer writes these two values without quotes. Accept CRLF edits
# but never silently switch volumes if the profile markers disagree.
host=$(sed -n 's/^SITE_HOST=//p' .env.instagram | tr -d '\r')
origin=$(sed -n 's/^APP_ORIGIN=//p' .env.instagram | tr -d '\r')
if [ "$host" = localhost ] && printf '%s\n' "$origin" | grep -Eq '^http://localhost:[0-9]+$'; then
  export INSTAGRAM_LIVE_SENDS=false
  exec docker compose --env-file .env.instagram -p ownvero-instagram-local -f compose.yaml "$@"
fi
if [ -z "$host" ] || [ "$host" = localhost ] || [ "$origin" != "https://$host" ]; then
  echo 'Check SITE_HOST and APP_ORIGIN in .env.instagram. Use the unquoted values from your original installation.' >&2
  exit 1
fi
exec docker compose --env-file .env.instagram -p ownvero-instagram -f compose.yaml -f deploy/instagram/https.yaml "$@"
