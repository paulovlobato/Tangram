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
  let held = false;

  function holdApplication() {
    if (!held) {
      application.hold();
      held = true;
    }
  }

  function releaseApplication() {
    if (held) {
      held = false;
      application.release();
    }
  }

  function ensureWindow() {
    if (!window) {
      window = Window({
        application,
        state,
      });
      window.connect("close-request", () => {
        if (tray && tray.available) {
          window.hide();
          holdApplication();
          return true;
        }
        releaseApplication();
        return false;
      });
      window.connect("destroy", () => {
        window = null;
      });
    }
    return window;
  }

  function presentWindow() {
    ensureWindow();
    window.set_visible(true);
    window.present();
  }

  function quitApplication() {
    releaseApplication();
    application.quit();
  }

  function destroyTray() {
    if (tray) {
      tray.destroy();
      tray = null;
    }
    releaseApplication();
  }

  function syncTray() {
    if (settings.get_boolean("tray-icon")) {
      if (!tray) {
        tray = Tray({
          application,
          onActivate: presentWindow,
          onShow: presentWindow,
          onQuit: quitApplication,
          settings,
        });
      }
    } else {
      destroyTray();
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

  application.connect("shutdown", destroyTray);

  return application;
}
