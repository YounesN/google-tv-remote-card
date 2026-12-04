import { APP_LOGOS } from "./app-logos";
import { APPS, BUTTONS, DEFAULT_APPS, MEDIA_BUTTONS } from "./presets";
import type {
  AppRef,
  ButtonRef,
  DeviceConfig,
  DpadCorner,
  KeyboardClearMode,
  KeyboardMode,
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

export interface ResolvedKeyboardConfig {
  placeholder: string;
  mode: KeyboardMode;
  clearButton: boolean;
  clearMode: KeyboardClearMode;
  clearDuration: number;
  clearHold: number;
  clearOnSend: boolean;
}

export const DEFAULT_KEYBOARD_PLACEHOLDER = "Type on TV…";
export const DEFAULT_KEYBOARD_CLEAR_DURATION = 2;
export const MIN_KEYBOARD_CLEAR_DURATION = 0;
export const MAX_KEYBOARD_CLEAR_DURATION = 2;
export const DEFAULT_KEYBOARD_CLEAR_HOLD = 2;
export const MIN_KEYBOARD_CLEAR_HOLD = 0.1;
export const MAX_KEYBOARD_CLEAR_HOLD = 5;

const KEYBOARD_OPTIONS = [
  "placeholder",
  "mode",
  "clear_button",
  "clear_mode",
  "clear_duration",
  "clear_hold",
  "clear_on_send",
];

function booleanOption(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error(`${name} must be true or false, got ${JSON.stringify(value)}.`);
  return value;
}

function numberOption(value: unknown, name: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number between ${min} and ${max}, got ${JSON.stringify(value)}.`);
  }
  return value;
}

export function resolveKeyboardConfig(value: unknown): ResolvedKeyboardConfig {
  if (value === null || value === undefined) {
    return {
      placeholder: DEFAULT_KEYBOARD_PLACEHOLDER,
      mode: "live",
      clearButton: true,
      clearMode: "count",
      clearDuration: DEFAULT_KEYBOARD_CLEAR_DURATION,
      clearHold: DEFAULT_KEYBOARD_CLEAR_HOLD,
      clearOnSend: true,
    };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`keyboard must be an object with options, got ${JSON.stringify(value)}.`);
  }
  const options = value as Record<string, unknown>;
  const unknown = Object.keys(options).filter((key) => !KEYBOARD_OPTIONS.includes(key));
  if (unknown.length) {
    throw new Error(`Unknown keyboard option "${unknown[0]}". Valid options: ${KEYBOARD_OPTIONS.join(", ")}.`);
  }
  if (options.placeholder !== undefined && typeof options.placeholder !== "string") {
    throw new Error(`keyboard.placeholder must be text, got ${JSON.stringify(options.placeholder)}.`);
  }
  const mode = options.mode ?? "live";
  if (mode !== "live" && mode !== "send") {
    throw new Error(`keyboard.mode must be "live" or "send", got ${JSON.stringify(mode)}.`);
  }
  const clearMode = options.clear_mode ?? "count";
  if (clearMode !== "count" && clearMode !== "hold") {
    throw new Error(`keyboard.clear_mode must be "count" or "hold", got ${JSON.stringify(clearMode)}.`);
  }
  return {
    placeholder: typeof options.placeholder === "string" ? options.placeholder : DEFAULT_KEYBOARD_PLACEHOLDER,
    mode,
    clearButton: booleanOption(options.clear_button, "keyboard.clear_button", true),
    clearMode,
    clearDuration: numberOption(
      options.clear_duration,
      "keyboard.clear_duration",
      DEFAULT_KEYBOARD_CLEAR_DURATION,
      MIN_KEYBOARD_CLEAR_DURATION,
      MAX_KEYBOARD_CLEAR_DURATION,
    ),
    clearHold: numberOption(
      options.clear_hold,
      "keyboard.clear_hold",
      DEFAULT_KEYBOARD_CLEAR_HOLD,
      MIN_KEYBOARD_CLEAR_HOLD,
      MAX_KEYBOARD_CLEAR_HOLD,
    ),
    clearOnSend: booleanOption(options.clear_on_send, "keyboard.clear_on_send", true),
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
