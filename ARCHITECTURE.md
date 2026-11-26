# Tangram local fork — architecture

Status: v0 spec, 2026-11-26. Owner: Victor. Architect: Hermes. Implementation: `agy`, reviewed by Hermes.
Upstream: `sonnyp/Tangram` @ `b0b01f7` (v3.6, 2026-09-25), GPL-3.0, GJS + GTK4/libadwaita + WebKitGTK 6.0.
This fork is **private** — no upstream PRs expected (7 stale open PRs, one maintainer with no review bandwidth).

## Goal

Make Tangram good enough to live in for a full workday: cheaper at rest, one click per service, and unused tabs that stop costing anything.

Three feature groups, built in this order. Each is independently shippable and revertable.

---

## A. Performance (do first — small, measurable)

### A1 — Stop painting background tabs
`src/tabs.js:68` calls `tab_page.set_live_thumbnail(true)` on every page, so every background web process keeps producing frames.
**Change:** new gschema key `live-thumbnail` (boolean, default **false**). **One single** `notify::selected-page` handler on the tab view — connected once, not per tab — that sets the selected page's `live_thumbnail` to the key's value and every other page's to `false`.
**Revised after review 2026-11-26:** the first implementation connected the handler inside `addTab()` (one leak per tab) and never re-enabled the property for a page that became selected again. Both are disqualifying.
**Acceptance:** with the setting off, no page ever has `live_thumbnail` true; with it on, exactly one page (the selected one) does, and switching tabs moves it. Handler count stays at 1 regardless of tab count.

### A2 — Lazy load
`src/tabs.js:57` builds every webview at window construction and `src/WebView.js:233` calls `load_uri()` immediately, so startup serialises N page loads.
**Change:** split building from loading. `buildWebView()` must NOT call `load_uri`. Add `webview.tangram_load()` (GJS can attach a function to the wrapper object) or export `loadWebView(webview)`; call it the first time a page becomes selected, and from `ViewNew.js` where a URL is entered explicitly.
**Status:** ✅ implemented and accepted (guarded one-shot loader).
**Acceptance:** with 8 instances, only the visible tab has `uri` set at startup; selecting a tab loads it once and never reloads on re-select.

### A3 — ~~One WebContext, many sessions~~ REVERTED
Proposed sharing one `WebContext` across views. **Reverted 2026-11-26 after review:** the per-instance sandbox paths (`add_path_to_sandbox(data_dir, cache_dir)`) accumulate on whatever context they are registered against and WebKit offers no way to remove them. On a shared context that means every instance's web process can read every other instance's data directory — a silent weakening of the sandboxing Tangram advertises. The gain is also marginal: since WebKitGTK 2.40 there is a single global *network* process anyway, and web-process count is driven by the number of live views, not by the number of contexts.
**Keep the original per-view `WebContext`.** Do not revisit without a measurement that justifies the isolation loss.

### A4 — No inspector in release
`src/WebView.js:142` sets `enable_developer_extras: true` unconditionally.
**Change:** only when `GLib.getenv('TANGRAM_DEV') === '1'`. **Status:** ✅ accepted.

### A5 — Handler leak
`src/WebView.js:152` connects `changed::user-agent` on the long-lived per-instance `Gio.Settings` on every build and never disconnects; the same for the `download-started` session signal.
**Change:** disconnect on webview teardown (store the handler ids on the webview object), because hibernation (C) will rebuild views repeatedly. **Status:** ✅ accepted — `teardownWebView()` is now the contract hibernation must call.

---

## B. Sidebar (Ferdium-style icon rail)

**Behaviour:** a vertical rail on the left edge, one icon per instance, always visible, one click to switch. Current service highlighted. "+" button at the bottom opens the existing new-tab view. Right-click on an icon offers close/delete (reuse existing actions).

