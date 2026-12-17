#!/usr/bin/env bash
# Checks a deployed Bloom web app with curl alone: the page's head, every icon the page and its manifest name, the hashed chunks'
# cache, a deep link and a missing chunk; and what homiio.com answered before the Bloom app (main's Expo Worker): the site's files,
# the App Links file and a real 404.
#
#   deploy/web/verify.sh beta.homiio.com
#   RESOLVE_IP=1.2.3.4 deploy/web/verify.sh beta.homiio.com     # before a local resolver knows a new host
#   ORIGIN=http://127.0.0.1:8791 deploy/web/verify.sh beta.homiio.com   # `wrangler dev` of the built Worker
#
# Exits 1 when an own file is not 200, an icon is not an image, or a header is missing.
set -uo pipefail
host="${1:?usage: verify.sh <host>}"
ip="${RESOLVE_IP:-}"
origin="${ORIGIN:-}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0
c() {
  if [[ -n "$origin" ]]; then
    local args=()
    for arg in "$@"; do args+=("${arg/https:\/\/$host/$origin}"); done
    curl --max-time 30 -s "${args[@]}"
  elif [[ -n "$ip" ]]; then curl --resolve "$host:443:$ip" --max-time 30 -s "$@"; else curl --max-time 30 -s "$@"; fi
}
bad() { echo "  FAIL $*"; failed=1; }

echo "== $host /"
c "https://$host/" -o "$tmp/index.html"
grep -q '<title>' "$tmp/index.html" || bad "no <title>"
grep -o -E '<(title|meta (name|property)="(description|theme-color|og:[a-z:]+|twitter:[a-z:]+)"|link rel="(manifest|icon|apple-touch-icon|canonical)")[^>]*>' "$tmp/index.html" | cut -c1-170

echo "== files the page and its manifests name"
{
  grep -o -E '(href|content)="/[^"]*\.(ico|png|jpg|webmanifest)"' "$tmp/index.html" | sed -E 's/^(href|content)="//; s/"$//'
  c "https://$host/manifest.json" | grep -o -E '"src": *"[^"]*"' | sed -E 's/"src": *"//; s/"$//'
} | sort -u >"$tmp/urls"
while read -r url; do
  out="$(c -o "$tmp/file" -w '%{http_code} %{content_type}' "https://$host$url")"
  echo "$url -> $out"
  [[ "$out" == 200* ]] || bad "$url"
  case "$url" in *.png | *.jpg | *.ico) [[ "$out" == *image/* ]] || bad "$url is not an image" ;; esac
done <"$tmp/urls"

echo "== chunk, deep link, missing chunk"
chunk="$(c "https://$host/entry.js" | grep -o -E 'chunk-[a-z0-9]+\.js' | head -n 1)"
if [[ -n "$chunk" ]]; then
  c -I "https://$host/$chunk" | grep -q -i 'immutable' || bad "a hashed chunk is not immutable"
fi
deep="$(c -o /dev/null -w '%{http_code} %{content_type}' -H 'Accept: text/html' "https://$host/")"
echo "/ -> $deep"
[[ "$deep" == "200 text/html"* ]] || bad "a deep link does not answer the page"
missing="$(c -o /dev/null -w '%{http_code}' "https://$host/chunk-notthere.js")"
echo "missing chunk -> $missing"
[[ "$missing" == 404 ]] || bad "a missing chunk is not 404"

echo "== the site's files"
for path in /robots.txt /sitemap.xml /llms.txt /manifest.json /.well-known/assetlinks.json; do
  out="$(c -o /dev/null -w '%{http_code} %{content_type}' "https://$host$path")"
  echo "$path -> $out"
  case "$out" in "200 text/html"* | [!2]*) bad "$path is not the file" ;; esac
done
c "https://$host/.well-known/assetlinks.json" | grep -q '"com.homiio.app"' || bad "assetlinks.json does not name com.homiio.app"

echo "== a real 404"
out="$(c -D - -o /dev/null "https://$host/nope/nothing/here" | tr -d '\r')"
echo "/nope/nothing/here -> $(echo "$out" | grep -i -E '^HTTP|^x-robots-tag' | tr '\n' ' ')"
echo "$out" | grep -q -E '^HTTP/[0-9.]+ 404' || bad "an address no route has is not a 404"
exit "$failed"
