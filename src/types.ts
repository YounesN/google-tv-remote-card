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
  /** `dpad: true`, or the buttons to put in the clickpad's corners. */
  | { dpad: true | null | DpadCorners };

export type DpadCorner = "top_left" | "top_right" | "bottom_left" | "bottom_right";

/** A button for each corner around the clickpad. `none` (or empty) leaves a corner empty. */
export type DpadCorners = Partial<Record<DpadCorner, ButtonRef | false | null>>;

/** How the keyboard sends text to the TV. */
export type KeyboardMode = "live" | "send";

/** How the Clear button removes text from the TV. */
export type KeyboardClearMode = "count" | "hold";

/** Options for the keyboard button and its text field. */
export interface KeyboardConfig {
  /** Placeholder shown in the text field. */
  placeholder?: string;
  /** `live` sends while typing; `send` waits for the Send button. */
  mode?: KeyboardMode;
  /** Show a Clear button in the expanded keyboard. Defaults to true. */
  clear_button?: boolean;
  /** `count` sends DEL for each character the card sent; `hold` holds DEL. */
  clear_mode?: KeyboardClearMode;
  /** Total time in seconds for the counted DELs (0-2). */
  clear_duration?: number;
  /** Duration in seconds for the held DEL (0.1-5). */
  clear_hold?: number;
  /** Clear the local field after sending in `send` mode. Defaults to true. */
  clear_on_send?: boolean;
}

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
  /** Settings for the `keyboard` button in a button row. */
  keyboard?: KeyboardConfig;
  rows?: RowConfig[];
}
