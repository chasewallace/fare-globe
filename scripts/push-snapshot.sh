#!/usr/bin/env bash
# Commit tonight's copy of the given paths on top of the newest main and push, retrying if main moves.
#
#   bash scripts/push-snapshot.sh "commit message" data/antipode.sqlite [public/api ...]
#
# The nightly checks main out at the start and can run for up to 45 minutes; a plain push is rejected if
# anything merged meanwhile, and the SQLite (fares and today's call ledger) would then be lost with the
# runner. Each try fetches main, resets to it, puts tonight's copy of the paths back and commits only
# those, so nothing else on main is touched or reverted. The bot owns these paths: tonight's copy wins.
set -euo pipefail
msg="$1"; shift
[ "$#" -gt 0 ] || { echo "push-snapshot: no paths given" >&2; exit 2; }

git config user.name "antipode-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

keep="$(mktemp -d)"
for p in "$@"; do
  if [ -e "$p" ]; then mkdir -p "$keep/$(dirname "$p")"; cp -a "$p" "$keep/$p"; fi
done

for try in 1 2 3 4 5; do
  git fetch -q --depth=1 origin main
  git reset -q --hard FETCH_HEAD
  for p in "$@"; do
    rm -rf "$p"
    if [ -e "$keep/$p" ]; then mkdir -p "$(dirname "$p")"; cp -a "$keep/$p" "$p"; fi
  done
  git add -A -- "$@"
  if git diff --cached --quiet; then
    echo "push-snapshot: unchanged on main, nothing to commit."
    exit 0
  fi
  git commit -q -m "$msg"
  if git push -q origin HEAD:main; then
    echo "push-snapshot: pushed $(git rev-parse --short HEAD) (try $try): $*"
    exit 0
  fi
  echo "push-snapshot: push rejected (main moved?), retrying" >&2
  sleep $((try * 5))
done
echo "push-snapshot: gave up after 5 tries" >&2
exit 1
