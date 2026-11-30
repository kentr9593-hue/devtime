#!/usr/bin/env bash
# Logbook (formerly Devtime) installer and updater for macOS + Linux.
# Windows uses Logbook-setup.exe from the Releases page.
#
# First install:   curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh | bash
# Update later:    logbook-update
# Build yourself:  logbook-update --source     (builds the code in ~/devtime, e.g. to test your own changes)
#
# By default it downloads the finished app that GitHub built for the newest release (a few seconds).
# If there's no download for this computer, it installs what's missing (system packages, Rust,
# Node.js), gets the code with git and builds it. Your tracked time is stored elsewhere and is never touched.

# The GitHub repo is being renamed from devtime to logbook, so the new name is tried first.
GH=https://github.com/kentr9593-hue
RAW=https://raw.githubusercontent.com/kentr9593-hue
REPO="${DEVTIME_REPO:-}"
DIR="${DEVTIME_DIR:-$HOME/devtime}"
BIN="$HOME/.local/bin"
# Where releases are downloaded from; the first that has a download for this computer is used.
if [ -n "${DEVTIME_DOWNLOAD_BASE:-}" ]; then
  DOWNLOAD_BASES=("$DEVTIME_DOWNLOAD_BASE")
else
  DOWNLOAD_BASES=("$GH/logbook/releases/latest/download" "$GH/devtime/releases/latest/download")
fi
DOWNLOADS="${DOWNLOAD_BASES[0]}"
# The names to install as. A release from before the rename is installed exactly as before.
NAME=logbook
APP=Logbook

# Run from a temporary copy, so `git pull` can safely replace this file while it runs.
if [ -z "${DEVTIME_INSTALLER_COPY:-}" ] && [ -f "${BASH_SOURCE[0]:-}" ]; then
  tmp="$(mktemp "${TMPDIR:-/tmp}/devtime-install.XXXXXX")"
  cp "${BASH_SOURCE[0]}" "$tmp"
  DEVTIME_INSTALLER_COPY=1 exec bash "$tmp" "$@"
fi

set -euo pipefail

OS="$(uname -s)"
ARCH="$(uname -m)"
if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B=''; G=''; Y=''; R=''; N=''; fi
say() { printf '\n%s==> %s%s\n' "$G$B" "$*" "$N"; }
warn() { printf '%sNote: %s%s\n' "$Y" "$*" "$N"; }
DIED=0
die() {
  DIED=1
  printf '\n%sError: %s%s\n' "$R$B" "$*" "$N"
  printf 'Copy everything in this window and send it to Bob (or paste it to Claude).\n'
  exit 1
}
on_exit() {
  local rc=$?
  if [ "$rc" -ne 0 ] && [ "$DIED" = 0 ]; then
    printf '\n%sError: the step above failed.%s\n' "$R$B" "$N"
    printf 'Copy everything in this window and send it to Bob (or paste it to Claude).\n'
  fi
}
trap on_exit EXIT
have() { command -v "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------- system packages
linux_deps() {
  local id="" like=""
  if [ -r /etc/os-release ]; then
    id="$(. /etc/os-release && echo "${ID:-}")"
    like="$(. /etc/os-release && echo "${ID_LIKE:-}")"
  fi
  local x11=0
  [ -z "${WAYLAND_DISPLAY:-}" ] && [ -n "${DISPLAY:-}" ] && x11=1

  case " $id $like " in
    *" arch "*)
      local pkgs=(git base-devel curl wget file openssl webkit2gtk-4.1 libappindicator-gtk3 librsvg xdotool)
      [ "$x11" = 1 ] && pkgs+=(xprintidle)
      local missing
      missing="$(pacman -T "${pkgs[@]}" 2>/dev/null || true)"
      if [ -n "$missing" ]; then
        say "Installing system packages (asks for your password): $(echo $missing)"
        # shellcheck disable=SC2086
        sudo pacman -S --needed --noconfirm $missing </dev/null
      fi
      ;;
    *" debian "* | *" ubuntu "*)
      local pkgs=(git build-essential curl wget file libssl-dev libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev xdotool xprintidle)
      local missing=() p
      for p in "${pkgs[@]}"; do dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p"); done
      if [ "${#missing[@]}" -gt 0 ]; then
        say "Installing system packages (asks for your password): ${missing[*]}"
        sudo apt-get update </dev/null
        sudo apt-get install -y "${missing[@]}" </dev/null
      fi
      ;;
    *" fedora "* | *" rhel "*)
      local pkgs=(git gcc gcc-c++ make curl wget file openssl-devel webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel xdotool)
      local missing=() p
      for p in "${pkgs[@]}"; do rpm -q "$p" >/dev/null 2>&1 || missing+=("$p"); done
      if [ "${#missing[@]}" -gt 0 ]; then
        say "Installing system packages (asks for your password): ${missing[*]}"
        sudo dnf install -y "${missing[@]}" </dev/null
      fi
      ;;
    *)
      warn "I don't know this Linux ($id). Make sure these are installed: git, a C compiler, webkit2gtk-4.1, libappindicator-gtk3, librsvg, openssl, xdotool."
      ;;
  esac
}

