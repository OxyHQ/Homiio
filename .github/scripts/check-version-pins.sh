#!/usr/bin/env bash
# Fails when a toolchain version is pinned in two places that have drifted.
#
# `packages/backend/Dockerfile` once installed bun with a bare
# `npm install -g bun`, which is not a pin at all: the image built today and the
# image built next month could resolve different bun versions from the same
# commit. The image now installs frozen from `bun.lock`, and a lockfile read by
# a bun other than the one that wrote it can abort that install.
#
# Pinning it introduces the problem the ci.yml header was avoiding: a third copy
# of a version number to keep in step. This script is the answer to that. It is
# cheap, it runs on every pull request, and it turns silent drift into a red job
# that names both files.
#
# The reference every bun pin is held to is `packageManager` in the root
# package.json: it is what scripts/check-lockfile-sync.mjs demands of the running
# bun, so it names the bun that wrote bun.lock. Every `setup-bun` step reads it
# with `bun-version-file: package.json`, so a `bun-version:` in any workflow,
# literal or expression, is a second copy and fails. Comparing copies only with
# each other once let a bump move CI and the image in step while
# `deploy-frontends.yml` kept its own literal.
#
# The Dockerfile's `ARG BUN_VERSION` is the one copy that may differ: the image
# keeps its own digest-pinned bun, because moving it is a deploy change (a new
# digest and a re-review in reviewed-images.json), not part of a pin bump
# (OxyHQ/oxy docs/engineering/standards.md, "One Bun"). It may trail
# `packageManager` by patch releases on the same major.minor line, never newer,
# so its frozen install still reads a lockfile its own bun line wrote; a
# trailing image is a warning that names it.
#
# Node is checked the same way against `engines.node`, which is what everything
# else in the repository reads to decide which runtime it is targeting.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DOCKERFILE="$ROOT/packages/backend/Dockerfile"
PKG="$ROOT/package.json"
FAILURES=0

fail() {
  printf '::error::%s\n' "$1"
  FAILURES=$((FAILURES + 1))
}

