#!/usr/bin/env bash
# Publish a new Devtime version: bumps the version number everywhere, commits your changes,
# and pushes with a version tag. GitHub then builds the Mac, Linux and Windows apps (Actions tab).
#
#   bash scripts/release.sh          0.2.0 -> 0.2.1
#   bash scripts/release.sh 0.3.0    a specific version
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -t 1 ]; then G=$'\e[32;1m'; R=$'\e[31;1m'; N=$'\e[0m'; else G=''; R=''; N=''; fi
die() { printf '%sError: %s%s\n' "$R" "$*" "$N"; exit 1; }

[ -d .git ] || die "Run this inside your devtime folder (the one you cloned from GitHub)."
current="$(sed -nE 's/^ *"version": *"([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' package.json | head -1)"
[ -n "$current" ] || die "Couldn't read the current version from package.json."

if [ -n "${1:-}" ]; then
  new="${1#v}"
  [[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Version must look like 1.2.3 (you gave '$1')."
else
  IFS=. read -r major minor patch <<<"$current"
  new="$major.$minor.$((patch + 1))"
fi
tag="v$new"

git fetch --tags --quiet origin 2>/dev/null || true
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  die "Version $new was already published. Run again without a number to use the next one."
fi
branch="$(git rev-parse --abbrev-ref HEAD)"

echo "Publishing $current -> $new"
if [ "$new" != "$current" ]; then
  # perl works the same on Mac and Linux (git needs it, so it's always there). No /g = first match only.
  for f in package.json web/package.json src-tauri/tauri.conf.json; do
    [ -f "$f" ] && NEW="$new" perl -0pi -e 's/"version":\s*"[^"]+"/"version": "$ENV{NEW}"/' "$f"
  done
  for f in src-tauri/Cargo.toml server/Cargo.toml; do
    [ -f "$f" ] && NEW="$new" perl -0pi -e 's/^version = "[^"]+"/version = "$ENV{NEW}"/m' "$f"
  done
  # Cargo.lock entries for our own two packages.
  [ -f Cargo.lock ] && NEW="$new" perl -0pi -e 's/(name = "devtime(?:-server)?"\nversion = )"[^"]+"/$1"$ENV{NEW}"/g' Cargo.lock
fi

git add -A
git commit -q -m "Devtime $new" || true
git tag "$tag"
git push -q origin "$branch" || die "Couldn't push to GitHub. Check your internet connection and that you're signed in to GitHub (git push works)."
git push -q origin "$tag"

repo="$(git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')"
printf '\n%sReleased %s. GitHub is building it now (about 10-15 minutes).%s\n' "$G" "$tag" "$N"
echo "Watch it here:       https://github.com/$repo/actions"
echo "Finished apps here:  https://github.com/$repo/releases"
