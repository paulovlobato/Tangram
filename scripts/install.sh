#!/usr/bin/env bash
# Install this Tangram fork. One command, no manual steps.
#
#   bash scripts/install.sh              # install for your user only (~/.local), no sudo
#   bash scripts/install.sh --system     # install system-wide (/usr/local), needs sudo
#   bash scripts/install.sh --build-only # compile without installing
#
# Why the app must be INSTALLED and cannot be run from _build/:
# src/bin.js resolves "resource:///re/sonny/Tangram/main.js" through imports.package.init(),
# which uses the prefix baked in at configure time. The gresource only exists under
# <prefix>/share/re.sonny.Tangram/ after ninja install. Running _build/src/re.sonny.Tangram
# fails with "ImportError: Unable to load file async from: resource:///re/sonny/Tangram/main.js".
set -euo pipefail

MODE=user
for arg in "$@"; do
  case "$arg" in
    --system) MODE=system ;;
    --build-only) MODE=build ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg"; exit 2 ;;
  esac
done

cd "$(dirname "$0")/.."
ROOT="$PWD"

APP_ID=re.sonny.Tangram
DEPS=(meson ninja-build gjs libgtk-4-dev libadwaita-1-dev libwebkitgtk-6.0-dev
      blueprint-compiler gettext desktop-file-utils appstream
      gir1.2-gstreamer-1.0 gir1.2-gst-plugins-base-1.0 gstreamer1.0-plugins-base)

need=()
for p in meson ninja gjs blueprint-compiler msgfmt; do
  command -v "$p" >/dev/null 2>&1 || need+=("$p")
done

if [ ${#need[@]} -gt 0 ]; then
  echo "==> Installing build dependencies (sudo password required)"
  sudo apt update
  sudo apt install -y "${DEPS[@]}"
fi

# Upstream vendors gjspack as a git submodule. Without it the build dies with
# "../troll/gjspack/bin/gjspack not found" — the single most common way this build fails.
if [ ! -x troll/gjspack/bin/gjspack ]; then
  echo "==> Fetching submodules"
  git submodule update --init --recursive
fi

case "$MODE" in
  system) PREFIX=/usr/local; BUILDDIR=_build-system ;;
  user)   PREFIX="$HOME/.local"; BUILDDIR=_build ;;
  build)  PREFIX="$ROOT/_local"; BUILDDIR=_build ;;
esac

echo "==> Configuring ($MODE install, prefix $PREFIX)"
if [ ! -d "$BUILDDIR" ]; then
  meson setup "$BUILDDIR" --prefix="$PREFIX"
else
  meson configure "$BUILDDIR" --prefix="$PREFIX" >/dev/null
fi

echo "==> Building"
ninja -C "$BUILDDIR"

if [ "$MODE" = system ]; then
  echo "==> Installing to $PREFIX (sudo)"
  sudo ninja -C "$BUILDDIR" install
else
  echo "==> Installing to $PREFIX"
  ninja -C "$BUILDDIR" install
fi

# meson already runs glib-compile-schemas, gtk4-update-icon-cache and update-desktop-database
# through its install scripts; verify rather than assume.
BIN="$PREFIX/bin/$APP_ID"
SCHEMAS="$PREFIX/share/glib-2.0/schemas/gschemas.compiled"

if [ ! -x "$BIN" ]; then
  echo "!! Install finished but $BIN is missing" >&2
  exit 1
fi

echo
echo "Installed: $BIN"
[ -f "$SCHEMAS" ] && echo "Schemas:   $SCHEMAS" || echo "!! Schemas were not compiled — the new settings will not exist" >&2

# The upstream desktop file ships "Exec=re.sonny.Tangram", a bare command name. Launchers
# resolve that through the SESSION PATH, and a Plasma/KDE session does not read ~/.profile or
# ~/.bashrc, so ~/.local/bin is usually absent there and the app grid reports
# "Could not find the program 're.sonny.Tangram'" even though the file exists. Point Exec at
# the absolute path we just installed, then refresh the desktop + KDE service databases.
DESKTOP="$PREFIX/share/applications/$APP_ID.desktop"
if [ -f "$DESKTOP" ]; then
  sed -i "s|^Exec=.*|Exec=$BIN|" "$DESKTOP"
  grep -q "^TryExec=" "$DESKTOP" \
    && sed -i "s|^TryExec=.*|TryExec=$BIN|" "$DESKTOP" \
    || sed -i "/^Exec=/a TryExec=$BIN" "$DESKTOP"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$PREFIX/share/applications" 2>/dev/null || true
  command -v kbuildsycoca6 >/dev/null 2>&1 && kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
  command -v kbuildsycoca5 >/dev/null 2>&1 && kbuildsycoca5 --noincremental >/dev/null 2>&1 || true
  echo "Launcher:  $DESKTOP (Exec=$BIN)"
else
  echo "!! $DESKTOP was not installed — there will be no app-grid entry" >&2
fi

# A previous Flatpak install, or a system-wide copy, registers its own launcher entry that can
# shadow or outlive ours. Report them instead of guessing when the app grid misbehaves.
for d in "$HOME/.local/share/flatpak/exports/share/applications" \
         "/var/lib/flatpak/exports/share/applications" \
         "/usr/share/applications" "/usr/local/share/applications"; do
  other="$d/$APP_ID.desktop"
  [ -f "$other" ] || continue
  [ "$other" = "$DESKTOP" ] && continue
  echo "NOTE: another launcher entry exists: $other"
  grep -m1 "^Exec=" "$other" | sed 's/^/       /'
done
if command -v flatpak >/dev/null 2>&1 && flatpak list --app --columns=application 2>/dev/null | grep -qx "$APP_ID"; then
  echo "NOTE: the Flatpak $APP_ID is still installed and exports its own launcher entry."
  echo "      Remove it with: flatpak uninstall --delete-data $APP_ID"
fi

case "$MODE" in
  user)
    if ! echo "$PATH" | tr ':' '\n' | grep -qx "$PREFIX/bin"; then
      echo
      echo "NOTE: $PREFIX/bin is not on your PATH. Either add it:"
      echo "  echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.profile && . ~/.profile"
      echo "or launch with the full path."
    fi
    ;;
  system)
    echo
    echo "Run it from your app grid as \"Tangram\", or with: $APP_ID"
    ;;
esac

echo
echo "Launch:  $BIN"
echo "Uninstall (user):   rm -f $PREFIX/bin/$APP_ID && rm -rf $PREFIX/share/$APP_ID $PREFIX/share/applications/$APP_ID.desktop"
