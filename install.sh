#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077

fail() { printf '%s\n' "$1" >&2; exit 1; }
compose() { sh deploy/instagram/compose.sh "$@"; }
require_docker() {
  docker compose version >/dev/null || fail 'Install Docker Compose v2 first.'
  docker info >/dev/null || fail 'Start Docker and check your account can access it.'
}
diagnose() {
  compose ps -a
  compose exec -T api node scripts/check-instagram.mjs "$@"
}
usage='Use sh install.sh local EMAIL, sh install.sh server EMAIL HOSTNAME, sh install.sh resume or sh install.sh check.'
mode=${1:-}
email=${2:-}
domain=${3:-}
if [ -f .env.instagram ]; then
  case "$mode" in
    check) require_docker; diagnose; exit 0;;
    resume) [ "$#" -eq 1 ] || fail 'Resume reuses the original settings. Run sh install.sh resume.';;
    *) fail 'Already configured. Run sh install.sh check to inspect services or sh install.sh resume to rebuild with the original settings.';;
  esac
else
  if [ -z "$mode" ]; then
    printf 'Choose local for a laptop or server for a public HTTPS host [local]  '
    read -r mode
    mode=${mode:-local}
  fi
  case "$mode" in
    local) [ "$#" -le 2 ] || fail "$usage"; domain=localhost; project=ownvero-instagram-local;;
    server) [ "$#" -le 3 ] || fail "$usage"; project=ownvero-instagram;;
    check|resume) fail 'This folder has no .env.instagram. Locate the original private settings before continuing.';;
    *) fail "$usage";;
  esac
  if [ -z "$email" ]; then printf 'Owner email  '; read -r email; fi
  if [ -z "$domain" ]; then printf 'Public hostname without https or a path  '; read -r domain; fi
  if [ "$mode" = server ] && [ "$domain" = localhost ]; then fail 'Choose local for localhost.'; fi
  command -v openssl >/dev/null || fail 'Install OpenSSL first.'
fi

require_docker
docker compose up --help | grep -q -- '--wait-timeout' || fail 'Update Docker Compose to a version with --wait-timeout support.'
if [ "$mode" != resume ]; then
  if docker volume inspect "${project}_records" >/dev/null 2>&1; then
    fail 'An existing database volume was found. Recover the original private .env.instagram and run sh install.sh resume.'
  fi
  sh deploy/instagram/init.sh "$email" "$domain"
fi

echo '1/4  Validating the installation settings'
compose config --quiet
echo '2/4  Building the web app, API and worker'
compose build migrate || fail 'Build interrupted. Check Docker disk space and network access, then run sh install.sh resume. Keep .env.instagram.'
echo '3/4  Waiting for migrations and service health'
if ! compose up -d --no-build --wait --wait-timeout 240; then
  compose ps -a || true
  fail 'Services did not start cleanly. Check port conflicts, database storage and migration status. Keep .env.instagram and run sh install.sh resume after fixing the cause.'
fi
echo '4/4  Testing sign-in protection, database and worker'
diagnose --core || fail 'Service checks failed. Use sh install.sh check to diagnose the installation. Keep the database volume and .env.instagram.'
if [ "$mode" != resume ]; then
  echo 'Use the owner email and initial ADMIN_PASSWORD in the private .env.instagram file. Change the password in Settings.'
fi
echo 'On a public server, run sh install.sh check after configuring DNS, privacy and Meta. Open START-HERE.html for instructions.'