# Libraries the finished (downloaded) app needs. Much smaller than the build packages.
# sudo, except when started by Logbook's Update button: there's no terminal to type a password
# into, so skip it (the libraries are normally there already from the first install).
as_root() {
  if [ -n "${DEVTIME_FROM_APP:-}" ] && ! sudo -n true 2>/dev/null; then
    warn "Skipped installing system packages (needs your password). If Logbook doesn't open, run logbook-update in a terminal."
    return 0
  fi
  sudo "$@"
}

linux_runtime_deps() {
  local id="" like=""
  if [ -r /etc/os-release ]; then
    id="$(. /etc/os-release && echo "${ID:-}")"
    like="$(. /etc/os-release && echo "${ID_LIKE:-}")"
  fi
  local x11=0
  [ -z "${WAYLAND_DISPLAY:-}" ] && [ -n "${DISPLAY:-}" ] && x11=1

  case " $id $like " in
    *" arch "*)
      local pkgs=(webkit2gtk-4.1 libappindicator-gtk3 librsvg xdotool)
      [ "$x11" = 1 ] && pkgs+=(xprintidle)
      local missing
      missing="$(pacman -T "${pkgs[@]}" 2>/dev/null || true)"
      if [ -n "$missing" ]; then
        say "Installing libraries Logbook uses (asks for your password): $(echo $missing)"
        # shellcheck disable=SC2086
        as_root pacman -S --needed --noconfirm $missing </dev/null
      fi
      ;;
    *" debian "* | *" ubuntu "*)
      local pkgs=(libwebkit2gtk-4.1-0 libayatana-appindicator3-1 librsvg2-common libxdo3 xdotool xprintidle)
      local missing=() p
      for p in "${pkgs[@]}"; do dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p"); done
      if [ "${#missing[@]}" -gt 0 ]; then
        say "Installing libraries Logbook uses (asks for your password): ${missing[*]}"
        as_root apt-get update </dev/null && as_root apt-get install -y "${missing[@]}" </dev/null
      fi
      ;;
    *" fedora "* | *" rhel "*)
      local pkgs=(webkit2gtk4.1 libappindicator-gtk3 librsvg2 libxdo xdotool)
      local missing=() p
      for p in "${pkgs[@]}"; do rpm -q "$p" >/dev/null 2>&1 || missing+=("$p"); done
      if [ "${#missing[@]}" -gt 0 ]; then
        say "Installing libraries Logbook uses (asks for your password): ${missing[*]}"
        as_root dnf install -y "${missing[@]}" </dev/null
      fi
      ;;
    *)
      warn "I don't know this Linux ($id). Make sure these are installed: webkit2gtk-4.1, libappindicator-gtk3, librsvg, xdotool."
      ;;
  esac
}

mac_deps() {
  if ! xcode-select -p >/dev/null 2>&1; then
    say "Installing Apple's developer tools"
    xcode-select --install >/dev/null 2>&1 || true
    die "A window should have popped up. Click Install, wait for it to finish, then run this same command again."
  fi
}

