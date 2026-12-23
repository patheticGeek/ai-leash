#!/usr/bin/env bash
# Keeps the one "Installers" comment on a PR up to date. Used by
# workflows/pr-build.yml (offers the build, starts it) and workflows/build.yml
# (its progress and downloads).
#
#   pr-build-comment.sh offer <pr>      add the comment if the PR has none
#   pr-build-comment.sh starting <pr>   "Start the build" was ticked
#   pr-build-comment.sh not-started <pr> <why>
#   pr-build-comment.sh building        for this run's branch, if it has a PR
#   pr-build-comment.sh finished <result of the build job>
#
# Needs GH_TOKEN and GH_REPO; the last two also RUN_ID, BRANCH and SHA. LINUX,
# MACOS and WINDOWS are "true" for the platforms picked.
set -euo pipefail

MARKER='<!-- ai-leash-pr-build'
SERVER=${GITHUB_SERVER_URL:-https://github.com}

# The boxes, with the picked platforms ticked so building again is one click.
# pr-build.yml looks for these exact lines.
boxes() {
  local mac=' ' win=' ' lin=' '
  [ "${MACOS:-}" != true ] || mac=x
  [ "${WINDOWS:-}" != true ] || win=x
  [ "${LINUX:-}" != true ] || lin=x
  printf '%s\n' \
    "Pick the platforms, then start:" "" \
    "- [$mac] macOS" "- [$win] Windows" "- [$lin] Linux (deb and Arch)" \
    "- [ ] **Start the build** (of the latest commit)"
}

# The picked platforms, e.g. "macOS, Linux".
picked() {
  local names=()
  [ "${MACOS:-}" != true ] || names+=(macOS)
  [ "${WINDOWS:-}" != true ] || names+=(Windows)
  [ "${LINUX:-}" != true ] || names+=(Linux)
  local IFS=,
  local list="${names[*]}"
  echo "${list//,/, }"
}

# "<comment id> <run id it shows, 0 if none>", or nothing.
find_comment() {
  gh api --paginate "repos/$GH_REPO/issues/$1/comments?per_page=100" --jq '
    .[] | select(.user.login == "github-actions[bot]" and (.body | startswith("'"$MARKER"'")))
    | "\(.id) \(.body | capture("run=(?<run>[0-9]+)").run)"' | sed -n 1p
}

# write <pr> <run id> <text>: update the comment, or add it.
write() {
  local body id
  body=$(printf '%s run=%s -->\n### Installers\n\n%s\n' "$MARKER" "$2" "$3")
  read -r id _ <<< "$(find_comment "$1")" || true
  if [ -n "$id" ]; then
    gh api -X PATCH "repos/$GH_REPO/issues/comments/$id" -f body="$body" --silent
  else
    gh api "repos/$GH_REPO/issues/$1/comments" -f body="$body" --silent
  fi
}

# The open PR for this run's branch. A newer build's comment is left alone:
# starting one cancels the last, which still reports that it finished.
target_pr() {
  local pr shown
  pr=$(gh pr list --head "$BRANCH" --state open --json number,isCrossRepository \
    --jq '[.[] | select(.isCrossRepository | not)][0].number // empty')
  if [ -z "$pr" ]; then
    echo "No open PR for $BRANCH" >&2
    return
  fi
  read -r _ shown <<< "$(find_comment "$pr")" || true
  if [ "${shown:-0}" -gt "$RUN_ID" ]; then
    echo "The comment shows a newer build" >&2
    return
  fi
  echo "$pr"
}

# One link per installer, from "<id> <file name>" lines.
downloads() {
  local id name label
  while read -r id name; do
    case $name in
      *.dmg) label='macOS (Apple silicon)' ;;
      *-setup.exe) label='Windows' ;;
      *.deb) label='Debian/Ubuntu' ;;
      *.tar.gz) label='Arch' ;;
      *) continue ;;
    esac
    printf -- '- **%s:** [%s](%s/%s/actions/runs/%s/artifacts/%s)\n' \
      "$label" "$name" "$SERVER" "$GH_REPO" "$RUN_ID" "$id"
  done
}

case $1 in
  offer)
    if [ -n "$(find_comment "$2")" ]; then
      echo "The PR already has the comment"
    else
      write "$2" 0 "$(boxes)"
    fi
    ;;
  starting)
    write "$2" 0 "Starting a build for $(picked)…"
    ;;
  not-started)
    write "$2" 0 "$3

$(boxes)"
    ;;
  building)
    pr=$(target_pr)
    [ -n "$pr" ] || exit 0
    write "$pr" "$RUN_ID" "Building ${SHA:0:7} for $(picked): [follow the build]($SERVER/$GH_REPO/actions/runs/$RUN_ID). The downloads will appear here."
    ;;
  finished)
    pr=$(target_pr)
    [ -n "$pr" ] || exit 0
    run="[build]($SERVER/$GH_REPO/actions/runs/$RUN_ID)"
    links=$(gh api "repos/$GH_REPO/actions/runs/$RUN_ID/artifacts?per_page=100" \
      --jq '.artifacts | sort_by(.id) | group_by(.name)[] | last | "\(.id) \(.name)"' | downloads)
    case $2 in
      success) text="Built from ${SHA:0:7} ($run). You need to be signed in to GitHub to download." ;;
      cancelled) text="The $run of ${SHA:0:7} was cancelled." ;;
      *) text="The $run of ${SHA:0:7} failed on at least one platform. If GitHub had no runner for it, it's retried automatically." ;;
    esac
    write "$pr" "$RUN_ID" "$text

${links:+$links

}$(boxes)"
    ;;
  *)
    echo "Unknown command: $1" >&2
    exit 2
    ;;
esac
