#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
test -f .env.instagram || { echo 'Run sh install.sh first'; exit 1; }
# Do not inherit demo or live service credentials from another checkout.
for key in $(sed -n 's/^\([A-Z_][A-Z_0-9]*\)=.*/\1/p' .env.instagram); do unset "$key"; done
unset COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_FILE
export NEXT_PUBLIC_OWNVERO_DEMO=0 PREVIEW=false INSTAGRAM_LOGIN=unified
if grep -qx 'SITE_HOST=localhost' .env.instagram; then
  export INSTAGRAM_LIVE_SENDS=false
  exec docker compose --env-file .env.instagram -p ownvero-instagram-local -f compose.yaml "$@"
fi
exec docker compose --env-file .env.instagram -p ownvero-instagram -f compose.yaml -f deploy/instagram/https.yaml "$@"
