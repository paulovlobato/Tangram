import Gtk from "gi://Gtk";
import Gio from "gi://Gio";

import InterfacePreferences from "./preferences.blp";

const TIMEOUT_MINUTES = [5, 15, 30, 60, 120];
const DEFAULT_TIMEOUT_INDEX = TIMEOUT_MINUTES.indexOf(30);

export function Preferences({ application, settings }) {
  const builder = Gtk.Builder.new_from_resource(InterfacePreferences);
  const preferences_dialog = builder.get_object("preferences_dialog");

  const switch_rows = [
    ["sidebar", "row_sidebar"],
    ["tabs-bar", "row_tabs_bar"],
    ["tray-icon", "row_tray_icon"],
    ["live-thumbnail", "row_live_thumbnail"],
    ["hibernation-enabled", "row_hibernation_enabled"],
  ];

  for (const [key, object_id] of switch_rows) {
    const row = builder.get_object(object_id);
    settings.bind(key, row, "active", Gio.SettingsBindFlags.DEFAULT);
  }

  const row_hibernation_timeout = builder.get_object(
    "row_hibernation_timeout",
  );
  const current_timeout = settings.get_uint("hibernation-timeout");
  const selected_index = TIMEOUT_MINUTES.indexOf(current_timeout);
  row_hibernation_timeout.selected =
    selected_index !== -1 ? selected_index : DEFAULT_TIMEOUT_INDEX;

  row_hibernation_timeout.connect("notify::selected", () => {
    const minutes = TIMEOUT_MINUTES[row_hibernation_timeout.selected];
    if (minutes !== undefined) {
      settings.set_uint("hibernation-timeout", minutes);
    }
  });

  settings.bind(
    "hibernation-enabled",
    row_hibernation_timeout,
    "sensitive",
    Gio.SettingsBindFlags.GET,
  );

  return {
    present() {
      const active_window = application.get_active_window();
      if (active_window) {
        preferences_dialog.present(active_window);
      } else {
        preferences_dialog.present();
      }
    },
  };
}
