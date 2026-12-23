#!/usr/bin/env bash
# Keeps the one "Installers" comment on a PR up to date. Used by
# workflows/pr-build.yml (offers and starts builds) and
# workflows/build-pr.yml (their progress and downloads).
#
#   pr-build-comment.sh offer <pr>      add the comment if the PR has none
#   pr-build-comment.sh start <pr>      build the ticked platforms, if any
#   pr-build-comment.sh building        for this run's branch, if it has a PR
#   pr-build-comment.sh finished <failure|cancelled|success>
#
# The comment itself holds what's ticked: every write keeps its boxes as they
# are, since they may have changed while a build ran.
#
# Needs GH_TOKEN, GH_REPO and RUN_ID; the last two commands also BRANCH, SHA,
# and ANDROID, LINUX, MACOS and WINDOWS ("true" for the platforms being built).
set -euo pipefail

MARKER='<!-- ai-leash-pr-build'
RUNS="${GITHUB_SERVER_URL:-https://github.com}/$GH_REPO/actions/runs"

# Sets `id`, `shown` (the run it shows, 0 if none) and `body` from the PR's
# comment; `id` is empty if there is none.
load_comment() {
  local json
  json=$(gh api --paginate "repos/$GH_REPO/issues/$1/comments?per_page=100" --jq '
    .[] | select(.user.login == "github-actions[bot]" and (.body | startswith("'"$MARKER"'")))
    | {id, body} | tojson' | sed -n 1p)
  id='' shown=0 body=''
  [ -n "$json" ] || return 0
  id=$(jq -r .id <<< "$json")
  body=$(jq -r .body <<< "$json" | tr -d '\r')
  shown=$(sed -n '1s/.*run=\([0-9]*\).*/\1/p' <<< "$body")
  shown=${shown:-0}
}

ticked() { grep -q "^- \[[xX]\] $1" <<< "$body"; }

# pr-build.yml looks for these lines too.
box() {
  local mark=' '
  ! ticked "$1" || mark=x
  echo "- [$mark] $1${2:-}"
}

# write <pr> <run id> <status> [downloads]: update the comment, or add it.
# Without new downloads the last ones stay.
write() {
  local downloads text
  load_comment "$1"
  downloads=${4:-$(grep -E '^(Downloads from |- \*\*)' <<< "$body" || true)}
  text=$(
    printf '%s run=%s -->\n### Installers\n\n' "$MARKER" "$2"
    [ -z "$3" ] || printf '%s\n\n' "$3"
    [ -z "$downloads" ] || printf '%s\n\n' "$downloads"
    echo "Tick a platform to build it now and again on every push. Untick it to stop."
    echo
    box macOS
    box Windows
    box Linux ' (deb and Arch)'
    box Android
  )
  if [ -n "$id" ]; then
    gh api -X PATCH "repos/$GH_REPO/issues/comments/$id" -f body="$text" --silent
  else
    gh api "repos/$GH_REPO/issues/$1/comments" -f body="$text" --silent
  fi
}

# The platforms being built, e.g. "macOS, Linux".
platforms() {
  local list=''
  [ "${MACOS:-}" != true ] || list+=', macOS'
  [ "${WINDOWS:-}" != true ] || list+=', Windows'
  [ "${LINUX:-}" != true ] || list+=', Linux'
  [ "${ANDROID:-}" != true ] || list+=', Android'
  echo "${list#, }"
}

# Sets `pr` to the open PR for this run's branch, or to nothing. Also nothing
# if the comment shows a newer build: starting one cancels the last, which
# still reports that it finished.
find_pr() {
  pr=$(gh pr list --head "$BRANCH" --state open --json number,isCrossRepository \
    --jq '[.[] | select(.isCrossRepository | not)][0].number // empty')
  if [ -z "$pr" ]; then
    echo "No open PR for $BRANCH"
    return
  fi
  load_comment "$pr"
  if [ "$shown" -gt "$RUN_ID" ]; then
    echo "The comment shows a newer build"
    pr=''
  fi
}

# One link per installer, from "<id> <file name>" lines.
links() {
  local artifact name label
  while read -r artifact name; do
    case $name in
      *.dmg) label='macOS (Apple silicon)' ;;
      *-setup.exe) label='Windows' ;;
      *.deb) label='Debian/Ubuntu' ;;
      *.tar.gz) label='Arch' ;;
      *.apk) label='Android' ;;
      *) continue ;;
    esac
    echo "- **$label:** [$name]($RUNS/$RUN_ID/artifacts/$artifact)"
  done
}

case $1 in
  offer)
    load_comment "$2"
    if [ -n "$id" ]; then
      echo "The PR already has the comment"
    else
      write "$2" 0 ""
    fi
    ;;
  start)
    load_comment "$2"
    MACOS=false WINDOWS=false LINUX=false ANDROID=false
    ! ticked macOS || MACOS=true
    ! ticked Windows || WINDOWS=true
    ! ticked Linux || LINUX=true
    ! ticked Android || ANDROID=true
    if [ -z "$(platforms)" ]; then
      echo "No platform is ticked"
      exit 0
    fi
    # Before starting it, so this can't overwrite what the build writes.
    write "$2" "$shown" "Starting a build for $(platforms)…"
    branch=$(gh pr view "$2" --json headRefName --jq .headRefName)
    if ! gh workflow run build-pr.yml --ref "$branch" \
      -f macos="$MACOS" -f windows="$WINDOWS" -f linux="$LINUX" -f android="$ANDROID"; then
      write "$2" "$shown" "The build couldn't be started, see the [workflow run]($RUNS/$RUN_ID)."
      exit 1
    fi
    ;;
  building)
    find_pr
    [ -n "$pr" ] || exit 0
    write "$pr" "$RUN_ID" "Building ${SHA:0:7} for $(platforms): [follow the build]($RUNS/$RUN_ID)."
    ;;
  finished)
    find_pr
    [ -n "$pr" ] || exit 0
    run="[build]($RUNS/$RUN_ID)"
    list=$(gh api "repos/$GH_REPO/actions/runs/$RUN_ID/artifacts?per_page=100" \
      --jq '.artifacts | sort_by(.id) | group_by(.name)[] | last | "\(.id) \(.name)"' | links)
    downloads=''
    [ -z "$list" ] || downloads="Downloads from ${SHA:0:7} ($run, needs a GitHub sign-in):
$list"
    case $2 in
      success) status='' ;;
      cancelled) status="The $run of ${SHA:0:7} was cancelled." ;;
      *) status="The $run of ${SHA:0:7} failed on at least one platform. If GitHub had no runner for it, it's retried automatically." ;;
    esac
    write "$pr" "$RUN_ID" "$status" "$downloads"
    ;;
  *)
    echo "Unknown command: $1" >&2
    exit 2
    ;;
esac