# ---------------------------------------------------------------- Rust + Node
load_tools() {
  # shellcheck disable=SC1091
  [ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [ -s "$NVM_DIR/nvm.sh" ]; then
    set +eu
    # shellcheck disable=SC1091
    . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
    set -eu
  fi
}

install_rust() {
  if ! have cargo; then
    say "Installing Rust"
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o /tmp/rustup-init.sh && sh /tmp/rustup-init.sh -y --profile minimal </dev/null
    load_tools
  fi
  local minor
  minor="$(rustc --version | sed -E 's/^rustc 1\.([0-9]+).*/\1/')"
  if [ "${minor:-0}" -lt 85 ]; then
    if have rustup; then
      say "Updating Rust (it's older than Logbook needs)"
      rustup update stable </dev/null
    else
      die "Your Rust ($(rustc --version)) is too old. Update it (Arch: sudo pacman -Syu rust) and run this again."
    fi
  fi
}

install_node() {
  local major=0
  have node && major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "$major" -lt 20 ]; then
    say "Installing Node.js"
    if [ ! -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
      curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh -o /tmp/nvm-install.sh && mkdir -p "$NVM_DIR" && bash /tmp/nvm-install.sh </dev/null
    fi
    load_tools
    set +eu
    nvm install --lts </dev/null
    set -eu
  fi
  have npm || die "Node.js didn't install correctly. Close this window, open a new Terminal, and run the command again."
}

# ---------------------------------------------------------------- code
get_code() {
  if [ -d "$DIR/.git" ]; then
    say "Downloading the newest version"
    git -C "$DIR" pull --rebase --autostash --quiet || die "Couldn't update the code in $DIR. If you edited files there, your changes may conflict with the update."
  else
    if [ -e "$DIR" ]; then
      local old
      old="$DIR-old-$(date +%Y%m%d-%H%M%S)"
      warn "Moving the old copy (not from git) to $old. Your tracked time is stored elsewhere and is safe."
      mv "$DIR" "$old"
    fi
    say "Downloading Logbook"
    if [ -n "$REPO" ]; then
      git clone --quiet "$REPO" "$DIR"
    else
      git clone --quiet "$GH/logbook.git" "$DIR" 2>/dev/null || git clone --quiet "$GH/devtime.git" "$DIR"
    fi
  fi
}

# ---------------------------------------------------------------- build + install
add_to_path() {
  case ":$PATH:" in *":$BIN:"*) return ;; esac
  local line="export PATH=\"\$HOME/.local/bin:\$PATH\""
  for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
    if [ -f "$rc" ] || { [ "$rc" = "$HOME/.zshrc" ] && [ "$OS" = Darwin ]; }; then
      grep -qs '.local/bin' "$rc" || printf '\n%s\n' "$line" >>"$rc"
    fi
  done
  if [ -d "$HOME/.config/fish" ]; then
    mkdir -p "$HOME/.config/fish/conf.d"
    echo 'fish_add_path -g $HOME/.local/bin' >"$HOME/.config/fish/conf.d/devtime.fish"
  fi
  NEW_PATH=1
}

build_and_install() {
  cd "$DIR"
  local version
  version="$(node -p "require('./package.json').version")"
  echo "Version: $version  ($(git log -1 --format='%h %s' 2>/dev/null || echo 'local copy'))"

  say "Installing build tools"
  npm install --no-fund --no-audit --loglevel=error </dev/null

  mkdir -p "$BIN"
  NEW_PATH=0
  if [ "$OS" = Darwin ]; then
    say "Building the app (first time takes 5-10 minutes, updates are faster)"
    npx tauri build --bundles app </dev/null
    say "Installing to Applications"
    install_mac_app target/release/bundle/macos/Logbook.app
    install_updater
    add_to_path
    open_app
  else
    say "Building the app (first time takes 5-15 minutes, updates are faster)"
    npx tauri build --no-bundle </dev/null
    say "Installing"
    stop_running_app
    install_program target/release/logbook copy
    linux_desktop_entry src-tauri/icons/128x128.png
    install_updater
    add_to_path
    open_app
  fi
  finish "$version"
}

