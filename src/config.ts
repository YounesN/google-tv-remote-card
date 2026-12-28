import { APP_LOGOS } from "./app-logos";
import { APPS, BUTTONS, DEFAULT_APPS, MEDIA_BUTTONS, type KeyboardMode } from "./presets";
import type { AppRef, ButtonRef, DeviceConfig, DpadCorner, DpadStyle, RowConfig, GoogleTvRemoteCardConfig } from "./types";

export interface ResolvedButton {
  key: string;
  icon: string;
  name: string;
  command?: string;
  service?: string;
  data?: Record<string, unknown>;
  /** Name of a built-in button whose custom action should run. */
  builtin?: string;
  /** Opens the keyboard panel in this mode instead of sending anything. */
  keyboard?: KeyboardMode;
  /** Switches the D-pad between clickpad and gesture modes locally. */
  dpadToggle?: boolean;
  /** Holding the button repeats the tap action. */
  repeat?: boolean;
  /** What holding the button does, when it doesn't repeat. */
  hold?: HoldAction;
}

/**
 * A long press: `press` holds `command` down on the TV (Android TV long press),
 * `command` sends a different key, `service` calls a Home Assistant service.
 */
export type HoldAction =
  | { type: "press"; command: string }
  | { type: "command"; command: string }
  | { type: "service"; service: string; data?: Record<string, unknown> };

const SERVICE_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;

export interface ResolvedApp {
  name: string;
  activity: string;
  color: string;
  text_color?: string;
  icon?: string;
  /** SVG path (24x24) of a built-in app's logo. */
  logo?: string;
  /** Short text shown when there's no logo or icon. */
  badge?: string;
}

export type ResolvedRow =
  | { type: "buttons"; buttons: ResolvedButton[] }
  | { type: "dpad"; style: DpadStyle; toggle: boolean; corners: Partial<Record<DpadCorner, ResolvedButton>> }
  | { type: "volume_slider" }
  | { type: "volume_buttons" }
  | { type: "apps"; apps: ResolvedApp[]; center: boolean };

export const DEFAULT_ROWS: RowConfig[] = [
  ["power", "source", "home", "back"],
  "dpad",
  { volume: "buttons" },
  "media",
  { apps: DEFAULT_APPS },
];

/** Resolves a built-in button by name. */
export function builtinButton(key: string): ResolvedButton {
  const def = BUTTONS[key];
  if (!def) {
    throw new Error(`Unknown button "${key}". Valid buttons: ${Object.keys(BUTTONS).join(", ")}`);
  }
  let hold: HoldAction | undefined;
  if (def.hold_command) hold = { type: "press", command: def.hold_command };
  else if (def.command && !def.repeat) hold = { type: "press", command: def.command };
  return {
    key,
    icon: def.icon,
    name: def.name,
    command: def.command,
    builtin: def.action ? key : undefined,
    keyboard: def.keyboard,
    dpadToggle: def.dpadToggle,
    repeat: def.repeat,
    hold,
  };
}

function resolveButton(ref: ButtonRef, index: number): ResolvedButton {
  if (typeof ref === "string") return builtinButton(ref);
  if (!ref || typeof ref !== "object" || (!ref.command && !ref.service)) {
    throw new Error("A custom button needs either `command` (an Android TV key) or `service`.");
  }
  if (ref.service && !SERVICE_RE.test(ref.service)) {
    throw new Error(`Invalid service "${ref.service}". Use the form domain.service, e.g. script.turn_on.`);
  }
  if (ref.hold_service && !SERVICE_RE.test(ref.hold_service)) {
    throw new Error(`Invalid hold_service "${ref.hold_service}". Use the form domain.service, e.g. script.turn_on.`);
  }
  if (ref.repeat && (ref.hold_command || ref.hold_service)) {
    throw new Error("A button can't use both `repeat` and `hold_command`/`hold_service`.");
  }
  let hold: HoldAction | undefined;
  if (ref.repeat) {
    // Repeating replaces the long press.
  } else if (ref.hold_service) hold = { type: "service", service: ref.hold_service, data: ref.hold_data };
  else if (ref.hold_command) hold = { type: "command", command: ref.hold_command };
  else if (ref.command && !ref.service) hold = { type: "press", command: ref.command };
  return {
    key: `custom-${index}`,
    icon: ref.icon ?? "mdi:gesture-tap-button",
    name: ref.name ?? ref.command ?? ref.service ?? "Button",
    command: ref.command,
    service: ref.service,
    data: ref.data,
    repeat: !!ref.repeat,
    hold,
  };
}

function resolveApp(ref: AppRef): ResolvedApp {
  if (typeof ref === "string") {
    const def = APPS[ref];
    if (!def) {
      throw new Error(`Unknown app "${ref}". Valid apps: ${Object.keys(APPS).join(", ")}. Or define one with name and activity.`);
    }
    return { ...def, logo: APP_LOGOS[ref] };
  }
  if (!ref || typeof ref !== "object" || !ref.name || !ref.activity) {
    throw new Error("A custom app needs `name` and `activity` (package name or deep link).");
  }
  return { name: ref.name, activity: ref.activity, color: ref.color ?? "var(--primary-color)", text_color: ref.text_color, icon: ref.icon, badge: ref.name.trim().charAt(0).toUpperCase() };
}