**Implementation sketch:**
- New `src/ViewSidebar.js` + `src/ViewSidebar.blp`: a `Gtk.Box` (vertical, `Gtk.ScrolledWindow` for overflow) of `Gtk.ToggleButton`s, each with a `Gtk.Image` bound to its TabPage `icon` and tooltip bound to `title`.
- Placed in the existing window layout next to `view_tabs` (see `src/window.blp`, `src/ViewTabs.blp`). Use `Adw.OverlaySplitView` only if it does not restructure the headerbar; otherwise a plain `Gtk.Box` with the rail as `start` child.
- gschema key `sidebar` (boolean, default **true**); when true, hide the TabView's own tab bar (`tab-bar` / `Adw.TabBar` visibility) so there aren't two tab UIs. Existing `tabs-bar` key keeps working when `sidebar` is false.
- Sidebar and TabView must stay in sync in both directions: `tab_view` `notify::selected-page` → highlight; rail click → `tab_view.selected_page = page`.
- Must survive the `Adw.Breakpoint` narrow layout: below `max-width: 460` the rail collapses to its icons only (no labels); no layout regression.

**Reference:** sonnyp's unmerged "Add tabs sidebar" branch is in this repo as `pr314` (`git show pr314`) — an *icon+text list*, not an icon rail. Reuse its gschema/Actions plumbing if useful; do not copy its widget layout.

**Acceptance:** with 6 instances the rail shows 6 favicons, clicking any one switches the visible service in <1 frame with no reload, and the headerbar/back/forward still act on the *selected* view.

---

## C. Hibernation

**Behaviour:** a tab that has not been the selected tab for `hibernation-timeout` minutes is released — its webview and web process are destroyed, the tab stays in the sidebar/tab bar showing favicon + title + a "sleeping" state, and clicking it rebuilds it. Logins must survive (the per-instance `NetworkSession` lives on disk).

**Implementation sketch:**
- Track `instance.last_active = GLib.get_monotonic_time()` whenever its page becomes selected; also on build.
- One `GLib.timeout_add_seconds(60)` in `tabs.js` (not per view). For each page: skip if selected, if `webview.is_playing_audio`, or if `hibernation-timeout === 0`.
- Hibernate: replace the page child with a lightweight placeholder widget (icon + name + "Hibernated — click to wake"), destroy the webview, disconnect the handlers from A5, keep the `instance` object and its settings/session dirs. Do **not** call `instances.destroy()` — that deletes the instance and its data.
- Wake: on page activation, `buildWebView()` + `load_uri(instance.url)` and swap the placeholder back.
- New gschema keys: `hibernation-enabled` (bool, default true), `hibernation-timeout` (uint minutes, default 30, 0 = never).
- Optional per-instance opt-out later; not in v0.

**Acceptance:** open 6 instances, leave 5 untouched 30 min → those 5 have no `WebKitWebProcess` of their own and the app's RSS drops; clicking one restores it still logged in; the active tab is never hibernated.

---

## D. Preferences window (everything above must be adjustable in the UI)

Tangram has **no app-level preferences today** — the only `Adw.PreferencesPage` is the per-instance dialog (`src/instanceDialog.blp`). All the new behaviour must be user-tunable, not baked in. Victor asked for this explicitly.

**New files:** `src/preferences.js`, `src/preferences.blp`. Wiring: `app.preferences` action in `src/Actions.js`, accel `<Primary>comma` in `src/Shortcuts.js`, and a "Preferences" item in the `MenuButton` menus in `src/ViewTabs.blp` (both the top and bottom bars).

**`Adw.PreferencesWindow` with three pages:**

| Page | Row | gschema key | Widget |
|---|---|---|---|
| Appearance | Show sidebar | `sidebar` (b, true) | `Adw.SwitchRow` |
| Appearance | Show tab bar | `tabs-bar` (b, true — already exists) | `Adw.SwitchRow` |
| Performance | Live tab thumbnails | `live-thumbnail` (b, **false**) | `Adw.SwitchRow` |
| Hibernation | Hibernate unused tabs | `hibernation-enabled` (b, true) | `Adw.SwitchRow` |
| Hibernation | Hibernate after | `hibernation-timeout` (u, **30**, 0 = never) | `Adw.ComboRow`: 5 / 15 / 30 / 60 / 120 minutes |

