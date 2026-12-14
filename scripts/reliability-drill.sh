#!/usr/bin/env bash
# Exercise only a fresh local PostgreSQL cluster. Never source an application's .env.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
for binary in docker node gpg openssl; do command -v "$binary" >/dev/null; done
docker compose version >/dev/null
endpoint=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
[[ "$endpoint" == unix://* ]] || { echo 'A local Docker daemon is required.' >&2; exit 1; }
scratch=$(mktemp -d /tmp/ownvero-drill-XXXXXXXXXX)
export COMPOSE_PROJECT_NAME="ownvero_drill_$(openssl rand -hex 8)"
export COMPOSE_FILE="$scratch/compose.yaml" COMPOSE_DISABLE_ENV_FILE=1
export GNUPGHOME="$scratch/pgp" OWNVERO_BACKUP_KEY_FILE="$scratch/backup.key"
unset COMPOSE_ENV_FILES OWNVERO_INSTAGRAM
mkdir "$scratch/deploy" "$GNUPGHOME"
cp deploy/{backup,restore,verify-backup}.sh "$scratch/deploy/"
openssl rand -hex 32 > "$OWNVERO_BACKUP_KEY_FILE"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
runtime=$(openssl rand -hex 32)
master=$(openssl rand -hex 32)
# Keep a fixed port across the restart, including Docker versions that
# reassign ephemeral published ports. Fail closed if the port is taken.
export DRILL_PORT=$(node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
cat > "$COMPOSE_FILE" <<'YML'
services:
  db:
    image: postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67
    ports: ["127.0.0.1:${DRILL_PORT}:5432"]
    environment:
      POSTGRES_USER: ownvero
      POSTGRES_DB: ownvero
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes: [records:/var/lib/postgresql/data]
volumes:
  records: {}
YML
compose() { docker compose --project-name "$COMPOSE_PROJECT_NAME" --file "$COMPOSE_FILE" "$@"; }
cleanup_drill() {
  if [[ -n "${child:-}" ]]; then kill "$child" 2>/dev/null || true; wait "$child" || true; fi
  compose down --volumes --timeout 5
  gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup_drill EXIT
trap 'exit 130' INT TERM
compose up --detach db
ready() {
  for ((i=0; i<100; i++)); do
    if compose exec -T db pg_isready -h 127.0.0.1 -U ownvero -d ownvero >/dev/null; then
      [[ "$(compose port db 5432)" == "127.0.0.1:$DRILL_PORT" ]] || exit 1
      return 0
    fi
    sleep .3
  done
  echo 'Disposable PostgreSQL failed readiness' >&2
  exit 1
}
ready
database=ownvero
runtime_node() {
  env -i HOME="$HOME" PATH="$PATH" DOTENV_CONFIG_PATH=/dev/null APP_ORIGIN=http://127.0.0.1:3000 MASTER_KEY="$master" \
    DATABASE_URL="postgres://ownvero_server:$runtime@127.0.0.1:$DRILL_PORT/$database" \
    DRILL_PATH="$scratch" node --import tsx "$@"
}
migrate() {
  env -i HOME="$HOME" PATH="$PATH" DOTENV_CONFIG_PATH=/dev/null RUNTIME_PASSWORD="$runtime" \
    DATABASE_URL="postgres://ownvero:$POSTGRES_PASSWORD@127.0.0.1:$DRILL_PORT/$database" \
    node --import tsx scripts/migrate.ts >/dev/null
}
migrate
runtime_node scripts/reliability-drill.ts prepare &
child=$!
for ((i=0; i<800; i++)); do
  [[ -f "$scratch/interrupted" ]] && break
  if ! kill -0 "$child" 2>/dev/null; then wait "$child"; exit 1; fi
  sleep .1
done
[[ -f "$scratch/interrupted" ]] || { echo 'Transport checkpoint timed out.' >&2; exit 1; }
# Kill only the isolated database process during open transactions. A restart
# must perform crash recovery from WAL on the same throwaway named volume.
compose kill --signal SIGKILL db
compose start db
ready
touch "$scratch/restarted"
wait "$child"
unset child
backup=$(bash "$scratch/deploy/backup.sh" ownvero)
bash "$scratch/deploy/verify-backup.sh" "$backup"
database=restore_drill
bash "$scratch/deploy/restore.sh" "$backup" "$database"
runtime_node scripts/reliability-drill.ts access
migrate
runtime_node scripts/reliability-drill.ts resume
