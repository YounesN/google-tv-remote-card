// Minimal subset of Home Assistant frontend types used by the card.

export interface HassEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, any>;
}

export interface HassEntityRegistryEntry {
  entity_id: string;
  device_id?: string | null;
}

export interface HomeAssistant {
  states: Record<string, HassEntity>;
  entities?: Record<string, HassEntityRegistryEntry>;
  callService(domain: string, service: string, data?: Record<string, unknown>): Promise<unknown>;
}

/** A button the user defines inline instead of using a built-in name. */
export interface CustomButtonConfig {
  icon?: string;
  name?: string;
  /** Android TV key sent with remote.send_command, e.g. "DPAD_UP" or "KEYCODE_MENU". */
  command?: string;
  /** Any Home Assistant service, e.g. "script.movie_mode". Used instead of `command`. */
  service?: string;
  data?: Record<string, unknown>;
  /** Repeat the button while it's held, instead of a long press. */
  repeat?: boolean;
  /** Android TV key sent when the button is held, instead of a long press of `command`. */
  hold_command?: string;
  /** Home Assistant service called when the button is held. */
  hold_service?: string;
  hold_data?: Record<string, unknown>;
}

/** An app the user defines inline instead of using a built-in name. */
export interface CustomAppConfig {
  name: string;
  /** Package name or deep link, passed to remote.turn_on as `activity`. */
  activity: string;
  icon?: string;
  color?: string;
  text_color?: string;
}

export type ButtonRef = string | CustomButtonConfig;
export type AppRef = string | CustomAppConfig;

export type RowConfig =
  | string // preset: "dpad", "volume", "volume_slider", "media", "apps", or a single button
  | ButtonRef[] // a row of buttons
  | { buttons: ButtonRef[] }
  | { volume: "buttons" | "slider" }
  /** `center: false` lines the apps up from the left instead of centering them. */
  | { apps: AppRef[]; center?: boolean }
  /** `dpad: true`, or the pad's style and the buttons to put in its corners. */
  | { dpad: true | null | DpadOptions };

export type DpadCorner = "top_left" | "top_right" | "bottom_left" | "bottom_right";

/** A button for each corner around the clickpad. `none` (or empty) leaves a corner empty. */
export type DpadCorners = Partial<Record<DpadCorner, ButtonRef | false | null>>;

/**
 * `clickpad`: a round pad with four arrows and OK (the default).
 * `gesture`: a touch surface. Swipe to move, tap for OK, hold for a long press of OK.
 */
export type DpadStyle = "clickpad" | "gesture";

export type DpadOptions = DpadCorners & { style?: DpadStyle; toggle?: boolean };

/** One TV or streaming box the card can control. */
export interface DeviceConfig {
  entity: string;
  remote_entity?: string;
  name?: string;
  icon?: string;
}

export interface GoogleTvRemoteCardConfig {
  type: string;
  /** A single device. Use `entities` for several. */
  entity?: string;
  remote_entity?: string;
  name?: string;
  /** Several devices, shown as tabs to switch between. */
  entities?: Array<string | DeviceConfig>;
  /** Hide the header with the TV name and state. */
  show_header?: boolean;
  rows?: RowConfig[];
}