# ---------------------------------------------------------------- shared install steps
# `logbook-update`: a small script that always runs the newest installer from GitHub (the one
# attached to the release, so work in progress on the main branch never reaches it).
install_updater() {
  mkdir -p "$BIN"
  local up="$BIN/$NAME-update"
  rm -f "$up" # older versions made this a link into ~/devtime; don't write through it
  cat >"$up" <<EOF
#!/usr/bin/env bash
# Updates $APP to the newest version.  $NAME-update --source  builds from ~/devtime instead.
{ curl -fsSL "$GH/logbook/releases/latest/download/install.sh" ||
  curl -fsSL "$GH/devtime/releases/latest/download/install.sh" ||
  curl -fsSL "$RAW/devtime/main/scripts/install.sh"; } | bash -s -- "\$@"
EOF
  chmod +x "$up"
  if [ "$NAME" = logbook ]; then
    ln -sfn logbook-update "$BIN/devtime-update" # the old command keeps working
  fi
}

# Install the program as $BIN/$NAME. `devtime` stays as a link, so old keybinds and habits keep working.
install_program() { # <file or app binary> <copy|link>
  rm -f "$BIN/$NAME"
  if [ "$2" = link ]; then ln -s "$1" "$BIN/$NAME"; else install -m755 "$1" "$BIN/$NAME"; fi
  if [ "$NAME" = logbook ]; then
    rm -f "$BIN/devtime"
    ln -s logbook "$BIN/devtime"
  fi
}

linux_desktop_entry() {
  local apps="$HOME/.local/share/applications" icons="$HOME/.local/share/icons/hicolor/128x128/apps"
  mkdir -p "$apps" "$icons"
  cp "$1" "$icons/$NAME.png"
  cat >"$apps/$NAME.desktop" <<EOF
[Desktop Entry]
Name=$APP
Comment=Track your time
Exec=$BIN/$NAME
Icon=$NAME
Terminal=false
Type=Application
Categories=Development;
StartupWMClass=$NAME
EOF
  if [ "$NAME" = logbook ]; then rm -f "$apps/devtime.desktop" "$icons/devtime.png"; fi
  have update-desktop-database && update-desktop-database "$apps" >/dev/null 2>&1 || true
}

stop_running_app() {
  if [ "$OS" = Darwin ]; then
    local app
    for app in Logbook Devtime; do
      if pgrep -xiq "$app"; then osascript -e "quit app \"$app\"" >/dev/null 2>&1 && sleep 2 || true; fi
    done
  else
    pkill -x logbook >/dev/null 2>&1 && sleep 1 || true
    pkill -x devtime >/dev/null 2>&1 && sleep 1 || true
  fi
}

# Put the finished Mac app in Applications (removing the old Devtime app).
install_mac_app() { # <path to the .app>
  stop_running_app
  rm -rf "/Applications/$APP.app"
  ditto "$1" "/Applications/$APP.app"
  xattr -dr com.apple.quarantine "/Applications/$APP.app" 2>/dev/null || true
  if [ "$APP" = Logbook ]; then rm -rf /Applications/Devtime.app; fi
  install_program "/Applications/$APP.app/Contents/MacOS/$NAME" link
}

open_app() {
  if [ "$OS" = Darwin ]; then
    open "/Applications/$APP.app"
  elif [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]; then
    (setsid "$BIN/$NAME" >/dev/null 2>&1 </dev/null &) || true
  else
    OPENED=0
  fi
}

finish() {
  local version="$1"
  if [ "${OPENED:-1}" = 1 ]; then say "Done! $APP $version is installed and open."; else say "Done! $APP $version is installed. Open it from your app launcher or by running: $NAME"; fi
  if [ "$NEW_PATH" = 1 ]; then
    warn "Open a new Terminal window before using the '$NAME' and '$NAME-update' commands."
  fi
  if [ -n "${HYPRLAND_INSTANCE_SIGNATURE:-}" ] && ! grep -Eqs '(devtime|logbook) --toggle' "$HOME/.config/hypr/hyprland.conf"; then
    warn "You're on Hyprland: open $APP, go to Settings → Tracking, and copy the one-line command there. It adds the start/stop key and starts $APP at login."
  fi
  echo "To update later, run:  $NAME-update"
}

# ---------------------------------------------------------------- prebuilt download (default)
release_asset() { # <logbook|devtime>
  if [ "$OS" = Darwin ]; then echo "$1-macos-universal.zip"
  elif [ "$OS" = Linux ] && [ "$ARCH" = x86_64 ]; then echo "$1-linux-x86_64.tar.gz"
  else echo ""
  fi
}

