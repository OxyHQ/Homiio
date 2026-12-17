#!/usr/bin/env bash
# Builds the Bloom web app (`packages/native`) into packages/native/.bloom/dist/web and checks the result:
#
#   deploy/web/build.sh
#
# BLOOM_CMD is the compiler: `bloom` by default, or any command that runs it. `--release` builds the production page: it reads
# https://api.homiio.com (bloom.json's `config.homiioApi`).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root/packages/native"
# shellcheck disable=SC2086 # BLOOM_CMD is a command line, split on purpose.
${BLOOM_CMD:-bloom} build web --renderer dom --release

dist="$root/packages/native/.bloom/dist/web"
for file in index.html entry.js bloom.css robots.txt sitemap.xml llms.txt manifest.json .well-known/assetlinks.json; do
  [ -f "$dist/$file" ] || { echo "build.sh: $dist/$file was not written" >&2; exit 1; }
done
# The API's address is in whichever of the build's scripts holds the module that names it (the entry, or a chunk of it).
grep -a -q 'https://api.homiio.com' "$dist"/*.js || { echo "build.sh: the page does not read https://api.homiio.com" >&2; exit 1; }
# No React in a page that claims to have none.
if grep -a -q -E 'react-dom|react-native|react/jsx|jsx-runtime|jsxDEV|__REACT_' "$dist"/*.js; then
  echo "build.sh: the bundle names React" >&2
  exit 1
fi
echo "build.sh: $(find "$dist" -type f | wc -l | tr -d ' ') files, $(du -sh "$dist" | cut -f1), in $dist"
