# RUNBOOK — building and running this fork on Ubuntu 26.04

Everything below runs on **your** machine. The code lives on solaris at `/srv/data/projects/tangram`
(branch `local`, based on upstream v3.6 `b0b01f7`).

## Get the tree onto the desktop

Simplest — pull it straight from solaris (both are on the tailnet):

```bash
git clone victor@solaris:/srv/data/projects/tangram ~/tangram
cd ~/tangram
```

Alternative — copy the folder over Syncthing, or `scp -r`. Do **not** clone from GitHub: that gives you
upstream without the local branch.

## Build

```bash
bash scripts/build-ubuntu.sh          # installs deps, inits submodules, builds
bash scripts/build-ubuntu.sh run      # build + launch
sudo bash scripts/build-ubuntu.sh install   # optional: install system-wide
```

The script handles the two things that actually broke the first attempts:

1. **`gjs` must be installed** — without it meson dies at `src/meson.build:2: Program 'gjs' found: NO`.
2. **The `troll` submodule must be present** — it vendors `gjspack`, and the build dies with
   `../troll/gjspack/bin/gjspack not found` if you cloned without `--recurse-submodules`.

## Run without installing

```bash
GSETTINGS_SCHEMA_DIR="$PWD/_build/data" "$PWD/_build/src/re.sonny.Tangram"
```

`GSETTINGS_SCHEMA_DIR` matters: the new keys (`live-thumbnail`, `sidebar`, and later
`hibernation-*`) only exist in the schema meson compiles into `_build/data` until you do a system
install. Skip it and the new settings silently fall back to the installed (upstream) schema.

## What is already in this branch

| Phase | State |
|---|---|
| A — performance (lazy load, live-thumbnail default off, no inspector, handler teardown) | built and gated |
| B — sidebar icon rail + `sidebar` setting | built and gated |
| C — hibernation | pending |
| D — preferences window | pending |

## Smoke-testing a change

Solaris has no GTK/WebKit toolchain, so builds happen in a container:

```bash
docker run --rm -v /srv/data/projects/tangram:/src:ro debian:trixie bash -lc '
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    meson ninja-build gjs libgtk-4-dev libadwaita-1-dev libwebkitgtk-6.0-dev \
    blueprint-compiler gettext desktop-file-utils appstream xvfb dbus-x11
  cp -a /src /tmp/t && cd /tmp/t && meson setup _build && ninja -C _build'
```

A compile pass is necessary but not sufficient — the app is also launched headlessly
(`xvfb-run` + `dbus-run-session`, `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`) to catch
runtime wiring errors that the compiler cannot see.
