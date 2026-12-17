#!/usr/bin/env bash
# The commit of each repository the Bloom app reads by path (packages/native/bloom.json: Bloom's BloomUI, oxy's OxyCore and
# OxyServices, Gemies' GemiesSDK, GoWay's GoWayMap), from the app's pins: `packages/native/pins/<Repo>.pin`, one commit each (oxy
# docs/engineering/build-and-deploy.md#the-sdk-pins). CI, the beta and the Android Kotlin check all build against these commits,
# never a branch head: another repository's change reaches the app only through a pull request that moves its pin (main's
# bloom-pin.yml, calling oxy's bloom-pin.yml and dep-pin.yml), whose checks run first.
#
#   sdk-pins.sh [<Homiio checkout>]     prints `Repo=<sha>` per line (the GITHUB_OUTPUT form); fails on a missing or malformed pin
set -euo pipefail

app="${1:-.}"
for repo in Bloom oxy Gemies GoWay; do
  file="$app/packages/native/pins/$repo.pin"
  [[ -f "$file" ]] || { echo "::error::$file is missing: the app pins every repository it reads by path" >&2; exit 1; }
  sha="$(tr -d '[:space:]' <"$file")"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::$file holds no commit (40 hex characters)" >&2; exit 1; }
  echo "$repo=$sha"
done
