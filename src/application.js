import Adw from "gi://Adw";

import Window from "./window.js";
import state from "./state.js";
import { Settings } from "./util.js";
import { Tray } from "./tray.js";

import "./style.css";

export default function Application() {
  const application = new Adw.Application({
    application_id: "re.sonny.Tangram",
  });

  const settings = new Settings({
    schema_id: "re.sonny.Tangram",
    path: "/re/sonny/Tangram/",
  });

  let window;
  let tray = null;
  let tray_initialized = false;

  function presentWindow() {
    if (!window) {
      window = Window({
        application,
        state,
      });
    }
    window.present();
  }

  function syncTray() {
    if (settings.get_boolean("tray-icon")) {
      if (!tray) {
        tray = Tray({
          application,
          onActivate: presentWindow,
          settings,
        });
      }
    } else if (tray) {
      tray.destroy();
      tray = null;
    }
  }

  application.connect("activate", () => {
    presentWindow();
    if (!tray_initialized) {
      tray_initialized = true;
      syncTray();
      settings.connect("changed::tray-icon", syncTray);
    }
  });

  application.connect("shutdown", () => {
    tray?.destroy();
    tray = null;
  });

  return application;
}
