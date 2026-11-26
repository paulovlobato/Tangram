#!/usr/bin/env bash
# Build the local Tangram fork on Ubuntu. Run from the repo root.
#   bash scripts/build-ubuntu.sh            # build into ./_local (no sudo needed)
#   bash scripts/build-ubuntu.sh run        # build, then launch
#   bash scripts/build-ubuntu.sh install    # build and install system-wide (needs sudo)
#
# WHY A LOCAL PREFIX AND NOT _build/src/re.sonny.Tangram:
# src/bin.js calls imports.package.init() with the prefix baked in at configure time, then
# imports "resource:///re/sonny/Tangram/main.js". That resource only resolves once the
# gresource is installed under <prefix>/share/re.sonny.Tangram/. Running the in-tree wrapper
# fails with: "ImportError: Unable to load file async from: resource:///re/sonny/Tangram/main.js
# (The resource at /re/sonny/Tangram/main.js does not exist)". So install into a throwaway
# prefix and run from there.
set -euo pipefail

DEPS=(meson ninja-build gjs libgtk-4-dev libadwaita-1-dev libwebkitgtk-6.0-dev
      blueprint-compiler gettext desktop-file-utils appstream
      gir1.2-gstreamer-1.0 gir1.2-gst-plugins-base-1.0 gstreamer1.0-plugins-base)
PREFIX="$PWD/_local"

missing=()
for p in meson ninja gjs blueprint-compiler msgfmt; do
  command -v "$p" >/dev/null 2>&1 || missing+=("$p")
done

if [ ${#missing[@]} -gt 0 ]; then
  echo "Missing tools: ${missing[*]}"
  sudo apt update
  sudo apt install -y "${DEPS[@]}"
fi

# Upstream vendors gjspack as a git submodule — the build dies with
# "../troll/gjspack/bin/gjspack not found" if it is missing.
if [ ! -x troll/gjspack/bin/gjspack ]; then
  echo "Initialising submodules..."
  git submodule update --init --recursive
fi

if [ "${1:-}" = "install" ]; then
  [ -d _build-system ] || meson setup _build-system --prefix=/usr/local
  ninja -C _build-system
  sudo ninja -C _build-system install
  echo "Installed system-wide. Run it as: re.sonny.Tangram"
  exit 0
fi

if [ ! -d _build ]; then
  meson setup _build --prefix="$PREFIX"
fi
ninja -C _build
ninja -C _build install

BIN="$PREFIX/bin/re.sonny.Tangram"
SCHEMA_DIR="$PREFIX/share/glib-2.0/schemas"
echo
echo "Built and staged at: $BIN"

if [ "${1:-}" = "run" ]; then
  GSETTINGS_SCHEMA_DIR="$SCHEMA_DIR" "$BIN" "${@:2}"
else
  echo "Run it with:"
  echo "  GSETTINGS_SCHEMA_DIR=\"$SCHEMA_DIR\" \"$BIN\""
  echo "or:  bash scripts/build-ubuntu.sh run"
fi
