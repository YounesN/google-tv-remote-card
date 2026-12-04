import { APP_LOGOS } from "./app-logos";
import { APPS, BUTTONS, DEFAULT_APPS, MEDIA_BUTTONS } from "./presets";
import type {
  AppRef,
  ButtonRef,
  DeviceConfig,
  DpadCorner,
  GestureTap,
  RowConfig,
  GoogleTvRemoteCardConfig,
} from "./types";

export interface ResolvedButton {
  key: string;
  icon: string;
  name: string;
  command?: string;
  service?: string;
  data?: Record<string, unknown>;
  /** Name of a built-in button whose custom action should run. */
  builtin?: string;
}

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
  | { type: "dpad"; corners: Partial<Record<DpadCorner, ResolvedButton>> }
  | {
      type: "gesture";
      invert: boolean;
      size: number;
      hints: boolean;
      tap: GestureTap;
      repeat: boolean;
      repeatDelay: number;
      repeatInterval: number;
    }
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

function resolveButton(ref: ButtonRef, index: number): ResolvedButton {
  if (typeof ref === "string") {
    const def = BUTTONS[ref];
    if (!def) {
      throw new Error(`Unknown button "${ref}". Valid buttons: ${Object.keys(BUTTONS).join(", ")}`);
    }
    return { key: ref, icon: def.icon, name: def.name, command: def.command, builtin: def.action ? ref : undefined };
  }
  if (!ref || typeof ref !== "object" || (!ref.command && !ref.service)) {
    throw new Error("A custom button needs either `command` (an Android TV key) or `service`.");
  }
  if (ref.service && !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(ref.service)) {
    throw new Error(`Invalid service "${ref.service}". Use the form domain.service, e.g. script.turn_on.`);
  }
  return {
    key: `custom-${index}`,
    icon: ref.icon ?? "mdi:gesture-tap-button",
    name: ref.name ?? ref.command ?? ref.service ?? "Button",
    command: ref.command,
    service: ref.service,
    data: ref.data,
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

/** Corner buttons when none are set: none. Users add the ones they want. */
export const DEFAULT_DPAD_CORNERS: Partial<Record<DpadCorner, string>> = {};

export const DEFAULT_GESTURE_SIZE = 216;
export const MIN_GESTURE_SIZE = 120;
export const MAX_GESTURE_SIZE = 480;
export const DEFAULT_GESTURE_REPEAT_DELAY = 400;
export const MIN_GESTURE_REPEAT_DELAY = 100;
export const MAX_GESTURE_REPEAT_DELAY = 2000;
export const DEFAULT_GESTURE_REPEAT_INTERVAL = 120;
export const MIN_GESTURE_REPEAT_INTERVAL = 40;
export const MAX_GESTURE_REPEAT_INTERVAL = 1000;

const GESTURE_OPTIONS = ["invert", "size", "hints", "tap", "repeat", "repeat_delay", "repeat_interval"];

function gestureFlag(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error(`gesture.${name} must be true or false, got ${JSON.stringify(value)}.`);
  return value;
}

function gestureNumber(value: unknown, name: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`gesture.${name} must be a number between ${min} and ${max}, got ${JSON.stringify(value)}.`);
  }
  return value;
}

function resolveGesture(value: unknown): ResolvedRow {
  if (value === true || value === null || value === undefined) {
    return {
      type: "gesture",
      invert: false,
      size: DEFAULT_GESTURE_SIZE,
      hints: true,
      tap: "ok",
      repeat: false,
      repeatDelay: DEFAULT_GESTURE_REPEAT_DELAY,
      repeatInterval: DEFAULT_GESTURE_REPEAT_INTERVAL,
    };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`gesture must be true or an object with options, got ${JSON.stringify(value)}.`);
  }
  const options = value as Record<string, unknown>;
  const unknown = Object.keys(options).filter((key) => !GESTURE_OPTIONS.includes(key));
  if (unknown.length) {
    throw new Error(`Unknown gesture option "${unknown[0]}". Valid options: ${GESTURE_OPTIONS.join(", ")}.`);
  }
  const tap = options.tap ?? "ok";
  if (tap !== "ok" && tap !== "dpad") {
    throw new Error(`gesture.tap must be "ok" or "dpad", got ${JSON.stringify(tap)}.`);
  }
  return {
    type: "gesture",
    invert: gestureFlag(options.invert, "invert", false),
    size: gestureNumber(options.size, "size", DEFAULT_GESTURE_SIZE, MIN_GESTURE_SIZE, MAX_GESTURE_SIZE),
    hints: gestureFlag(options.hints, "hints", true),
    tap,
    repeat: gestureFlag(options.repeat, "repeat", false),
    repeatDelay: gestureNumber(
      options.repeat_delay,
      "repeat_delay",
      DEFAULT_GESTURE_REPEAT_DELAY,
      MIN_GESTURE_REPEAT_DELAY,
      MAX_GESTURE_REPEAT_DELAY,
    ),
    repeatInterval: gestureNumber(
      options.repeat_interval,
      "repeat_interval",
      DEFAULT_GESTURE_REPEAT_INTERVAL,
      MIN_GESTURE_REPEAT_INTERVAL,
      MAX_GESTURE_REPEAT_INTERVAL,
    ),
  };
}

function resolveDpad(value: unknown): ResolvedRow {
  if (value === true || value === null || value === undefined) {
    value = DEFAULT_DPAD_CORNERS;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`dpad must be true or corner buttons (top_left, top_right, bottom_left, bottom_right), got ${JSON.stringify(value)}.`);
  }
  const unknown = Object.keys(value as object).filter((k) => !DPAD_CORNERS.includes(k as DpadCorner));
  if (unknown.length) {
    throw new Error(`Unknown dpad corner "${unknown[0]}". Valid corners: ${DPAD_CORNERS.join(", ")}.`);
  }
  const corners: Partial<Record<DpadCorner, ResolvedButton>> = {};
  DPAD_CORNERS.forEach((corner, i) => {
    const ref = (value as Record<string, unknown>)[corner];
    if (ref === undefined || ref === null || ref === false || ref === "none") return;
    const button = resolveButton(ref as ButtonRef, i);
    corners[corner] = { ...button, key: button.key.startsWith("custom-") ? `corner-${i}` : button.key };
  });
  return { type: "dpad", corners };
}

export function resolveRow(row: RowConfig): ResolvedRow {
  if (typeof row === "string") {
    switch (row) {
      case "dpad":
        return resolveDpad(true);
      case "gesture":
        return resolveGesture(true);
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
    if ("gesture" in row) return resolveGesture(row.gesture);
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
