import Gio from "gi://Gio";
import GLib from "gi://GLib";

const SNI_PATH = "/StatusNotifierItem";
const SNI_INTERFACE = "org.kde.StatusNotifierItem";
const MENU_PATH = "/MenuBar";
const MENU_INTERFACE = "com.canonical.dbusmenu";
const PROPERTIES_INTERFACE = "org.freedesktop.DBus.Properties";
const WATCHER_NAME = "org.kde.StatusNotifierWatcher";
const WATCHER_PATH = "/StatusNotifierWatcher";
const WATCHER_INTERFACE = "org.kde.StatusNotifierWatcher";

const SNI_XML = `
<node>
  <interface name="org.kde.StatusNotifierItem">
    <property name="Id" type="s" access="read" />
    <property name="Category" type="s" access="read" />
    <property name="Title" type="s" access="read" />
    <property name="IconName" type="s" access="read" />
    <property name="Status" type="s" access="read" />
    <property name="ItemIsMenu" type="b" access="read" />
    <property name="Menu" type="o" access="read" />
    <property name="WindowId" type="u" access="read" />
    <method name="Activate">
      <arg type="i" name="x" direction="in" />
      <arg type="i" name="y" direction="in" />
    </method>
    <method name="SecondaryActivate">
      <arg type="i" name="x" direction="in" />
      <arg type="i" name="y" direction="in" />
    </method>
    <method name="ContextMenu">
      <arg type="i" name="x" direction="in" />
      <arg type="i" name="y" direction="in" />
    </method>
  </interface>
</node>
`;

const MENU_XML = `
<node>
  <interface name="com.canonical.dbusmenu">
    <property name="Version" type="u" access="read" />
    <property name="TextDirection" type="s" access="read" />
    <property name="Status" type="s" access="read" />
    <method name="GetLayout">
      <arg type="i" name="parentId" direction="in" />
      <arg type="i" name="recursionDepth" direction="in" />
      <arg type="as" name="propertyNames" direction="in" />
      <arg type="u" name="revision" direction="out" />
      <arg type="(ia{sv}av)" name="layout" direction="out" />
    </method>
    <method name="GetGroupProperties">
      <arg type="ai" name="ids" direction="in" />
      <arg type="as" name="propertyNames" direction="in" />
      <arg type="a(ia{sv})" name="properties" direction="out" />
    </method>
    <method name="Event">
      <arg type="i" name="id" direction="in" />
      <arg type="s" name="eventId" direction="in" />
      <arg type="v" name="data" direction="in" />
      <arg type="u" name="timestamp" direction="in" />
    </method>
    <method name="AboutToShow">
      <arg type="i" name="id" direction="in" />
      <arg type="b" name="needUpdate" direction="out" />
    </method>
    <signal name="LayoutUpdated">
      <arg type="u" name="revision" />
      <arg type="i" name="parentId" />
    </signal>
  </interface>
</node>
`;

const PROPERTIES_XML = `
<node>
  <interface name="org.freedesktop.DBus.Properties">
    <method name="Get">
      <arg type="s" name="interface_name" direction="in" />
      <arg type="s" name="property_name" direction="in" />
      <arg type="v" name="value" direction="out" />
    </method>
    <method name="GetAll">
      <arg type="s" name="interface_name" direction="in" />
      <arg type="a{sv}" name="properties" direction="out" />
    </method>
  </interface>
</node>
`;

const PROPERTIES = {
  Id: GLib.Variant.new_string("Tangram"),
  Category: GLib.Variant.new_string("ApplicationStatus"),
  Title: GLib.Variant.new_string("Tangram"),
  IconName: GLib.Variant.new_string("re.sonny.Tangram"),
  Status: GLib.Variant.new_string("Active"),
  ItemIsMenu: GLib.Variant.new_boolean(true),
  Menu: GLib.Variant.new_object_path(MENU_PATH),
  WindowId: GLib.Variant.new_uint32(0),
};

const MENU_PROPERTIES = {
  Version: GLib.Variant.new_uint32(3),
  TextDirection: GLib.Variant.new_string("ltr"),
  Status: GLib.Variant.new_string("normal"),
};

