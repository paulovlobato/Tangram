import Gtk from "gi://Gtk";
import Gdk from "gi://Gdk";
import GObject from "gi://GObject";
import Gio from "gi://Gio";
import { gettext as _ } from "gettext";

export function ViewSidebar({
  builder,
  tab_view,
  onNewTab,
  settings,
  isHibernated,
  forceHibernate,
  onHibernationChanged,
}) {

  const view_sidebar = builder.get_object("view_sidebar");
  const sidebar_list = builder.get_object("sidebar_list");
  const sidebar_add = builder.get_object("sidebar_add");

  sidebar_add.connect("clicked", onNewTab);

  // Map from Adw.TabPage -> Gtk.ListBoxRow
  const page_to_row = new Map();

  function isPlayingAudio(page) {
    const child = page.child;
    if (!child || !child._tangram_webview_slot) return false;
    const webview = child.get_child_by_name("live");
    return Boolean(webview?.is_playing_audio);
  }

  function showPopover(row, page) {
    const hibernated = Boolean(isHibernated?.(page));
    const selected = page === tab_view.selected_page;
    const playing_audio = isPlayingAudio(page);

    const popover = new Gtk.Popover({
      position: Gtk.PositionType.RIGHT,
    });
    popover.set_parent(row);
    popover.connect("closed", () => {
      if (popover.get_parent()) {
        popover.unparent();
      }
    });

    const box = new Gtk.Box({
      orientation: Gtk.Orientation.VERTICAL,
      spacing: 4,
    });

    const instance_id = page.child?.instance_id;
    const never_hibernate = new Gtk.CheckButton({
      label: _("Never hibernate"),
      active: Boolean(
        instance_id &&
          settings.get_strv("hibernation-exempt").includes(instance_id),
      ),
    });
    never_hibernate.connect("toggled", () => {
      if (!instance_id) {
        popover.popdown();
        return;
      }
      let exempt = settings.get_strv("hibernation-exempt");
      if (never_hibernate.active) {
        if (!exempt.includes(instance_id)) {
          exempt = [...exempt, instance_id];
        }
      } else {
        exempt = exempt.filter((id) => id !== instance_id);
      }
      settings.set_strv("hibernation-exempt", exempt);
      popover.popdown();
    });

    const hibernate_button = new Gtk.Button({
      label: _("Hibernate now"),
      has_frame: false,
      sensitive: !hibernated && !selected && !playing_audio,
    });
    hibernate_button.connect("clicked", () => {
      popover.popdown();
      forceHibernate?.(page);
    });

    const wake_button = new Gtk.Button({
      label: _("Wake"),
      has_frame: false,
      sensitive: hibernated,
    });
    wake_button.connect("clicked", () => {
      popover.popdown();
      tab_view.set_selected_page(page);
    });

    box.append(never_hibernate);
    box.append(hibernate_button);
    box.append(wake_button);
    popover.set_child(box);
    popover.popup();
  }

  function buildRow(page) {
    const row = new Gtk.ListBoxRow({
      height_request: 56,
    });
    row._page = page;

    const image = new Gtk.Image({
      pixel_size: 24,
    });

    page.bind_property(
      "icon",
      image,
      "gicon",
      GObject.BindingFlags.SYNC_CREATE,
    );

    page.bind_property(
      "title",
      row,
      "tooltip-text",
      GObject.BindingFlags.SYNC_CREATE,
    );

    const dot = new Gtk.Box({
      halign: Gtk.Align.END,
      valign: Gtk.Align.END,
      css_classes: ["tangram-dot"],
      visible: Boolean(isHibernated?.(page)),
    });
    row._dot = dot;

    const overlay = new Gtk.Overlay({
      child: image,
    });
    overlay.add_overlay(dot);

    const gesture = new Gtk.GestureClick({
      button: Gdk.BUTTON_SECONDARY,
    });
    gesture.connect("pressed", () => {
      showPopover(row, page);
    });
    row.add_controller(gesture);

    const drag_source = new Gtk.DragSource({
      actions: Gdk.DragAction.MOVE,
    });
    drag_source.connect("prepare", () => {
      const value = new GObject.Value();
      value.init(page.constructor.$gtype);
      value.set_object(page);
      return Gdk.ContentProvider.new_for_value(value);
    });
    row.add_controller(drag_source);

    function clearDropClasses() {
      row.remove_css_class("drop-above");
      row.remove_css_class("drop-below");
    }

    function updateDropIndicator(y) {
      const bottom = y >= row.get_height() / 2;
      row.add_css_class(bottom ? "drop-below" : "drop-above");
      row.remove_css_class(bottom ? "drop-above" : "drop-below");
      return Gdk.DragAction.MOVE;
    }

    const drop_target = new Gtk.DropTarget({
      actions: Gdk.DragAction.MOVE,
    });
    drop_target.set_gtypes([page.constructor.$gtype]);
    drop_target.connect("enter", (_target, _x, y) => updateDropIndicator(y));
    drop_target.connect("motion", (_target, _x, y) => updateDropIndicator(y));
    drop_target.connect("leave", clearDropClasses);
    drop_target.connect("drop", (_target, dragged_page, _x, y) => {
      clearDropClasses();
      if (!dragged_page || dragged_page === page) {
        return false;
      }
      const dragged_position = tab_view.get_page_position(dragged_page);
      const hovered_position = tab_view.get_page_position(page);
      let target_index = hovered_position + (y >= row.get_height() / 2 ? 1 : 0);
      if (dragged_position < target_index) {
        target_index -= 1;
      }
      tab_view.reorder_page(dragged_page, target_index);
      return true;
    });
    row.add_controller(drop_target);

    row.set_child(overlay);
    return row;
  }

  function refreshDots() {
    for (const [page, row] of page_to_row) {
      if (row._dot) {
        row._dot.visible = Boolean(isHibernated?.(page));
      }
    }
  }

  function syncRows() {
    // Rebuild the list from scratch on each structural change.
    // For v0 with small tab counts this is fine.
    for (const [, row] of page_to_row) {
      sidebar_list.remove(row);
    }
    page_to_row.clear();

    const n = tab_view.get_n_pages();
    for (let i = 0; i < n; i++) {
      const page = tab_view.get_nth_page(i);
      const row = buildRow(page);
      page_to_row.set(page, row);
      sidebar_list.append(row);
    }

    updateSelection();
    refreshDots();
  }

  function updateSelection() {
    const selected = tab_view.selected_page;
    for (const [page, row] of page_to_row) {
      if (page === selected) {
        sidebar_list.select_row(row);
      }
    }
  }

  // Two-way sync: tab_view → sidebar highlight
  tab_view.connect("page-attached", () => {
    syncRows();
  });

  tab_view.connect("page-detached", () => {
    syncRows();
  });

  tab_view.connect("page-reordered", () => {
    syncRows();
  });

  tab_view.connect("notify::selected-page", () => {
    updateSelection();
    refreshDots();
  });

  onHibernationChanged?.(() => {
    refreshDots();
  });

  // Two-way sync: sidebar click → tab_view selection
  sidebar_list.connect("row-activated", (_self, row) => {
    if (row._page) {
      tab_view.set_selected_page(row._page);
    }
  });

  // Visibility follows the "sidebar" gsettings key
  settings.bind("sidebar", view_sidebar, "visible", Gio.SettingsBindFlags.GET);

  // Initial population
  syncRows();

  return {
    root: view_sidebar,
    sync: syncRows,
  };
}
