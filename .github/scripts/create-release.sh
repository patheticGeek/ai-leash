#!/usr/bin/env bash
# Publishes one app's release from the files its build made. Used by the
# `release` jobs in workflows/build-desktop.yml and workflows/build-android.yml.
#
#   create-release.sh <desktop|android> <folder with the files> < notes
#
# The tag and the title are `<app>-v<version>`, the version being the one in
# the files' names (`ai-leash_v<version>_<sha>_...`).
#
# Needs GH_TOKEN, GH_REPO and SHA (the commit that was built).
set -euo pipefail

app=$1
folder=$2
case $app in
  desktop) kinds=(-name '*.deb' -o -name '*.tar.gz' -o -name '*.dmg' -o -name '*.exe') ;;
  android) kinds=(-name '*.apk') ;;
  *)
    echo "Unknown app: $app" >&2
    exit 2
    ;;
esac

mapfile -t files < <(find "$folder" -type f \( "${kinds[@]}" \) | sort)
if [ "${#files[@]}" -eq 0 ]; then
  echo "No $app release files under $folder" >&2
  find "$folder" -type f >&2
  exit 1
fi

versions=$(for f in "${files[@]}"; do
  basename "$f" | sed -n 's/^ai-leash_v\([^_]*\)_.*/\1/p'
done | sort -u)
if [ "$(grep -c . <<< "$versions")" -ne 1 ]; then
  echo "Expected one version across the release files, got: $versions" >&2
  exit 1
fi
tag="$app-v$versions"

# Tag the commit that was built: by default the release tags whatever is
# newest on master by now.
gh api "repos/$GH_REPO/git/refs" -f ref="refs/tags/$tag" -f sha="$SHA" --silent ||
  echo "::warning::Couldn't tag $SHA as $tag; unless the tag exists, the release tags master's newest commit"
gh release create "$tag" --latest=false --title "$tag" --notes-file - "${files[@]}"

# The repo has one "Latest" release, and it's the desktop app's: the highest
# version, not the one published last, since builds can finish out of order.
# Looks again after setting it, in case another build published a newer one
# meanwhile. The app's own update check doesn't use it (updates.rs).
[ "$app" = desktop ] || exit 0
marked=''
while :; do
  newest=$(gh release list --limit 100 --exclude-drafts --exclude-pre-releases \
    --json tagName --jq '.[].tagName | select(test("^desktop-v[0-9]+[.][0-9]+[.][0-9]+$"))' |
    sort -V | tail -n 1)
  if [ -z "$newest" ]; then
    echo "No desktop-v<version> release found" >&2
    exit 1
  fi
  [ "$newest" != "$marked" ] || break
  gh release edit "$newest" --latest
  marked=$newest
done
echo "Latest is $marked"