Rules:
- Bind with `settings.bind` / `bind_with_mapping` — no manual save code, no "Apply" button. Changes take effect on the next timer tick.
- `hibernation-timeout` stores **minutes** as an unsigned int; the combo maps index → value, and 0 is only reachable by disabling hibernation (do not offer "never" as a combo entry if the switch already does that).
- Changing `hibernation-timeout` while running must not need a restart: the 60 s timer re-reads the key.
- Rows that only matter when the parent switch is on (`Hibernate after`) get `sensitive` bound to it.

**Acceptance:** Ctrl+, opens Preferences; every toggle changes behaviour within one timer tick with no restart; the values survive a restart; nothing in the window needs a save button.

## E. Sidebar hibernation controls (grey dot + right-click panel)

Victor, 2026-11-26: *"add a right click button panel with the option to force the hibernation, and maybe a small grey dot in each app icon to show if the app is hibernating or not."*

### E1 — expose state and force from `tabs.js`

`Tabs()` currently returns `{tabs, addTab, removeTab, selectTab, editTab}`. Add three members:

- `isHibernated(page)` → `true` when `page.child` is the webview slot and its visible child is `"hibernated"`.
- `forceHibernate(page)` → hibernate immediately, ignoring the idle timeout. **Return `false` and do nothing when the page is the selected page** (blanking what the user is looking at is never what they meant), `false` when already hibernated or when the webview is playing audio. Return `true` on success.
- `onHibernationChanged(cb)` → register a callback invoked AFTER any hibernation or wake, so the rail can repaint its dots. Store the callbacks in an array; no GObject signals needed for v0.

Every existing hibernate/wake path must fire those callbacks, including the timer — that is the only way the dot tracks automatic hibernation.

### E2 — grey dot on each rail icon

In `src/ViewSidebar.js` each row's child becomes a `Gtk.Overlay`:
- main child: the existing `Gtk.Image` (favicon)
- overlay child: a `Gtk.Box` with `halign: end`, `valign: end`, `css_classes: ["tangram-dot"]`, and `visible` bound to `isHibernated(page)`

Add to `src/style.css`:

```css
.tangram-dot {
  min-width: 6px;
  min-height: 6px;
  border-radius: 3px;
  background-color: alpha(currentColor, 0.45);
}
```

Refresh dots on: `page-attached`, `page-detached`, `notify::selected-page`, and every `onHibernationChanged` callback.

### E3 — right-click panel

On each row add `Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY})`. On press, pop a `Gtk.Popover` anchored to the row containing:

- **"Hibernate now"** (`Gtk.Button`) — `sensitive` only when the page is live, not selected, not playing audio. Calls `forceHibernate(page)`.
- **"Wake"** — visible/enabled only when the page is hibernated. Calls `tab_view.set_selected_page(page)`.

Both close the popover on click. v0 deliberately has no rename/close/delete items — the tab overview already covers closing.

### Wiring

`src/window.js` already destructures `{ tabs }` from `ViewTabs(...)`; pass `isHibernated`, `forceHibernate` and `onHibernationChanged` from `tabs` into `ViewSidebar({...})`.

**Acceptance:**
- Right-click a rail icon → popover with "Hibernate now"; the current tab's entry is insensitive.
- Clicking it makes the dot appear immediately (callback, not the next 60 s tick) and the webview disappears from `ps` after a moment.
- Right-clicking the hibernated icon offers "Wake"; waking restores the app still logged in and clears the dot.
- A tab hibernated automatically by the timer also grows the dot.
- Selected tab never shows a dot and can never be force-hibernated.

### A2 follow-up — cached favicons (regression from lazy load)

