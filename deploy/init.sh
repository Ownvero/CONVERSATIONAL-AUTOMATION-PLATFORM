#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ]; then echo 'Existing .env preserved.'; exit 0; fi
command -v openssl >/dev/null
umask 077
set -C
admin="${1:-owner@example.test}"
site="${2:-http://localhost:3000}"
case "$admin" in *[!a-zA-Z0-9_.@+-]*) echo 'Invalid email'; exit 1;; esac
case "$site" in http://localhost:*|https://*) ;; *) echo 'Use an HTTPS origin or localhost.'; exit 1;; esac
case "$site" in *[!a-zA-Z0-9:./-]*) echo 'Invalid site';exit 1;;esac
{
  printf 'APP_ORIGIN=%s\nADMIN_EMAIL=%s\n' "${site%/}" "$admin"
  printf 'ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 20)"
  for key in MASTER_KEY POSTGRES_PASSWORD RUNTIME_PASSWORD; do
    value=$(openssl rand -hex 32)
    printf '%s=%s\n' "$key" "$value"
  done
  echo 'PREVIEW=false'
  echo 'BIND_ADDRESS=127.0.0.1'
  echo 'PORT=3000'
  echo 'TRUST_PROXY=0'
} >.env
echo 'Generated .env with private initial credentials. Protect it separately from backups.'