const MENU_ITEMS = {
  1: {
    "children-display": GLib.Variant.new_string("submenu"),
  },
  2: {
    label: GLib.Variant.new_string("Show Tangram"),
    enabled: GLib.Variant.new_boolean(true),
    visible: GLib.Variant.new_boolean(true),
  },
  3: {
    label: GLib.Variant.new_string("Quit"),
    enabled: GLib.Variant.new_boolean(true),
    visible: GLib.Variant.new_boolean(true),
  },
};

function getMenuProperties(id, property_names) {
  const item_props = MENU_ITEMS[id];
  if (!item_props) return {};
  if (!property_names || property_names.length === 0) {
    return item_props;
  }
  const filtered = {};
  for (const name of property_names) {
    if (Object.hasOwn(item_props, name)) {
      filtered[name] = item_props[name];
    }
  }
  return filtered;
}

export function Tray({ application, onActivate, onShow, onQuit, settings }) {
  void settings;

  let bus = null;
  try {
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
  } catch {
    return {
      available: false,
      destroy() {},
    };
  }

  if (!bus) {
    return {
      available: false,
      destroy() {},
    };
  }

  const sni_info = Gio.DBusNodeInfo.new_for_xml(SNI_XML);
  const menu_info = Gio.DBusNodeInfo.new_for_xml(MENU_XML);
  const properties_info = Gio.DBusNodeInfo.new_for_xml(PROPERTIES_XML);

  let sni_id = 0;
  let menu_id = 0;
  let properties_id = 0;
  let owner_id = 0;
  let shutdown_id = 0;
  let destroyed = false;
  let available = false;

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    available = false;

    if (shutdown_id && application) {
      application.disconnect(shutdown_id);
      shutdown_id = 0;
    }

    if (sni_id) {
      try {
        bus.unregister_object(sni_id);
      } catch {
        // Ignore cleanup errors on shutdown
      }
      sni_id = 0;
    }

    if (menu_id) {
      try {
        bus.unregister_object(menu_id);
      } catch {
        // Ignore cleanup errors on shutdown
      }
      menu_id = 0;
    }

    if (properties_id) {
      try {
        bus.unregister_object(properties_id);
      } catch {
        // Ignore cleanup errors on shutdown
      }
      properties_id = 0;
    }

    if (owner_id) {
      try {
        Gio.bus_unown_name(owner_id);
      } catch {
        // Ignore cleanup errors on shutdown
      }
      owner_id = 0;
    }
  }

  try {
    sni_id = bus.register_object(
      SNI_PATH,
      sni_info.lookup_interface(SNI_INTERFACE),
      (
        _connection,
        _sender,
        _object_path,
        _interface_name,
        method_name,
        _parameters,
        invocation,
      ) => {
        if (method_name === "Activate" || method_name === "SecondaryActivate") {
          onActivate?.();
          invocation.return_value(null);
        } else if (method_name === "ContextMenu") {
          invocation.return_value(null);
        } else {
          invocation.return_dbus_error(
            "org.freedesktop.DBus.Error.UnknownMethod",
            `Unknown method ${method_name}`,
          );
        }
      },
      (_connection, _sender, _object_path, _interface_name, property_name) => {
        return Object.hasOwn(PROPERTIES, property_name)
          ? PROPERTIES[property_name]
          : null;
      },
      null,
    );

    menu_id = bus.register_object(
      MENU_PATH,
      menu_info.lookup_interface(MENU_INTERFACE),
      (
        _connection,
        _sender,
        _object_path,
        _interface_name,
        method_name,
        parameters,
        invocation,
      ) => {
        if (method_name === "GetLayout") {
          const [parent_id, recursion_depth, property_names] =
            parameters.deepUnpack();
          const target_id = parent_id === 0 ? 1 : parent_id;
          if (target_id === 1) {
            const children =
              recursion_depth === 0
                ? []
                : [2, 3].map(
                    (id) =>
                      new GLib.Variant("(ia{sv}av)", [
                        id,
                        getMenuProperties(id, property_names),
                        [],
                      ]),
                  );
            invocation.return_value(
              new GLib.Variant("(u(ia{sv}av))", [
                1,
                [1, getMenuProperties(1, property_names), children],
              ]),
            );
          } else if (target_id === 2 || target_id === 3) {
            invocation.return_value(
              new GLib.Variant("(u(ia{sv}av))", [
                1,
                [target_id, getMenuProperties(target_id, property_names), []],
              ]),
            );
          } else {
            invocation.return_dbus_error(
              "org.freedesktop.DBus.Error.InvalidArgs",
              `Unknown menu item ${parent_id}`,
            );
          }
        } else if (method_name === "GetGroupProperties") {
          const [ids, property_names] = parameters.deepUnpack();
          const items = ids
            .filter((id) => Object.hasOwn(MENU_ITEMS, id))
            .map((id) => [id, getMenuProperties(id, property_names)]);
          invocation.return_value(new GLib.Variant("(a(ia{sv}))", [items]));
        } else if (method_name === "Event") {
          const [id, event_id] = parameters.deepUnpack();
          invocation.return_value(null);
          if (event_id === "clicked") {
            if (id === 2) {
              onShow?.();
            } else if (id === 3) {
              onQuit?.();
            }
          }
        } else if (method_name === "AboutToShow") {
          invocation.return_value(new GLib.Variant("(b)", [false]));
        } else {
          invocation.return_dbus_error(
            "org.freedesktop.DBus.Error.UnknownMethod",
            `Unknown method ${method_name}`,
          );
        }
      },
      (_connection, _sender, _object_path, _interface_name, property_name) => {
        return Object.hasOwn(MENU_PROPERTIES, property_name)
          ? MENU_PROPERTIES[property_name]
          : null;
      },
      null,
    );

    properties_id = bus.register_object(
      SNI_PATH,
      properties_info.lookup_interface(PROPERTIES_INTERFACE),
      (
        _connection,
        _sender,
        _object_path,
        _interface_name,
        method_name,
        parameters,
        invocation,
      ) => {
        if (method_name === "Get") {
          const [interface_name, property_name] = parameters.deepUnpack();
          if (
            interface_name === SNI_INTERFACE &&
            Object.hasOwn(PROPERTIES, property_name)
          ) {
            invocation.return_value(
              GLib.Variant.new_tuple([
                GLib.Variant.new_variant(PROPERTIES[property_name]),
              ]),
            );
          } else {
            invocation.return_dbus_error(
              "org.freedesktop.DBus.Error.InvalidArgs",
              `Unknown property ${interface_name}.${property_name}`,
            );
          }
        } else if (method_name === "GetAll") {
          const [interface_name] = parameters.deepUnpack();
          const values =
            interface_name === SNI_INTERFACE || interface_name === ""
              ? PROPERTIES
              : {};
          invocation.return_value(new GLib.Variant("(a{sv})", [values]));
        } else {
          invocation.return_dbus_error(
            "org.freedesktop.DBus.Error.UnknownMethod",
            `Unknown method ${method_name}`,
          );
        }
      },
      null,
      null,
    );
  } catch {
    destroy();
    return {
      available: false,
      destroy() {},
    };
  }

  const pid = new Gio.Credentials().get_unix_pid();
  const bus_name = `${SNI_INTERFACE}-${pid}-1`;

  try {
    owner_id = Gio.bus_own_name_on_connection(
      bus,
      bus_name,
      Gio.BusNameOwnerFlags.NONE,
      () => {
        if (destroyed) return;
        try {
          bus.call(
            WATCHER_NAME,
            WATCHER_PATH,
            WATCHER_INTERFACE,
            "RegisterStatusNotifierItem",
            new GLib.Variant("(s)", [bus_name]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (connection, res) => {
              try {
                connection.call_finish(res);
                if (!destroyed) {
                  available = true;
                }
              } catch {
                available = false;
                // StatusNotifierWatcher missing or unavailable; degrade silently
              }
            },
          );
        } catch {
          available = false;
          // StatusNotifierWatcher unavailable; degrade silently
        }
      },
      () => {
        available = false;
      },
    );
  } catch {
    destroy();
    return {
      available: false,
      destroy() {},
    };
  }

  if (application) {
    shutdown_id = application.connect("shutdown", destroy);
  }

  return {
    get available() {
      return available;
    },
    destroy,
  };
}