Victor, 2026-11-26: *"the tab icons when I open the app don't show up … since the tabs are not live loaded, it has nothing to show. Maybe we should cache the icon?"* — his diagnosis is exactly right, and the regression is A2's: before lazy load, every view loaded at startup and `webview.favicon` populated `Adw.TabPage:icon`. Now nothing loads, so the rail is blank until each tab is first selected.

**Fix: persist the last favicon per instance and paint it before the page loads.**

- New helper `src/favicon.js`:
  - `cachePath(instance)` → `GLib.build_filenamev([instance.data_dir, "favicon.png"])`.
  - `save(instance, texture)` → `texture.save_to_png(path, width, height, rowstride)` guarded by try/catch (a read-only or missing dir must never break the tab).
  - `load(instance)` → `Gdk.Texture.new_from_filename(path)` inside try/catch, returning `null` when absent or corrupt.
- In `src/tabs.js` `addTab()`: before wiring the live binding, set `tab_page.icon` from `load(instance)` when it returns a texture.
- In `src/WebView.js`: on `notify::favicon`, when `webview.favicon` is non-null, call `save(instance, webview.favicon)`. This must not run on every navigation for the same icon — compare against the cached file's mtime or just write when the texture changes; either is fine for v0, the file is a few KB.
- The existing live binding `webview.favicon → tab_page.icon` stays, so once the page loads the icon updates as today.

**Acceptance:** start the app with 5 instances, none loaded → all 5 rail icons and tab icons show the *previous* session's favicons; open one tab → its icon refreshes if the site changed it; a fresh instance with no cache shows an empty icon (no crash); deleting an instance's data dir is harmless. Cache files live inside the instance's own data dir, so instance isolation is unchanged.

## G. Manifest redirect fix + rail reordering

### G1 — the "Too many redirects" on Gemini (root cause found)

`src/webapp/webapp.js` `fetchManifest()` does a **bare libsoup GET** on the page's Web App Manifest URL: it appends `Cache-Control: no-cache`, copies the webview's User-Agent, and calls `send_and_read_async` **with libsoup's automatic redirect handling on**. For `gemini.google.com` that manifest URL bounces through `accounts.google.com` and never settles, so libsoup raises `Soup.SessionError: Too many redirects`. `fetchManifest` catches it and calls `logError`, which is why it prints as `JS ERROR: Soup.SessionError` while the app keeps running: the instance still gets added, it just gets no manifest-derived title or icon.

**Fix:**
- Set `Soup.MessageFlags.NO_REDIRECT` on that message so a 3xx is returned instead of followed. A manifest behind a redirect is not a manifest — treat any non-200 as "no manifest" and return `null` **without** `logError` (this is an expected outcome for Google properties, not an error worth shouting about).
- Also set `Soup.MessageFlags.NO_REDIRECT`-compatible guards: only parse the body when `message.get_status() === 200`, and wrap `JSON.parse` so malformed JSON is likewise quiet.
- Keep the `data:` URI branch exactly as it is.

### G2 — reorder in the tab view must show in the rail

`Adw.TabView` emits `page-reordered` when pages are dragged in the tab bar / overview. Today the rail ignores it, so the two orders drift apart.

**Fix:** connect `page-reordered` in `src/ViewSidebar.js` and call the existing `syncRows()` (which rebuilds rows in `tab_view.get_nth_page(i)` order and re-applies selection + dots).

### G3 — drag to reorder in the rail

Each `Gtk.ListBoxRow` gets a `Gtk.DragSource` (`actions: Gdk.ActionFlags.MOVE`) exposing the page, and each row a `Gtk.DropTarget` accepting the page; on drop, compute the destination index from the row's position and call `tab_view.reorder_page(dragged_page, index)`. Dropping on empty space below the last row appends.

**Acceptance:** dragging icons in the rail reorders the tabs (tab bar order follows); dragging in the tab overview reorders the rail; the selected page and its dot survive both operations; dropping a row onto itself is a no-op.

### F2 — close to tray, quit from the tray menu

Victor, 2026-11-26: *"you can close the window but the app stays open with only the tray icon visible. You can quit by right clicking the tray icon and asking it to close."*

