import Gtk from "gi://Gtk";
import GObject from "gi://GObject";
import Gio from "gi://Gio";

export function ViewSidebar({ builder, tab_view, onNewTab, settings }) {

  const view_sidebar = builder.get_object("view_sidebar");
  const sidebar_list = builder.get_object("sidebar_list");
  const sidebar_add = builder.get_object("sidebar_add");

  sidebar_add.connect("clicked", onNewTab);

  // Map from Adw.TabPage -> Gtk.ListBoxRow
  const page_to_row = new Map();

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

    row.set_child(image);
    return row;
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

  tab_view.connect("notify::selected-page", () => {
    updateSelection();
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
