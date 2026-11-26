#!/usr/bin/env bash
# Build the local Tangram fork on Ubuntu. Run from the repo root.
# Usage:  bash scripts/build-ubuntu.sh          # build
#         bash scripts/build-ubuntu.sh run      # build and launch
#         bash scripts/build-ubuntu.sh install  # build and install system-wide (needs sudo)
set -euo pipefail

DEPS=(meson ninja-build gjs libgtk-4-dev libadwaita-1-dev libwebkitgtk-6.0-dev
      blueprint-compiler gettext desktop-file-utils appstream)

missing=()
for p in meson ninja gjs blueprint-compiler msgfmt; do
  command -v "$p" >/dev/null 2>&1 || missing+=("$p")
done

if [ ${#missing[@]} -gt 0 ]; then
  echo "Missing tools: ${missing[*]}"
  echo "Installing build dependencies (sudo password required):"
  sudo apt update
  sudo apt install -y "${DEPS[@]}"
fi

# The upstream repo vendors gjspack as a git submodule — the build fails without it
# with "../troll/gjspack/bin/gjspack not found".
if [ ! -x troll/gjspack/bin/gjspack ]; then
  echo "Initialising submodules..."
  git submodule update --init --recursive
fi

if [ ! -d _build ]; then
  meson setup _build
fi
ninja -C _build

echo
echo "Built: $PWD/_build/src/re.sonny.Tangram"

case "${1:-}" in
  run)
    # Schemas are compiled into _build/data by meson; point GSettings at them so the
    # app works without a system install.
    GSETTINGS_SCHEMA_DIR="$PWD/_build/data" "$PWD/_build/src/re.sonny.Tangram" "$@"
    ;;
  install)
    sudo ninja -C _build install
    echo "Installed. Run it as: re.sonny.Tangram"
    ;;
  *)
    echo "Run it with:  GSETTINGS_SCHEMA_DIR=\"\$PWD/_build/data\" \"\$PWD/_build/src/re.sonny.Tangram\""
    echo "or:           bash scripts/build-ubuntu.sh run"
    ;;
esac