const buttonRow = (refs: ButtonRef[]): ResolvedRow => {
  if (!refs.length) throw new Error("A button row can't be empty.");
  return { type: "buttons", buttons: refs.map(resolveButton) };
};

/** Reads an on/off row option that defaults to on. */
function flag(value: unknown, name: string): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "boolean") throw new Error(`${name} must be true or false, got ${JSON.stringify(value)}.`);
  return value;
}

export const DPAD_CORNERS: DpadCorner[] = ["top_left", "top_right", "bottom_left", "bottom_right"];
export const DPAD_STYLES: DpadStyle[] = ["clickpad", "gesture"];

/** Corner buttons when none are set: none. Users add the ones they want. */
export const DEFAULT_DPAD_CORNERS: Partial<Record<DpadCorner, string>> = {};

function resolveDpad(value: unknown): ResolvedRow {
  if (value === true || value === null || value === undefined) {
    value = DEFAULT_DPAD_CORNERS;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`dpad must be true, or a style and corner buttons (top_left, top_right, bottom_left, bottom_right), got ${JSON.stringify(value)}.`);
  }
  const { style = "clickpad", toggle = false, ...rest } = value as Record<string, unknown>;
  if (!DPAD_STYLES.includes(style as DpadStyle)) {
    throw new Error(`dpad style must be ${DPAD_STYLES.map((s) => `"${s}"`).join(" or ")}, got ${JSON.stringify(style)}.`);
  }
  if (typeof toggle !== "boolean") {
    throw new Error(`dpad toggle must be true or false, got ${JSON.stringify(toggle)}.`);
  }
  value = rest;
  const unknown = Object.keys(rest).filter((k) => !DPAD_CORNERS.includes(k as DpadCorner));
  if (unknown.length) {
    throw new Error(`Unknown dpad option "${unknown[0]}". Valid options: style, toggle, ${DPAD_CORNERS.join(", ")}.`);
  }
  const corners: Partial<Record<DpadCorner, ResolvedButton>> = {};
  DPAD_CORNERS.forEach((corner, i) => {
    const ref = (value as Record<string, unknown>)[corner];
    if (ref === undefined || ref === null || ref === false || ref === "none") return;
    const button = resolveButton(ref as ButtonRef, i);
    corners[corner] = { ...button, key: button.key.startsWith("custom-") ? `corner-${i}` : button.key };
  });
  return { type: "dpad", style: style as DpadStyle, toggle, corners };
}

export function resolveRow(row: RowConfig): ResolvedRow {
  if (typeof row === "string") {
    switch (row) {
      case "dpad":
        return resolveDpad(true);
      case "volume":
      case "volume_buttons":
        return { type: "volume_buttons" };
      case "volume_slider":
        return { type: "volume_slider" };
      case "media":
        return buttonRow(MEDIA_BUTTONS);
      case "apps":
        return { type: "apps", apps: DEFAULT_APPS.map(resolveApp), center: true };
      default:
        // A single built-in button on its own row.
        return buttonRow([row]);
    }
  }
  if (Array.isArray(row)) return buttonRow(row);
  if (row && typeof row === "object") {
    if ("buttons" in row) return buttonRow(row.buttons ?? []);
    if ("dpad" in row) return resolveDpad(row.dpad);
    if ("volume" in row) {
      if (row.volume === "slider") return { type: "volume_slider" };
      if (row.volume === "buttons" || row.volume == null) return { type: "volume_buttons" };
      throw new Error(`volume must be "buttons" or "slider", got "${row.volume}".`);
    }
    if ("apps" in row) {
      const apps = row.apps ?? DEFAULT_APPS;
      if (!Array.isArray(apps) || !apps.length) throw new Error("apps must be a non-empty list.");
      return { type: "apps", apps: apps.map(resolveApp), center: flag(row.center, "center") };
    }
  }
  throw new Error(`Couldn't understand row: ${JSON.stringify(row)}`);
}

export function resolveRows(config: GoogleTvRemoteCardConfig): ResolvedRow[] {
  const rows = config.rows ?? DEFAULT_ROWS;
  if (!Array.isArray(rows)) throw new Error("rows must be a list.");
  return rows.map(resolveRow);
}

/** Turns `entity` and/or `entities` into a validated list of devices. */
export function resolveDevices(config: GoogleTvRemoteCardConfig): DeviceConfig[] {
  const devices: DeviceConfig[] = [];
  if (config.entity) {
    devices.push({ entity: config.entity, remote_entity: config.remote_entity, name: config.name });
  }
  if (config.entities !== undefined) {
    if (!Array.isArray(config.entities)) throw new Error("entities must be a list.");
    for (const item of config.entities) {
      devices.push(typeof item === "string" ? { entity: item } : { ...item });
    }
  }
  if (!devices.length) {
    throw new Error("Please set 'entity' (or 'entities') to a media_player entity, e.g. media_player.living_room_tv");
  }
  for (const d of devices) {
    if (!d || typeof d.entity !== "string" || !d.entity.startsWith("media_player.")) {
      throw new Error(`"${d?.entity ?? JSON.stringify(d)}" isn't a media_player entity, e.g. media_player.living_room_tv`);
    }
    if (d.remote_entity && !d.remote_entity.startsWith("remote.")) {
      throw new Error(`'remote_entity' must be a remote entity, e.g. remote.living_room_tv (got "${d.remote_entity}")`);
    }
  }
  return devices;
}
