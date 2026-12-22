#!/usr/bin/env bash
# Reassemble an internal kit from one commit and the reviewed audit and image inputs.
# Never copy the installed tree, its keys, a running database or untracked files.
set -euo pipefail
umask 077
export LC_ALL=C TZ=UTC
cd "$(dirname "$0")/.."
if [ "$#" -ne 2 ]; then
  echo 'Usage: bash deploy/package-internal.sh <reviewed-kit-inputs> <new-directory>' >&2
  exit 2
fi
inputs=$(realpath "$1")
dest=$(realpath -m "$2")
test ! -e "$dest" || { echo 'Choose a new output directory' >&2; exit 2; }
rev=$(git rev-parse HEAD)
runtime=d78993b1febc440bbb60640bb841b5cacf6815be
git merge-base --is-ancestor "$runtime" "$rev"
git diff --quiet "$runtime" "$rev" -- src public migrations package.json package-lock.json Dockerfile .dockerignore deploy/Postgres.Dockerfile next.config.mjs postcss.config.mjs tsconfig.json scripts ':!scripts/check-browsers.sh' || {
  echo 'Runtime has changed. Build, test and inventory a new image set.' >&2
  exit 1
}
stamp=$(git log -1 --format=%ct "$rev")
version=$(git show "$rev:package.json" |node -pe 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).version')
test "$version" = '1.0.0-rc.2'
src="ownvero-$version-source.tar.gz"
kit="ownvero-$version-linux-amd64.tar.gz"
images=ownvero-linux-amd64-images.tar.gz
mkdir -p "$dest"/{audit,preview}
git archive --prefix=ownvero/ "$rev" |gzip -n -9 >"$dest/$src"
test "$(gzip -dc "$dest/$src" | git get-tar-commit-id)" = "$rev"
cd "$dest"
tar xzf "$src"
if find ownvero \( -type l -o -name .env -o -name .env.demo\* -o -name .env.instagram -o -name '*.dump' -o -name '*.pem' -o -name '*.gpg' -o -name node_modules -o -name .git \) -print -quit |grep -q .; then
  echo 'Unexpected private or generated file in source archive' >&2
  exit 1
fi
cp "$inputs/$images" .
sha256sum -c ownvero/evidence/rc2/images.sha256
for name in {source,application,postgres}{.cdx.json,.scan.json,-licences.csv} npm-{licences.csv,notices.txt,production.json,full.json}; do
  cp "$inputs/audit/$name" audit/
done
for page in overview agents analytics automations growth inbox sales; do
  cp "$inputs/preview/$page.png" preview/
done
cp -R ownvero/evidence/rc2/measurements .
cp ownvero/deploy/KIT.md START-HERE.md
{
  echo "Ownvero Chat $version · internal evaluation only"
  echo "Source commit $rev"
  echo "Runtime commit $runtime"
  echo 'Branch dev/ownvero-v1-rc2'
  cat ownvero/evidence/rc2/images.txt
} >BUILD.txt
files=(ownvero audit measurements preview START-HERE.md BUILD.txt "$images")
find "${files[@]}" -type f -print0 |sort -z |xargs -0 sha256sum >SHA256SUMS
sha256sum -c --quiet SHA256SUMS
tar --format=gnu --sort=name --mtime="@$stamp" --owner=0 --group=0 --numeric-owner --mode='u+rwX,go-rwx' \
  -cf - "${files[@]}" SHA256SUMS |gzip -n -1 >"$kit"
sha256sum "$kit" "$src" "$images" >PACKAGES.sha256
sha256sum -c PACKAGES.sha256
