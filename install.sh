#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
mode=${1:-}
email=${2:-}
domain=${3:-}
if [ -z "$mode" ]; then
 printf 'Choose local for a laptop or server for a public HTTPS host [local]  '
 read -r mode
 mode=${mode:-local}
fi
case "$mode" in
  local) domain=localhost; project=ownvero-instagram-local;;
  server) project=ownvero-instagram;;
  *) echo 'Use sh install.sh local EMAIL or sh install.sh server EMAIL HOSTNAME'; exit 1;;
esac
if [ -f .env.instagram ]; then
 echo 'This folder is already configured. Use the restart or upgrade steps in START-HERE.html.'
 exit 1
fi
if [ -z "$email" ]; then printf 'Owner email  '; read -r email; fi
if [ -z "$domain" ]; then printf 'Public hostname without https or a path  '; read -r domain; fi
if [ "$mode" = server ] && [ "$domain" = localhost ]; then echo 'Choose local for localhost.'; exit 1; fi
command -v openssl >/dev/null || { echo 'Install OpenSSL first.'; exit 1; }
docker compose version >/dev/null || { echo 'Start Docker with the Compose v2 plugin first.'; exit 1; }
docker info >/dev/null || { echo 'Docker is not running or accessible.'; exit 1; }
if docker volume inspect "${project}_records" >/dev/null 2>&1; then
 echo 'An existing database volume was found. Use the original private .env.instagram to upgrade.'
 exit 1
fi
sh deploy/instagram/init.sh "$email" "$domain"
sh deploy/instagram/compose.sh config --quiet
sh deploy/instagram/compose.sh build migrate
sh deploy/instagram/compose.sh up -d --no-build --wait --wait-timeout 240
printf 'Sign in at %s\n' "$(sed -n 's/^APP_ORIGIN=//p' .env.instagram)"
echo 'Open .env.instagram in a private editor for the initial ADMIN_PASSWORD. Change it in Settings.'
echo 'Instagram sending is off. Open START-HERE.html for the next steps.'
