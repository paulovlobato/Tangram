# Install this fork

A private fork of [sonnyp/Tangram](https://github.com/sonnyp/Tangram) — "Browser for your pinned tabs" — with the
changes listed in [ARCHITECTURE.md](ARCHITECTURE.md) and [RUNBOOK.md](RUNBOOK.md).

Tested on **Ubuntu 26.04** (GNOME 50, WebKitGTK 6.0). GPL-3.0, like upstream.

## One command

```bash
git clone --recurse-submodules https://github.com/paulovlobato/Tangram.git
cd Tangram
bash scripts/install.sh                 # user install into ~/.local, no sudo needed
```

or system-wide:

```bash
bash scripts/install.sh --system        # /usr/local, asks for sudo once
```

Then launch `Tangram` from your app grid, or `~/.local/bin/re.sonny.Tangram` (`/usr/local/bin/…` for a system install).

## Updating

```bash
cd Tangram && git pull && bash scripts/install.sh
```

## What the script does, and why it is not just `meson install`

1. **Dependencies.** `gjs` and the two GStreamer typelib packages (`gir1.2-gstreamer-1.0`,
   `gir1.2-gst-plugins-base-1.0`) are easy to miss and both kill the app before it can draw a window — it
   `import gi://Gst` at startup.
2. **Submodules.** Upstream vendors `gjspack` as a submodule; without `troll/gjspack` the build stops at
   `Program '../troll/gjspack/bin/gjspack' not found`. A plain `git clone` without `--recurse-submodules`
   is the most common way this build fails.
3. **Install, don't run from `_build`.** `src/bin.js` resolves `resource:///re/sonny/Tangram/main.js` through
   `imports.package.init()`, which uses the prefix baked in at configure time. That resource only exists under
   `<prefix>/share/re.sonny.Tangram/` after `ninja install`, so running `_build/src/re.sonny.Tangram` always fails
   with `ImportError: … does not exist`.
4. **Checks afterwards.** It verifies the binary is on disk and that `gschemas.compiled` was generated — the new
   settings keys (`sidebar`, `live-thumbnail`, `hibernation-*`, `tray-icon`) live only in the freshly compiled
   schema. If an old system-wide schema shadows it, settings silently fall back to upstream defaults.

## Uninstall

```bash
rm -f  ~/.local/bin/re.sonny.Tangram
rm -rf ~/.local/share/re.sonny.Tangram
rm -f  ~/.local/share/applications/re.sonny.Tangram.desktop
```

System install: same paths under `/usr/local` (with `sudo`). Your pinned apps and their data live in
`~/.local/share/Tangram/` and `~/.cache/Tangram/` and are left alone.

## Flathub build

Upstream's Flatpak manifest is untouched by this fork; it builds upstream, without these changes.
