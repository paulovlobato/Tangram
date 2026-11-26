import Gio from "gi://Gio";
import GLib from "gi://GLib";

const SNI_PATH = "/StatusNotifierItem";
const SNI_INTERFACE = "org.kde.StatusNotifierItem";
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
  ItemIsMenu: GLib.Variant.new_boolean(false),
  WindowId: GLib.Variant.new_uint32(0),
};

export function Tray({ application, onActivate, settings }) {
  void settings;

  let bus = null;
  try {
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
  } catch {
    return {
      destroy() {},
    };
  }

  if (!bus) {
    return {
      destroy() {},
    };
  }

  const sni_info = Gio.DBusNodeInfo.new_for_xml(SNI_XML);
  const properties_info = Gio.DBusNodeInfo.new_for_xml(PROPERTIES_XML);

  let sni_id = 0;
  let properties_id = 0;
  let owner_id = 0;
  let shutdown_id = 0;
  let destroyed = false;

  function destroy() {
    if (destroyed) return;
    destroyed = true;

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
              } catch {
                // StatusNotifierWatcher missing or unavailable; degrade silently
              }
            },
          );
        } catch {
          // StatusNotifierWatcher unavailable; degrade silently
        }
      },
      null,
    );
  } catch {
    destroy();
    return {
      destroy() {},
    };
  }

  if (application) {
    shutdown_id = application.connect("shutdown", destroy);
  }

  return {
    destroy,
  };
}