# Find a download: the Logbook name first, then the name releases had before the rename.
# Sets NAME, APP and DOWNLOADS to match what was found.
find_download() {
  local name base asset
  for name in logbook devtime; do
    asset="$(release_asset "$name")"
    [ -n "$asset" ] || return 1
    for base in "${DOWNLOAD_BASES[@]}"; do
      if curl -fsIL "$base/$asset" >/dev/null 2>&1; then
        NAME="$name"
        if [ "$name" = devtime ]; then APP=Devtime; fi
        DOWNLOADS="$base"
        return 0
      fi
    done
  done
  return 1
}

# Check a download against the release's SHA256SUMS.txt. Stops if it doesn't match.
verify_download() {
  local file="$1" name="$2" sums want got
  sums="$(dirname "$file")/SHA256SUMS.txt"
  if ! curl -fsSL "$DOWNLOADS/SHA256SUMS.txt" -o "$sums" 2>/dev/null; then
    warn "This release has no checksum list, so the download couldn't be double-checked."
    return 0
  fi
  want="$(awk -v f="$name" '$2 == f || $2 == "*" f { print $1 }' "$sums")"
  [ -n "$want" ] || die "The release's checksum list doesn't include $name. Nothing was installed."
  if have sha256sum; then got="$(sha256sum "$file" | awk '{ print $1 }')"; else got="$(shasum -a 256 "$file" | awk '{ print $1 }')"; fi
  [ "$want" = "$got" ] || die "The download doesn't match its checksum (it's damaged or was changed). Nothing was installed. Try again later."
}

# Returns 1 if there's no finished app to download (no release yet, or an unsupported CPU).
install_prebuilt() {
  local asset work version
  find_download || return 1
  asset="$(release_asset "$NAME")"
  work="$(mktemp -d "${TMPDIR:-/tmp}/devtime-dl.XXXXXX")"

  say "Downloading the newest $APP"
  curl -fL --progress-bar "$DOWNLOADS/$asset" -o "$work/$asset" || { rm -rf "$work"; return 1; }
  verify_download "$work/$asset" "$asset"

  mkdir -p "$BIN"
  NEW_PATH=0
  if [ "$OS" = Darwin ]; then
    ditto -x -k "$work/$asset" "$work/app"
    [ -d "$work/app/$APP.app" ] || die "The download didn't contain $APP.app."
    version="$(defaults read "$work/app/$APP.app/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo '?')"
    say "Installing to Applications"
    install_mac_app "$work/app/$APP.app"
  else
    linux_runtime_deps
    tar -xzf "$work/$asset" -C "$work"
    [ -x "$work/$NAME/$NAME" ] || die "The download didn't contain the $APP app."
    version="$(cat "$work/$NAME/VERSION" 2>/dev/null || echo '?')"
    say "Installing"
    stop_running_app
    install_program "$work/$NAME/$NAME" copy
    linux_desktop_entry "$work/$NAME/$NAME.png"
  fi
  install_updater
  add_to_path
  rm -rf "$work"
  open_app
  finish "$version"
}

# Build from the source code: system packages, git checkout, then the --build steps.
source_install() {
  case "$OS" in
    Darwin) mac_deps ;;
    Linux) linux_deps ;;
  esac
  have git || die "git is missing."
  get_code
  # Continue with the build steps from the version we just downloaded.
  exec env -u DEVTIME_INSTALLER_COPY bash "$DIR/scripts/install.sh" --build
}

main() {
  case "$OS" in
    Darwin | Linux) ;;
    *) die "This script is for macOS and Linux. On Windows, download Logbook-setup.exe from https://github.com/kentr9593-hue/logbook/releases (or kentr9593-hue/devtime/releases)" ;;
  esac
  case "${1:-}" in
    --build)
      load_tools
      install_rust
      install_node
      load_tools
      build_and_install
      ;;
    --source) source_install ;;
    *)
      install_prebuilt && return
      warn "There's no ready-made download for this computer yet, so I'll build Logbook from its source code instead (10-20 minutes the first time)."
      source_install
      ;;
  esac
}

main "$@"
