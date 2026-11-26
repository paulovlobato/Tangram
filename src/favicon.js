import GLib from "gi://GLib";
import Gdk from "gi://Gdk";

const lastSaved = new Map();

export function cachePath(instance) {
  return GLib.build_filenamev([instance.data_dir, "favicon.png"]);
}

export function load(instance) {
  try {
    const path = cachePath(instance);
    return Gdk.Texture.new_from_filename(path);
  } catch {
    return null;
  }
}

export function save(instance, texture) {
  if (!texture) {
    return;
  }

  const now = GLib.get_monotonic_time();
  const last = lastSaved.get(instance.id);
  if (last !== undefined && now - last < 60 * 1_000_000) {
    return;
  }

  try {
    const path = cachePath(instance);
    texture.save_to_png(path, -1, -1);
    lastSaved.set(instance.id, now);
  } catch {}
}
