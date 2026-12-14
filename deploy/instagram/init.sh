#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
if [ -e .env.instagram ]; then echo 'Existing .env.instagram preserved.'; exit 1; fi
email=${1:-}
domain=${2:-}
case "$email" in *[!A-Za-z0-9_.@+-]*|'') echo 'Provide the owner email'; exit 1;; esac
# Match the account validator before writing settings or starting PostgreSQL.
if [ "${#email}" -gt 254 ] || ! printf '%s\n' "$email" | grep -Eq '^([A-Za-z0-9_+-]+\.)*[A-Za-z0-9_+-]+@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$'; then
 echo 'Use a valid owner email address such as owner@example.com.' >&2
 exit 1
fi
origin="https://$domain"
port=3710
proxy=1
image=ownvero:instagram
if [ "$domain" = localhost ]; then
 origin=http://localhost:3700
 port=3700
 proxy=0
 image=ownvero:instagram-local
elif ! printf '%s\n' "$domain" | grep -Eq '^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$'; then
 echo 'Use a hostname such as chat.yourdomain.com, with no https prefix or path.'
 exit 1
fi
case "$domain" in *[!a-zA-Z0-9.-]*) exit 1;; esac
command -v openssl >/dev/null
umask 077
# Create all credentials first. A failing random source must not leave a
# truncated configuration that the next attempt mistakes for an installation.
credentials=$(
 for key in ADMIN_PASSWORD MASTER_KEY POSTGRES_PASSWORD RUNTIME_PASSWORD INSTAGRAM_VERIFY_TOKEN; do
   value=$(openssl rand -hex 32) || exit 1
   [ "${#value}" -eq 64 ] || exit 1
   printf '%s=%s\n' "$key" "$value"
 done
)
set -C
{
 printf 'APP_ORIGIN=%s\nSITE_HOST=%s\nADMIN_EMAIL=%s\n' "$origin" "$domain" "$email"
 printf 'PORT=%s\nTRUST_PROXY=%s\nOWNVERO_IMAGE=%s\n' "$port" "$proxy" "$image"
 printf '%s\n' "$credentials"
 cat <<'CONF'
DB_NAME=ownvero
PREVIEW=false
BIND_ADDRESS=127.0.0.1
INSTAGRAM_LOGIN=unified
INSTAGRAM_LIVE_SENDS=false
INSTAGRAM_LIVE_COMMENTS_ENTITLED=false
INSTAGRAM_TEST_USERNAME=
INSTAGRAM_META_APP_ID=
INSTAGRAM_META_CONFIG_ID=
INSTAGRAM_META_APP_SECRET=
PRIVACY_OPERATOR=
PRIVACY_EMAIL=
WORKSPACE_NAME=Ownvero Conversations
CONF
} > .env.instagram
echo 'Created .env.instagram. Store it securely. Never include it when giving the package to someone else.'
