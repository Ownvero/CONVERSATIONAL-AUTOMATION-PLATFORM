#!/bin/sh
# A preview gets its own project, volume, keys, image names and environment.
set -eu
cd "$(dirname "$0")/.."
case "${1:-start}" in start|build|stop|status) ;; *) echo "Usage: sh deploy/demo.sh [build|start|stop|status]" >&2; exit 2;; esac
for key in $(grep -Eoh '\$\{[A-Z_][A-Z_0-9]*' compose.yaml | cut -c3- | sort -u); do unset "$key"; done
unset COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_FILE
export PREVIEW=true INSTAGRAM_LIVE_SENDS=false TRUST_PROXY=0 BIND_ADDRESS=127.0.0.1
export PORT=3080 APP_ORIGIN=http://localhost:3080 DB_NAME=ownvero
export OWNVERO_IMAGE=ownvero:1.0.0-rc.2 OWNVERO_DB_IMAGE=ownvero:postgres17-rc2
if [ ! -f .env.demo-rc2 ]; then
  umask 077
  set -C
  command -v openssl >/dev/null
  {
    echo ADMIN_EMAIL=preview@ownvero.invalid
    for key in MASTER_KEY POSTGRES_PASSWORD RUNTIME_PASSWORD ADMIN_PASSWORD; do
      value=$(openssl rand -hex 32)
      printf '%s=%s\n' "$key" "$value"
    done
  } >.env.demo-rc2
fi
demo_compose() {
  docker compose --env-file .env.demo-rc2 -p ownvero-demo-rc2 -f compose.yaml -f deploy/demo.yaml "$@"
}
case "${1:-start}" in
  build)
    docker build -f deploy/Postgres.Dockerfile -t "$OWNVERO_DB_IMAGE" .
    demo_compose build migrate ;;
  start)
    demo_compose up -d --wait --wait-timeout 240 --no-build --pull never
    if [ "$(demo_compose port web 3000)" != '127.0.0.1:3080' ]; then
      echo 'Missing private browser port. Inspect docker compose and Docker network settings.' >&2
      exit 1
    fi
    echo 'Open http://localhost:3080 on this computer. Only use sample data.' ;;
  stop) demo_compose down ;;
  status) demo_compose ps -a ;;
esac
