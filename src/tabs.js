import Gio from "gi://Gio";
import Gdk from "gi://Gdk";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import Gtk from "gi://Gtk";

import { MODES } from "./constants.js";
import { buildWebView, loadWebView, teardownWebView } from "./WebView.js";
import * as instances from "./instances.js";
import { Settings } from "./util.js";
import * as favicon from "./favicon.js";

import { gettext as _ } from "gettext";
import { instanceDialog } from "./instanceDialog.js";

export function Tabs({
  state,
  builder,
  application,
  window,
  onNotification,
  deleteInstance,
  tab_overview,
}) {
  const tab_view = builder.get_object("tab_view");

  // C: Map<page, number> — monotonic time (µs) when each page was last active.
  const lastActive = new Map();
  // C: Map<instance, page> — survives hibernation since the page itself persists.
  const instancePage = new Map();
  // E1: callbacks notified after any hibernate or wake transition.
  const hibernationCallbacks = [];

  function notifyHibernationChanged() {
    for (const cb of hibernationCallbacks) {
      cb();
    }
  }

  function isHibernated(page) {
    const child = page?.child;
    return Boolean(
      child &&
        child._tangram_webview_slot &&
        child.get_visible_child_name() === "hibernated",
    );
  }

  function onSelectedTab() {
    const tab_page = tab_view.selected_page;
    if (!tab_page) {
      state.set({ webview: null });
      return;
    }
    const instance = instances.get(tab_page.child.instance_id);
    if (!instance) {
      state.set({ webview: null });
      return;
    }

    // C: record last-active timestamp for this page
    lastActive.set(tab_page, GLib.get_monotonic_time());

    // C: if this page was hibernated, wake it now.
    // The tab child is a Gtk.Stack; check if its visible child is the placeholder.
    if (isHibernated(tab_page)) {
      wakeWebView(tab_page, instance);
    }

    const webview = instance.webview;

    // A2: load the first time a page becomes selected
    if (webview) loadWebView(webview);

    state.set({ webview: webview || null });
  }

  // A1: single notify::selected-page handler — connected once, never inside addTab —
  // drives A2 lazy-load and sets live_thumbnail on the selected page only.
  const live_thumbnail_settings = new Settings({
    schema_id: "re.sonny.Tangram",
    path: "/re/sonny/Tangram/",
  });
  tab_view.connect("notify::selected-page", () => {
    onSelectedTab();

    const live = live_thumbnail_settings.get_boolean("live-thumbnail");
    const n = tab_view.get_n_pages();
    for (let i = 0; i < n; i++) {
      const page = tab_view.get_nth_page(i);
      page.live_thumbnail = page === tab_view.selected_page ? live : false;
    }
  });

  // C: hibernation settings — read once, re-read each timer tick
  const hibernation_settings = new Settings({
    schema_id: "re.sonny.Tangram",
    path: "/re/sonny/Tangram/",
  });

  // DEFECT 3: single function that wires up all three per-webview bindings.
  // Called from both addTab and wakeWebView so there is exactly one copy.
  function attachPageBindings(webview, tab_page, instance) {
    webview.connect("notify::is-playing-audio", () => {
      let icon = null;
      let tooltip = "";

      if (webview.is_playing_audio) {
        icon = Gio.Icon.new_for_string("audio-volume-high-symbolic");
        tooltip = _("Playing Audio");
      }

      tab_page.set_indicator_icon(icon);
      tab_page.set_indicator_tooltip(tooltip);
    });

    webview.bind_property(
      "favicon",
      tab_page,
      "icon",
      GObject.BindingFlags.SYNC_CREATE,
    );

    webview.bind_property(
      "is-loading",
      tab_page,
      "loading",
      GObject.BindingFlags.SYNC_CREATE,
    );

    const inst =
      instance ||
      (webview.instance_id ? instances.get(webview.instance_id) : null);
    if (inst) {
      const icon = favicon.load(inst);
      if (icon !== null && webview.favicon === null) {
        tab_page.icon = icon;
      }
    }
  }

  // C: build a lightweight placeholder widget for a hibernated page.
  // DEFECT 2: the placeholder is now a flat Gtk.Button so its clicked signal
  // can call tab_view.set_selected_page, waking the page on click.
  function buildPlaceholder(instance, tab_page) {
    const button = new Gtk.Button({
      has_frame: false,
      halign: Gtk.Align.CENTER,
      valign: Gtk.Align.CENTER,
    });

    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      halign: Gtk.Align.CENTER,
      valign: Gtk.Align.CENTER,
      spacing: 12,
    });

    const name_label = new Gtk.Label({
      label: instance.name,
      css_classes: ["title-1"],
    });

    const hint_label = new Gtk.Label({
      label: _("Hibernated — click to wake"),
      css_classes: ["dim-label"],
    });

    box.append(name_label);
    box.append(hint_label);
    button.set_child(box);

    // DEFECT 2: wire up click → wake
    button.connect("clicked", () => {
      tab_view.set_selected_page(tab_page);
    });

    // Keep markers on the button so the timer and close handler can read them
    button._tangram_hibernated = true;
    button.instance_id = instance.id;

    return button;
  }

  // C: hibernate a single page — teardown webview, replace child with placeholder
  function hibernatePage(tab_page, instance) {
    const webview = instance.webview;
    if (!webview) return; // already hibernated

    // Disconnect A5 handlers and release the web process
    teardownWebView(webview);

    const placeholder = buildPlaceholder(instance, tab_page);

    // The tab child is a Gtk.Stack added in addTab; switch its visible child
    // to the placeholder. Adw.TabView has no replace-child API, so the Stack
    // wrapper is the only way to swap content without closing and re-adding.
    const stack = tab_page.child;
    if (!stack || !stack._tangram_webview_slot) {
      // Fallback: page was not set up with a stack (should not happen)
      console.warn("hibernatePage: page has no stack, cannot hibernate");
      return;
    }

    stack.add_named(placeholder, "hibernated");
    stack.set_visible_child_name("hibernated");

    // DEFECT 1: remove the live webview from the stack so the last reference
    // is dropped and the WebKitWebProcess exits.
    if (webview && webview.get_parent() === stack) {
      stack.remove(webview);
    }

    // Null out the webview on the instance so callers know it's gone
    instance.webview = null;

    // Keep the tab metadata alive by preserving the page-to-instance mapping
    // (instancePage still holds instance → tab_page)

    notifyHibernationChanged();
  }

  // C: wake a hibernated page — rebuild webview, swap placeholder back
  function wakeWebView(tab_page, instance) {
    const stack = tab_page.child;
    if (!stack || !stack._tangram_webview_slot) return;
    instance ??= instances.get(stack.instance_id);
    if (!instance) return;

    // Build a new webview for this instance
    const webview = buildWebView({
      instance,
      window,
      onNotification,
      application,
    });
    instance.webview = webview;
    webview.mode = MODES.PERMANENT;
    webview.instance_id = instance.id;

    // Rebind live_thumbnail
    const live = live_thumbnail_settings.get_boolean("live-thumbnail");
    tab_page.live_thumbnail =
      tab_page === tab_view.selected_page ? live : false;

    // DEFECT 3: use shared helper instead of inline duplicates
    attachPageBindings(webview, tab_page, instance);

    // DEFECT 4: evict any stale "live" child before adding the new webview
    const stale = stack.get_child_by_name("live");
    if (stale && stale.get_parent() === stack) {
      stack.remove(stale);
    }

    // Add new webview to stack and show it
    stack.add_named(webview, "live");
    stack.set_visible_child_name("live");

    // Remove the old placeholder child
    const old_placeholder = stack.get_child_by_name("hibernated");
    if (old_placeholder && old_placeholder.get_parent() === stack) {
      stack.remove(old_placeholder);
    }

    // A2: load the url
    loadWebView(webview);

    notifyHibernationChanged();
  }

  // C: one global 60-second hibernation timer
  GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, 60, () => {
    if (!hibernation_settings.get_boolean("hibernation-enabled")) {
      return GLib.SOURCE_CONTINUE;
    }

    const timeout_minutes = hibernation_settings.get_uint("hibernation-timeout");
    if (timeout_minutes === 0) {
      return GLib.SOURCE_CONTINUE;
    }

    const timeout_us = timeout_minutes * 60 * 1_000_000; // minutes → microseconds
    const now = GLib.get_monotonic_time();
    const selected = tab_view.selected_page;
    const exempt = hibernation_settings.get_strv("hibernation-exempt");
    const n = tab_view.get_n_pages();

    for (let i = 0; i < n; i++) {
      const page = tab_view.get_nth_page(i);

      // H: skip exempt instances
      if (page.child && exempt.includes(page.child.instance_id)) continue;

      // Never hibernate the selected page
      if (page === selected) continue;

      // Skip already-hibernated pages
      const child = page.child;
      if (!child || child._tangram_hibernated) continue;

      // Skip pages whose stack shows a hibernated child
      if (child._tangram_webview_slot) {
        const visible = child.get_visible_child_name();
        if (visible === "hibernated") continue;
      }

      const instance = instances.get(child.instance_id);
      if (!instance || !instance.webview) continue;

      // Skip audio-playing tabs
      if (instance.webview.is_playing_audio) continue;

      // Skip tabs whose webview is still loading
      if (instance.webview.is_loading) continue;

      // Check last-active time
      const last = lastActive.get(page);
      if (last === undefined) continue; // no timestamp yet — skip
      if (now - last < timeout_us) continue;

      hibernatePage(page, instance);
    }

    return GLib.SOURCE_CONTINUE;
  });

  // H: wake any newly exempt page that is currently hibernated
  hibernation_settings.connect("changed::hibernation-exempt", () => {
    const exempt = hibernation_settings.get_strv("hibernation-exempt");
    const n = tab_view.get_n_pages();
    for (let i = 0; i < n; i++) {
      const page = tab_view.get_nth_page(i);
      if (page.child && exempt.includes(page.child.instance_id) && isHibernated(page)) {
        wakeWebView(page);
      }
    }
  });

  function selectTab(instance) {
    const page = instancePage.get(instance);
    if (page) {
      tab_view.set_selected_page(page);
    } else if (instance.webview) {
      tab_view.set_selected_page(tab_view.get_page(instance.webview));
    }
  }

  tab_view.connect("close-page", (_self, tab_page) => {
    tab_view.close_page_finish(tab_page, true);

    tab_overview.set_open(true);

    const child = tab_page.child;
    // child may be a Stack or a placeholder; get instance_id from whichever is visible
    const instance_id = child.instance_id ||
      (child._tangram_webview_slot && child.get_visible_child() && child.get_visible_child().instance_id);
    const instance = instances.get(instance_id);
    if (instance) {
      // Teardown webview if still live
      if (instance.webview) {
        teardownWebView(instance.webview);
      }
      instancePage.delete(instance);
      lastActive.delete(tab_page);
      instances.destroy(instance);
    }

    return Gdk.EVENT_STOP;
  });

  tab_view.connect("page-reordered", () => {
    const ids = [];
    const n = tab_view.get_n_pages();
    for (let i = 0; i < n; i++) {
      const page = tab_view.get_nth_page(i);
      const child = page.child;
      if (!child || !child.instance_id) continue;
      ids.push(child.instance_id);
    }
    instances.setOrder(live_thumbnail_settings, ids);
  });

  function forceHibernate(page) {
    if (!page) return false;
    if (page === tab_view.selected_page) return false;
    if (isHibernated(page)) return false;

    const child = page.child;
    if (!child || !child._tangram_webview_slot) return false;

    const instance = instances.get(child.instance_id);
    if (!instance || !instance.webview) return false;
    if (instance.webview.is_playing_audio) return false;

    hibernatePage(page, instance);
    return true;
  }

  function onHibernationChanged(cb) {
    hibernationCallbacks.push(cb);
  }

  return {
    isHibernated,
    forceHibernate,
    onHibernationChanged,
    addTab(instance) {
      const webview = buildWebView({
        instance,
        window,
        onNotification,
        application,
      });
      instance.webview = webview;
      webview.mode = MODES.PERMANENT;
      webview.instance_id = instance.id;

      // C: wrap in a Gtk.Stack so we can swap between live webview and placeholder
      const stack = new Gtk.Stack();
      stack._tangram_webview_slot = true;
      stack.instance_id = instance.id;
      stack.add_named(webview, "live");
      stack.set_visible_child_name("live");

      const tab_page = tab_view.append(stack);

      // C: record initial last-active time and page reference
      lastActive.set(tab_page, GLib.get_monotonic_time());
      instancePage.set(instance, tab_page);

      // DEFECT 3: use shared helper instead of inline duplicates
      attachPageBindings(webview, tab_page, instance);

      instance.bind("name", tab_page, "title", Gio.SettingsBindFlags.GET);
    },
    removeTab(instance) {
      const page = instancePage.get(instance);
      if (page) {
        tab_view.close_page(page);
      } else if (instance.webview) {
        tab_view.close_page(tab_view.get_page(instance.webview));
      }
    },
    selectTab,
    editTab(instance, change_view) {
      selectTab(instance, change_view);
      instanceDialog({
        window,
        instance,
        onDeleteInstance: deleteInstance,
      });
    },
  };
}