# --- bun --------------------------------------------------------------------
pinned_bun="$(sed -nE 's/^[[:space:]]*"packageManager":[[:space:]]*"bun@([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' "$PKG" | head -1)"
docker_bun="$(sed -nE 's/^ARG BUN_VERSION=(.+)$/\1/p' "$DOCKERFILE" | head -1)"

if [[ -z "$pinned_bun" ]]; then
  fail "could not read packageManager as bun@<x.y.z> from $PKG — the check cannot pass vacuously"
elif [[ -z "$docker_bun" ]]; then
  fail "could not read 'ARG BUN_VERSION=' from $DOCKERFILE — the check cannot pass vacuously"
else
  bun_drift=0
  IFS=. read -r pin_major pin_minor pin_patch <<< "$pinned_bun"
  if [[ ! "$docker_bun" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
    fail "bun pin drift: packages/backend/Dockerfile says '$docker_bun', not an exact bun version"
    bun_drift=1
  elif [[ "${BASH_REMATCH[1]}" != "$pin_major" || "${BASH_REMATCH[2]}" != "$pin_minor" || "${BASH_REMATCH[3]}" -gt "$pin_patch" ]]; then
    fail "bun pin drift: package.json pins bun@$pinned_bun, packages/backend/Dockerfile says '$docker_bun' (it may only trail on the $pin_major.$pin_minor line)"
    bun_drift=1
  elif [[ "$docker_bun" != "$pinned_bun" ]]; then
    printf '::warning::packages/backend/Dockerfile runs bun %s while package.json pins bun@%s: the image keeps its own digest-pinned bun until a deploy change moves it\n' "$docker_bun" "$pinned_bun"
  fi
  # A `bun-version:` in any workflow is a second copy of the pin, whether a
  # literal or an expression; `bun-version-file: package.json` reads the pin
  # itself.
  while IFS= read -r hit; do
    fail "bun pin drift: ${hit%%:*} sets '$(printf '%s' "${hit#*:*:}" | sed -E 's/^[[:space:]]+//')'; use bun-version-file: package.json"
    bun_drift=1
  done < <(cd "$ROOT" && grep -nE '^[[:space:]]*bun-version:' .github/workflows/*.yml .github/workflows/*.yaml 2>/dev/null || true)
  if [[ "$bun_drift" -eq 0 ]]; then
    printf 'bun pinned to %s in package.json and read from it by every workflow; packages/backend/Dockerfile runs %s\n' "$pinned_bun" "$docker_bun"
  fi
fi

# Bun enters the image only as the `oven/bun:${BUN_VERSION}` stage. Any other
# oven/bun reference, or bun installed through npm, is unpinned however
# carefully the ARG above is maintained.
#
# Matched on FROM/COPY/RUN lines only. Matching the bare phrase anywhere in the
# file reported the Dockerfile's own comments — a check that fires on prose
# about itself is the kind that gets deleted rather than fixed.
pinned_stages=0
while IFS= read -r line; do
  if [[ "$line" == *'oven/bun:${BUN_VERSION}'* ]]; then
    pinned_stages=$((pinned_stages + 1))
  else
    fail "unpinned bun image in $DOCKERFILE: $line"
  fi
done < <(grep -nE '^[[:space:]]*(FROM|COPY)[^#]*oven/bun' "$DOCKERFILE" || true)

while IFS= read -r line; do
  fail "unpinned bun install through npm in $DOCKERFILE: $line"
done < <(grep -nE '^[[:space:]]*RUN .*npm (install|i) (-g|--global) bun' "$DOCKERFILE" || true)

if [[ "$pinned_stages" -eq 0 ]]; then
  fail "no 'FROM oven/bun:\${BUN_VERSION}' stage found in $DOCKERFILE — the check cannot pass vacuously"
fi

# --- playwright ---------------------------------------------------------------
# The worker installs the `playwright` npm package from
# packages/backend/worker-runtime and copies its browsers from Microsoft's
# Playwright image, `mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-...`.
# Playwright refuses to launch a browser revision built for another release,
# so the package and the image must be the same version; a drift fails the
# worker's launch, not its build.
WORKER_RUNTIME="$ROOT/packages/backend/worker-runtime/package.json"
runtime_playwright="$(sed -nE 's/^[[:space:]]*"playwright":[[:space:]]*"([^"]+)".*/\1/p' "$WORKER_RUNTIME" 2>/dev/null | head -1)"
docker_playwright="$(sed -nE 's/^ARG PLAYWRIGHT_VERSION=(.+)$/\1/p' "$DOCKERFILE" | head -1)"
if [[ -z "$runtime_playwright" ]]; then
  fail "could not read the playwright dependency from $WORKER_RUNTIME — the check cannot pass vacuously"
elif [[ -z "$docker_playwright" ]]; then
  fail "could not read 'ARG PLAYWRIGHT_VERSION=' from $DOCKERFILE — the check cannot pass vacuously"
elif [[ "$runtime_playwright" != "$docker_playwright" ]]; then
  fail "playwright pin drift: worker-runtime/package.json installs playwright '$runtime_playwright', packages/backend/Dockerfile copies browsers for '$docker_playwright'"
else
  playwright_stages=0
  while IFS= read -r line; do
    if [[ "$line" == *'mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-'* ]]; then
      playwright_stages=$((playwright_stages + 1))
    else
      fail "playwright image not pinned to PLAYWRIGHT_VERSION in $DOCKERFILE: $line"
    fi
  done < <(grep -nE '^[[:space:]]*(FROM|COPY)[^#]*mcr\.microsoft\.com/playwright' "$DOCKERFILE" || true)
  if [[ "$playwright_stages" -eq 0 ]]; then
    fail "no 'FROM mcr.microsoft.com/playwright:v\${PLAYWRIGHT_VERSION}-' stage found in $DOCKERFILE — the check cannot pass vacuously"
  else
    printf 'playwright pinned to %s in worker-runtime/package.json and the browser image\n' "$runtime_playwright"
  fi
fi

# --- node -------------------------------------------------------------------
engines_major="$(sed -nE 's/.*"node":[[:space:]]*"([0-9]+)\..*/\1/p' "$PKG" | head -1)"
if [[ -z "$engines_major" ]]; then
  fail "could not read engines.node from $PKG — the check cannot pass vacuously"
fi

from_lines="$(grep -c '^FROM node:' "$DOCKERFILE" || true)"
if [[ "$from_lines" -eq 0 ]]; then
  fail "no 'FROM node:' stages found in $DOCKERFILE — the check cannot pass vacuously"
fi

while IFS= read -r line; do
  stage_major="$(printf '%s' "$line" | sed -nE 's/^FROM node:([0-9]+).*/\1/p')"
  if [[ -z "$stage_major" ]]; then
    fail "could not read a node major from: $line"
  elif [[ -n "$engines_major" && "$stage_major" != "$engines_major" ]]; then
    fail "node pin drift: package.json engines.node is ${engines_major}.x, Dockerfile has '$line'"
  fi
done < <(grep '^FROM node:' "$DOCKERFILE")

if [[ "$FAILURES" -eq 0 ]]; then
  printf 'node pinned to %s across %s stage(s), matching engines.node\n' "$engines_major" "$from_lines"
  exit 0
fi
exit 1
