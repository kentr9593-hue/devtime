#!/usr/bin/env bash
# Tests scripts/install.sh on Linux in a throwaway HOME, with a fake release on disk.
# pacman/sudo/pkill and friends are stand-ins, so nothing on this computer is installed or closed.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
FAILED=0
check() { if eval "$2" >/dev/null 2>&1; then echo "ok   $1"; else echo "FAIL $1"; FAILED=1; fi; }

mkdir -p "$T/stubs" "$T/tmp"
for c in sudo pacman pkill dpkg rpm apt-get dnf update-desktop-database hyprctl; do printf '#!/bin/sh\nexit 0\n' >"$T/stubs/$c"; done
# If the installer ever falls back to building from source, stop right there (no downloads, no compiling).
for c in git cargo rustup rustc node npm npx; do printf '#!/bin/sh\necho "test: source build reached" >&2\nexit 1\n' >"$T/stubs/$c"; done
chmod +x "$T/stubs/"*

# release <dir> <name>: a fake release whose app prints its arguments.
release() {
  mkdir -p "$1/pack/$2"
  printf '#!/bin/sh\necho "app $*"\n' >"$1/pack/$2/$2"
  chmod +x "$1/pack/$2/$2"
  echo png >"$1/pack/$2/$2.png"
  echo 9.9.9 >"$1/pack/$2/VERSION"
  tar -C "$1/pack" -czf "$1/$2-linux-x86_64.tar.gz" "$2"
  (cd "$1" && sha256sum "$2-linux-x86_64.tar.gz" >SHA256SUMS.txt)
}
# A computer with Devtime 0.2.9 installed.
old_home() {
  mkdir -p "$1/.local/bin" "$1/.local/share/applications" "$1/.local/share/icons/hicolor/128x128/apps" "$1/.local/share/dev.robertkent.devtime"
  printf '#!/bin/sh\necho old\n' >"$1/.local/bin/devtime"; chmod +x "$1/.local/bin/devtime"
  printf '#!/bin/sh\necho old-update\n' >"$1/.local/bin/devtime-update"; chmod +x "$1/.local/bin/devtime-update"
  echo '[Desktop Entry]' >"$1/.local/share/applications/devtime.desktop"
  echo png >"$1/.local/share/icons/hicolor/128x128/apps/devtime.png"
  echo data >"$1/.local/share/dev.robertkent.devtime/devtime.db"
}
install_into() { # <home> <release dir>
  env -i HOME="$1" PATH="$T/stubs:/usr/bin:/bin" TMPDIR="$T/tmp" DEVTIME_DOWNLOAD_BASE="file://$2" timeout 20 bash "$ROOT/scripts/install.sh" >"$1.log" 2>&1
}

echo "installer_migrates_devtime_home"
release "$T/new" logbook
old_home "$T/h1"
install_into "$T/h1" "$T/new"
check "installer succeeds" "[ $? = 0 ]"
B="$T/h1/.local/bin"
check "logbook is installed" "[ -x $B/logbook ] && [ ! -L $B/logbook ]"
check "devtime is a link to it" "[ \$(readlink $B/devtime) = logbook ]"
check "old binds still work" "[ \"\$($B/devtime --toggle)\" = 'app --toggle' ]"
check "logbook-update exists" "[ -x $B/logbook-update ]"
check "devtime-update links to it" "[ \$(readlink $B/devtime-update) = logbook-update ]"
check "updater looks at the new repo first" "grep -m1 -o 'kentr9593-hue/[a-z]*' $B/logbook-update | head -1 | grep -q logbook"
check "launcher entry is Logbook" "grep -q '^Name=Logbook$' $T/h1/.local/share/applications/logbook.desktop"
check "old launcher entry and icon are gone" "[ ! -e $T/h1/.local/share/applications/devtime.desktop ] && [ ! -e $T/h1/.local/share/icons/hicolor/128x128/apps/devtime.png ]"
check "data is untouched" "[ \$(cat $T/h1/.local/share/dev.robertkent.devtime/devtime.db) = data ]"
[ "$FAILED" = 0 ] || sed 's/^/     | /' "$T/h1.log" | tail -15

echo "installer_still_installs_the_current_devtime_release"
release "$T/oldrel" devtime
old_home "$T/h2"
install_into "$T/h2" "$T/oldrel"
check "installer succeeds" "[ $? = 0 ]"
check "devtime is the real app, not a link" "[ ! -L $T/h2/.local/bin/devtime ] && [ \"\$($T/h2/.local/bin/devtime x)\" = 'app x' ]"
check "no half-renamed install" "[ ! -e $T/h2/.local/bin/logbook ]"

exit $FAILED
