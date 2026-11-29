#!/usr/bin/env bash
# Devtime installer and updater (macOS + Linux).
#
# First install:   curl -fsSL https://raw.githubusercontent.com/kentr9593-hue/devtime/main/scripts/install.sh | bash
# Update later:    devtime-update        (same as: bash ~/devtime/scripts/install.sh)
#
# It installs what's missing (system packages, Rust, Node.js), downloads or updates the code
# with git, builds the app and installs it. Your tracked time is stored elsewhere and is never touched.

REPO="${DEVTIME_REPO:-https://github.com/kentr9593-hue/devtime.git}"
DIR="${DEVTIME_DIR:-$HOME/devtime}"
BIN="$HOME/.local/bin"

# Run from a temporary copy, so `git pull` can safely replace this file while it runs.
if [ -z "${DEVTIME_INSTALLER_COPY:-}" ] && [ -f "${BASH_SOURCE[0]:-}" ]; then
  tmp="$(mktemp "${TMPDIR:-/tmp}/devtime-install.XXXXXX")"
  cp "${BASH_SOURCE[0]}" "$tmp"
  DEVTIME_INSTALLER_COPY=1 exec bash "$tmp" "$@"
fi

set -euo pipefail

OS="$(uname -s)"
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
      say "Updating Rust (it's older than Devtime needs)"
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
    say "Downloading Devtime"
    git clone --quiet "$REPO" "$DIR"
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
    osascript -e 'quit app "Devtime"' >/dev/null 2>&1 || true
    sleep 2
    rm -rf /Applications/Devtime.app
    cp -R target/release/bundle/macos/Devtime.app /Applications/
    ln -sf /Applications/Devtime.app/Contents/MacOS/devtime "$BIN/devtime"
    ln -sf "$DIR/scripts/install.sh" "$BIN/devtime-update"
    add_to_path
    open /Applications/Devtime.app
  else
    say "Building the app (first time takes 5-15 minutes, updates are faster)"
    npx tauri build --no-bundle </dev/null
    say "Installing"
    pkill -x devtime >/dev/null 2>&1 && sleep 1 || true
    install -m755 target/release/devtime "$BIN/devtime"
    ln -sf "$DIR/scripts/install.sh" "$BIN/devtime-update"
    mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/128x128/apps"
    cp src-tauri/icons/128x128.png "$HOME/.local/share/icons/hicolor/128x128/apps/devtime.png"
    cat >"$HOME/.local/share/applications/devtime.desktop" <<EOF
[Desktop Entry]
Name=Devtime
Comment=Track time spent on your game
Exec=$BIN/devtime
Icon=devtime
Terminal=false
Type=Application
Categories=Development;
StartupWMClass=devtime
EOF
    have update-desktop-database && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
    add_to_path
    if [ -n "${WAYLAND_DISPLAY:-}${DISPLAY:-}" ]; then
      (setsid "$BIN/devtime" >/dev/null 2>&1 </dev/null &) || true
    else
      OPENED=0
    fi
  fi

  if [ "${OPENED:-1}" = 1 ]; then say "Done! Devtime $version is installed and open."; else say "Done! Devtime $version is installed. Open it from your app launcher or by running: devtime"; fi
  if [ "$NEW_PATH" = 1 ]; then
    warn "Open a new Terminal window before using the 'devtime' and 'devtime-update' commands."
  fi
  if [ -n "${HYPRLAND_INSTANCE_SIGNATURE:-}" ] && ! grep -qs 'devtime --toggle' "$HOME/.config/hypr/hyprland.conf"; then
    warn "You're on Hyprland: see 'Hyprland setup' in the README to add the start/stop key and start Devtime at login."
  fi
  echo "To update later, run:  devtime-update"
}

main() {
  if [ "${1:-}" != "--build" ]; then
    case "$OS" in
      Darwin) mac_deps ;;
      Linux) linux_deps ;;
      *) die "This script is for macOS and Linux. Windows support is coming later." ;;
    esac
    have git || die "git is missing."
    get_code
    # Continue with the build steps from the version we just downloaded.
    exec env -u DEVTIME_INSTALLER_COPY bash "$DIR/scripts/install.sh" --build
  fi
  load_tools
  install_rust
  install_node
  load_tools
  build_and_install
}

main "$@"