That is the classic tray contract, and it forces the dbusmenu half that F v0 deferred.

- **Menu:** add a `com.canonical.dbusmenu` object at `/MenuBar` with a root (id 1) and two children: **Show Tangram** (id 2, calls presentWindow) and **Quit** (id 3, calls `application.quit()`). Implement `GetLayout`, `GetGroupProperties`, `Event` and `AboutToShow`; advertise it via the `Menu` property (`/MenuBar`) and set `ItemIsMenu` true.
- **Hide on close:** connect `close-request` on the main window. When the tray is actually registered, call `window.hide()` and return `true` so the window is not destroyed. Otherwise return `false` and let the app quit as it does today.
- **Keep the process alive:** a GtkApplication exits when its last window is gone, so `application.hold()` on hide and `application.release()` on quit. Without the hold, hiding the window would just terminate the app and leave a ghost icon.
- **Never strand the user:** if the tray is disabled (`tray-icon` false) or no `StatusNotifierWatcher` exists, closing quits normally. The tray object must therefore expose whether it actually registered (`available`), and the close handler must consult it — a hidden app with no visible tray icon is unreachable.
- Presenting from the menu must also make the hidden window visible again, not merely raise it.

**Acceptance:** close the window → it disappears, `ps` still shows the process, the tray icon remains; right-click → Show brings the window back; right-click → Quit exits the process fully (tray icon gone). Turn the tray switch off → close now quits. Run on a desktop with no watcher → close quits, no zombie process, no error.

## H. Per-app hibernation exemption

Victor, 2026-11-26: *"my Telegram and WhatsApp should probably not be hibernated or I'll get no updates. Fine to hibernate my chatbots such as ChatGPT or Perplexity."*

Hibernation tears the webview down, so a hibernated messenger stops receiving pushes entirely — the feature that saves memory is the feature that loses messages. Exemption is therefore per-instance, not global.

- **Store:** new `hibernation-exempt` gsettings key, type `as`, default empty. Instance ids, same vocabulary as the `instances` array.
- **Timer:** the 60-second loop reads the list once per tick and skips any page whose `instance_id` is in it — before the existing selected/audio/loading skips.
- **Wake on exempt:** toggling the exemption onto a page that is *currently* hibernated must wake it immediately, or the user sets the switch and still gets no messages until they click the tab. `wakeWebView` stays internal to `tabs.js`, so `tabs.js` watches `changed::hibernation-exempt` and wakes newly exempt pages without stealing the selection.
- **UI:** the existing right-click popover in the rail (`showPopover`) gains a `Gtk.CheckButton` — *Never hibernate* — writing straight to the array. No new dialog, no preferences page.
- **Manual override still wins:** `forceHibernate` ignores the exemption, because it is an explicit click.

**Acceptance:** right-click a messenger → tick *Never hibernate* → it stays live (and wakes if it was asleep) across restarts; a chatbot left unticked still hibernates on schedule.

## F. System tray icon

Victor, 2026-11-26: *"Can you add a system tray icon for the app?"*

**Platform reality first:** GTK4 and libadwaita have **no tray API** (`Gtk.StatusIcon` died with GTK3, libappindicator is GTK3-only). The working standard on modern desktops is **StatusNotifierItem (SNI) over D-Bus**, which Ubuntu's AppIndicator extension — enabled by default on 26.04 — renders in the top bar. Plain GNOME without that extension shows nothing, so this must degrade silently, never crash.

**New file:** `src/tray.js`, exporting `Tray({ application, settings })`.

- Export a bus name `org.kde.StatusNotifierItem-<pid>-1` on the session bus and register an object at `/StatusNotifierItem` implementing **`org.kde.StatusNotifierItem`**:
  - Properties: `Id` = "Tangram", `Category` = "ApplicationStatus", `Title` = "Tangram", `IconName` = "re.sonny.Tangram" (the icon the app already installs), `Status` = "Active", `ItemIsMenu` = true, `Menu` = `/MenuBar` (only if the menu ships), `WindowId` = 0.
  - Methods: `Activate(x, y)` and `SecondaryActivate(x, y)` → present/raise the main window; `ContextMenu(x, y)` → no-op when there is no menu.
  - Serve `org.freedesktop.DBus.Properties.Get` / `.GetAll` so the host can read the properties.
- Register with the host's watcher: call `RegisterStatusNotifierItem` on `org.kde.StatusNotifierWatcher` if it exists. If the watcher or the bus call fails, log once at debug level and continue — the app must behave exactly as today on a desktop without an SNI host.
- **Menu (risk-marked):** a `com.canonical.dbusmenu` object at `/MenuBar` with two items, "Show Tangram" (Activate → present) and "Quit" (`app.quit`). Implement `GetLayout`, `GetGroupProperties`, `Event` and `AboutToShow`. *If the dbusmenu layer turns into a swamp, ship v0 as icon + Activate only, keep `Menu` unset, and note it here — a clickable icon is the ask, the menu is a bonus.*
- New gschema key `tray-icon` (boolean, default true) plus an `Adw.SwitchRow` "Show tray icon" on the Appearance page in `src/preferences.blp` / `src/preferences.js`, wired the same way as the other switches.
- Wire in `src/window.js` (or `application.js` — whichever already has both `application` and `settings`), and tear the registration down on quit so a restart does not leave a ghost icon.

**Acceptance:**
- On Ubuntu 26.04 the Tangram icon appears in the top bar; left-click raises the window.
- The menu offers Show and Quit (or, in the fallback, no menu but a working click).
- Turning off "Show tray icon" removes it without a restart.
- On a session with no StatusNotifierWatcher the app starts and runs exactly as before, with no error dialog and no crash.

## Out of scope for v0

Drag-to-reorder in the rail · per-instance hibernation overrides · scroll-position restore on wake · rewriting anything in Rust (same design ⇒ same speed) · merging upstream PRs · exposing raw WebKitGTK settings.

## Build & verification

### Live status (2026-11-26 ~13:00) — ALL PHASES BUILT

| Phase | Commit | Gate |
|---|---|---|
| A — performance | `10a96aa` | ✅ compile + launch |
| B — sidebar icon rail | `dd25373` | ✅ compile + install + launch |
| C — hibernation | `60cf7b2` | ✅ compile + install + launch (after one rejected round) |
| D — preferences window | this commit | ✅ compile + install + launch, 0 JS errors, blp+js confirmed inside the gresource |

Everything is bound to gsettings; there is no Apply button anywhere. Victor's remaining step is the
Ubuntu build (`bash scripts/build-ubuntu.sh run`), which is the only gate that cannot be run here.

### Gates

- **Compile gate (Hermes):** Docker container with GTK4/libadwaita/WebKitGTK 6.0/gjs/blueprint-compiler/meson — `meson setup && ninja` must pass before any phase is called done.
- **Runtime gate:** the app must also *launch*, not just compile. Gate recipe that actually works: build with `--prefix=/tmp/inst`, `ninja install`, then run `/tmp/inst/bin/re.sonny.Tangram` under `dbus-run-session` + `xvfb-run` with `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1` and `GSETTINGS_SCHEMA_DIR=/tmp/inst/share/glib-2.0/schemas`. Running `_build/src/re.sonny.Tangram` directly **cannot** work — `bin.js` resolves `resource:///re/sonny/Tangram/main.js` from the installed datadir.
- **Victor's gate:** Ubuntu 26.04, `bash scripts/build-ubuntu.sh run` (see RUNBOOK.md).

## Rules for the implementer (agy)

- Touch only the files named in the phase brief. No refactors outside it.
- No new dependencies. No new files outside those listed.
- Keep the existing code style: GJS, two-space indent, double quotes, `function name() {}` for exported factories.
- Every gschema property needs a default and a `<summary>`; bump nothing else.
- Never call `instances.destroy()` for hibernation.
- Report the exact list of files changed with line counts.
