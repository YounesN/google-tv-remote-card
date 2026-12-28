import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { DPAD_CORNERS, builtinButton, resolveDevices, resolveRows, type ResolvedApp, type ResolvedButton, type ResolvedRow } from "./config";
import { BUTTONS, type KeyboardMode } from "./presets";
import "./editor";
import type { DeviceConfig, DpadCorner, DpadStyle, HomeAssistant, GoogleTvRemoteCardConfig } from "./types";

export const CARD_VERSION = "0.9.0";

console.info(
  `%c GOOGLE-TV-REMOTE-CARD %c v${CARD_VERSION} `,
  "color: white; background: #4285f4; font-weight: 700;",
  "color: #4285f4; background: white; font-weight: 700;",
);

type GestureDir = "up" | "down" | "left" | "right";
type GestureCommand = "DPAD_UP" | "DPAD_DOWN" | "DPAD_LEFT" | "DPAD_RIGHT" | "DPAD_CENTER";

interface HeldButton {
  button: ResolvedButton;
  pointerId: number;
  startX: number;
  startY: number;
  /** The hold already did something (long press or repeat), so letting go sends nothing. */
  fired: boolean;
  /** Repeats sent but not finished yet. */
  pending: number;
  timer?: number;
}

interface GestureTouch {
  id: number;
  startX: number;
  startY: number;
  /** Where the next step is measured from. Moves forward with each step sent. */
  anchorX: number;
  anchorY: number;
  lastX: number;
  lastY: number;
  steps: number;
  dir?: GestureDir;
  long: boolean;
  holdTimer?: number;
  repeatTimer?: number;
}

const GESTURE_KEYS: Record<GestureDir, GestureCommand> = {
  up: "DPAD_UP",
  down: "DPAD_DOWN",
  left: "DPAD_LEFT",
  right: "DPAD_RIGHT",
};
const GESTURE_NAMES: Record<GestureCommand, string> = {
  DPAD_UP: "Up",
  DPAD_DOWN: "Down",
  DPAD_LEFT: "Left",
  DPAD_RIGHT: "Right",
  DPAD_CENTER: "OK",
};
/** Pixels of swipe for one step. */
const GESTURE_STEP = 64;
/** A touch that moves less than this and lifts counts as a tap. */
const TAP_SLOP = 10;
/** Holding this long counts as a long press. */
const LONG_PRESS_MS = 550;
/** How long the TV sees a key held down for a long press. */
const HOLD_SECS = 1;
/** Holding this long starts repeating (a swipe on the gesture pad, or a repeat button). */
const REPEAT_DELAY_MS = 450;
/** Repeat interval ramps down from REPEAT_START_MS to REPEAT_MIN_MS as the hold continues. */
const REPEAT_START_MS = 280;
const REPEAT_MIN_MS = 150;
const REPEAT_ACCEL_MS = 25;
/** Gesture commands allowed in flight before fast swipes are dropped. */
const GESTURE_MAX_PENDING = 4;
/**
 * Repeats allowed in flight while a button is held. Repeats wait for the TV,
 * so letting go stops right away instead of draining a backlog.
 */
const REPEAT_MAX_PENDING = 1;
/** The outer share of the pad that counts as its edge for tapping and repeating. */
const GESTURE_EDGE = 0.22;

export class GoogleTvRemoteCard extends LitElement {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: GoogleTvRemoteCardConfig;
  @state() private _rows: ResolvedRow[] = [];
  @state() private _devices: DeviceConfig[] = [];
  @state() private _selected = 0;
  /** Volume the user is dragging to, shown until the TV reports back. */
  @state() private _pendingVolume?: number;
  /** The keyboard pop-up that's open, if any. */
  @state() private _keyboard?: KeyboardMode;
  /** User-selected D-pad style override (persisted in localStorage). */
  @state() private _dpadStyleOverride?: DpadStyle;
  /** What the live keyboard's text box held after the last change. */
  private _liveText = "";
  /** Keeps live key presses in the order they were typed. */
  private _sendQueue: Promise<void> = Promise.resolve();
  private _focusKeyboard = false;
  /** The finger on the gesture pad, while it's down. */
  private _touch?: GestureTouch;
  /** Gesture commands sent but not finished yet. Fast swipes beyond a few are dropped so the TV doesn't lag behind. */
  private _gesturePending = 0;
  /** The button being held down, while it is. */
  private _held?: HeldButton;

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._releaseButton();
  }

  public setConfig(config: GoogleTvRemoteCardConfig): void {
    if (!config) throw new Error("Invalid configuration");
    // Both throw a readable error for invalid config, which HA shows in the card.
    this._devices = resolveDevices(config);
    this._rows = resolveRows(config);
    this._config = { ...config };
    const saved = this._loadSelection();
    this._selected = saved !== undefined && saved < this._devices.length ? saved : 0;
    this._dpadStyleOverride = this._hasDpadToggle ? this._loadDpadStyle() : undefined;
    this._pendingVolume = undefined;
    this._keyboard = undefined;
    this._releaseButton();
  }

  /** The device currently shown. */
  private get _device(): DeviceConfig {
    return this._devices[this._selected] ?? this._devices[0];
  }

  private get _storageKey(): string {
    return `google-tv-remote-card:${this._devices.map((d) => d.entity).join(",")}`;
  }

  private get _dpadStorageKey(): string {
    return `${this._storageKey}:dpad-style`;
  }

  private _loadDpadStyle(): DpadStyle | undefined {
    try {
      const value = window.localStorage.getItem(this._dpadStorageKey);
      return value === "clickpad" || value === "gesture" ? value : undefined;
    } catch {
      return undefined;
    }
  }

  private get _hasDpadToggle(): boolean {
    return this._rows.some(
      (r) =>
        (r.type === "dpad" && (r.toggle || Object.values(r.corners).some((b) => b?.dpadToggle))) ||
        (r.type === "buttons" && r.buttons.some((b) => b.dpadToggle)),
    );
  }

  private get _configuredDpadStyle(): DpadStyle {
    const row = this._rows.find((r): r is Extract<ResolvedRow, { type: "dpad" }> => r.type === "dpad");
    return row?.style ?? "clickpad";
  }

  private _effectiveDpadStyle(configured: DpadStyle): DpadStyle {
    return this._hasDpadToggle ? (this._dpadStyleOverride ?? configured) : configured;
  }

  private _toggleDpadStyle(configured = this._configuredDpadStyle): void {
    const next: DpadStyle = this._effectiveDpadStyle(configured) === "gesture" ? "clickpad" : "gesture";
    if (this._touch) {
      this._clearHold(this._touch);
      if (this._touch.repeatTimer !== undefined) window.clearTimeout(this._touch.repeatTimer);
      this._touch = undefined;
    }
    this._releaseButton();
    this._dpadStyleOverride = next;
    try {
      window.localStorage.setItem(this._dpadStorageKey, next);
    } catch {
      // Storage can be unavailable (private mode); the choice just isn't remembered.
    }
  }

  private _loadSelection(): number | undefined {
    if (this._devices.length < 2) return undefined;
    try {
      const value = window.localStorage.getItem(this._storageKey);
      return value === null ? undefined : Number(value);
    } catch {
      return undefined;
    }
  }

  private _select(index: number): void {
    if (index === this._selected) return;
    this._haptic();
    this._selected = index;
    this._pendingVolume = undefined;
    this._keyboard = undefined;
    this._releaseButton();
    try {
      window.localStorage.setItem(this._storageKey, String(index));
    } catch {
      // Storage can be unavailable (private mode); the choice just isn't remembered.
    }
  }

  public getCardSize(): number {
    const top = (this._showHeader ? 1 : 0) + (this._devices.length > 1 ? 1 : 0);
    return this._rows.reduce((size, row) => size + (row.type === "dpad" ? 3 : 1), top);
  }

  public static getConfigElement(): HTMLElement {
    return document.createElement("google-tv-remote-card-editor");
  }

  public static getStubConfig(hass: HomeAssistant): Partial<GoogleTvRemoteCardConfig> {
    const entity = Object.keys(hass.states).find((id) => id.startsWith("media_player.")) ?? "";
    return { entity };
  }

  private get _showHeader(): boolean {
    return this._config?.show_header !== false;
  }

  /**
   * The remote entity that receives key presses. The Android TV Remote
   * integration creates a media_player and a remote on the same device.
   */
  private get _remoteEntity(): string | undefined {
    if (!this._config || !this.hass) return undefined;
    const device = this._device;
    if (device.remote_entity) return device.remote_entity;
    const deviceId = this.hass.entities?.[device.entity]?.device_id;
    if (deviceId && this.hass.entities) {
      const match = Object.values(this.hass.entities).find(
        (e) => e.device_id === deviceId && e.entity_id.startsWith("remote."),
      );
      if (match) return match.entity_id;
    }
    const guess = device.entity.replace(/^media_player\./, "remote.");
    return this.hass.states[guess] ? guess : undefined;
  }

  protected updated(changed: PropertyValues): void {
    if (this._focusKeyboard) {
      this._focusKeyboard = false;
      this.renderRoot.querySelector<HTMLInputElement>(".keyboard input")?.focus();
    }
    // Drop the optimistic slider value once HA reports the new volume.
    if (changed.has("hass") && this._pendingVolume !== undefined && this._config && this.hass) {
      const level = this.hass.states[this._device.entity]?.attributes.volume_level;
      if (typeof level === "number" && Math.abs(level - this._pendingVolume) < 0.011) this._pendingVolume = undefined;
    }
  }

  private _haptic(type: "light" | "medium" = "light"): void {
    this.dispatchEvent(new CustomEvent("haptic", { detail: type, bubbles: true, composed: true }));
  }

  /** Shows a Home Assistant toast at the bottom of the screen. */
  private _toast(message: string): void {
    this.dispatchEvent(new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }));
  }

  /** Runs a service call and shows a toast if it fails, instead of failing silently. Resolves to whether it worked. */
  private async _call(what: string, run: () => Promise<unknown>): Promise<boolean> {
    try {
      await run();
      return true;
    } catch (err: any) {
      const reason = err?.message ?? err?.error?.message ?? String(err);
      this._toast(`${what} failed: ${reason}`);
      console.warn(`google-tv-remote-card: ${what} failed`, err);
      return false;
    }
  }

  private async _press(button: ResolvedButton, haptic = true): Promise<boolean> {
    if (!this.hass || !this._config) return false;
    if (haptic) this._haptic();
    if (button.keyboard) {
      this._openKeyboard(button.keyboard);
      return true;
    }
    if (button.dpadToggle) {
      this._toggleDpadStyle();
      return true;
    }
    const hass = this.hass;
    const remote = this._remoteEntity;
    return this._call(button.name, async () => {
      if (button.builtin) {
        await BUTTONS[button.builtin].action?.({ hass, mediaPlayer: this._device.entity, remote });
      } else if (button.service) {
        const [domain, service] = button.service.split(".");
        await hass.callService(domain, service, button.data ?? {});
      } else if (button.command && remote) {
        await hass.callService("remote", "send_command", { entity_id: remote, command: button.command });
      }
    });
  }

  /** Runs a button's long press. */
  private async _longPress(button: ResolvedButton): Promise<void> {
    const hold = button.hold;
    const hass = this.hass;
    if (!hold || !hass) return;
    const remote = this._remoteEntity;
    this._haptic("medium");
    await this._call(button.name, async () => {
      if (hold.type === "service") {
        const [domain, service] = hold.service.split(".");
        await hass.callService(domain, service, hold.data ?? {});
      } else if (remote) {
        const data: Record<string, unknown> = { entity_id: remote, command: hold.command };
        if (hold.type === "press") data.hold_secs = HOLD_SECS;
        await hass.callService("remote", "send_command", data);
      }
    });
  }

  /** Whether holding the button does something, so a tap has to wait for the finger to lift. */
  private static _holds(button: ResolvedButton): boolean {
    return !!button.repeat || !!button.hold;
  }

  private _onButtonDown(ev: PointerEvent, button: ResolvedButton): void {
    if (!GoogleTvRemoteCard._holds(button) || !ev.isPrimary || ev.button !== 0) return;
    this._releaseButton();
    const btn = ev.currentTarget as HTMLElement;
    try {
      btn.setPointerCapture(ev.pointerId);
    } catch {
      // Not supported everywhere; pointerleave isn't needed for the hold to work.
    }
    const held: HeldButton = { button, pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, fired: false, pending: 0 };
    this._held = held;
    if (button.repeat) {
      held.timer = window.setTimeout(() => this._repeat(held), REPEAT_DELAY_MS);
    } else {
      held.timer = window.setTimeout(() => {
        if (this._held !== held) return;
        held.fired = true;
        void this._longPress(button);
      }, LONG_PRESS_MS);
    }
  }

  private static _nextRepeatMs(current: number): number {
    return Math.max(REPEAT_MIN_MS, current - REPEAT_ACCEL_MS);
  }

  /**
   * Sends one repeat and schedules the next. A repeat waits while earlier ones
   * are still on their way, so the TV never falls behind the finger.
   */
  private _repeat(held: HeldButton, interval = REPEAT_START_MS): void {
    if (this._held !== held) return;
    let next = interval;
    if (held.pending < REPEAT_MAX_PENDING) {
      const first = !held.fired;
      held.fired = true;
      held.pending++;
      next = GoogleTvRemoteCard._nextRepeatMs(interval);
      void this._press(held.button, first).then((ok) => {
        held.pending--;
        // One failure is enough: stop instead of showing a toast for every repeat.
        if (!ok && this._held === held) this._releaseButton();
      });
    }
    held.timer = window.setTimeout(() => this._repeat(held, next), interval);
  }

  private _onButtonMove(ev: PointerEvent): void {
    const held = this._held;
    if (!held || ev.pointerId !== held.pointerId || held.fired) return;
    // The finger slid away: treat it as cancelled, like a scroll.
    if (Math.hypot(ev.clientX - held.startX, ev.clientY - held.startY) > TAP_SLOP) this._releaseButton();
  }

  private _onButtonUp(ev: PointerEvent): void {
    const held = this._held;
    if (!held || ev.pointerId !== held.pointerId) return;
    this._releaseButton();
    if (!held.fired) void this._press(held.button);
  }

  private _onButtonClick(ev: MouseEvent, button: ResolvedButton): void {
    // Pointer taps on hold buttons are sent on pointerup. A click with no
    // pointer behind it (Enter or Space on the keyboard) still presses.
    if (GoogleTvRemoteCard._holds(button) && ev.detail !== 0) return;
    void this._press(button);
  }

  private _releaseButton(): void {
    const held = this._held;
    if (!held) return;
    window.clearTimeout(held.timer);
    this._held = undefined;
  }

  private _openKeyboard(mode: KeyboardMode): void {
    this._keyboard = mode;
    this._liveText = "";
    const input = this.renderRoot.querySelector<HTMLInputElement>(".keyboard input");
    if (input) input.value = "";
    this._focusKeyboard = true;
  }

  /** Sends commands to the remote one after another, so fast typing stays in order. */
  private _sendCommands(commands: string[], what = "Typing"): Promise<void> {
    const remote = this._remoteEntity;
    const hass = this.hass;
    if (!hass || !remote || !commands.length) return this._sendQueue;
    // The default 0.4 s pause after each command would make typing lag behind.
    const data = { entity_id: remote, command: commands, delay_secs: 0.05 };
    this._sendQueue = this._sendQueue.then(async () => {
      await this._call(what, () => hass.callService("remote", "send_command", data));
    });
    return this._sendQueue;
  }

  /** Live mode: compares the text box with its last value and sends only what changed. */
  private _onLiveInput(ev: Event): void {
    const value = (ev.target as HTMLInputElement).value;
    const old = this._liveText;
    let common = 0;
    while (common < old.length && common < value.length && old[common] === value[common]) common++;
    const commands: string[] = [];
    for (let i = common; i < old.length; i++) commands.push("DEL");
    const added = value.slice(common);
    if (added) commands.push(`text:${added}`);
    this._liveText = value;
    this._sendCommands(commands);
  }

  private _closeKeyboard(): void {
    this._keyboard = undefined;
  }

  private _onLiveKeydown(ev: KeyboardEvent): void {
    const input = ev.target as HTMLInputElement;
    if (ev.key === "Escape") {
      this._closeKeyboard();
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      this._sendKey("ENTER");
      input.value = "";
      this._liveText = "";
    } else if (ev.key === "Backspace" && !input.value) {
      // Nothing left here to delete, but the TV's field may still have text.
      this._sendKey("DEL");
    }
  }

  private _onSendKeydown(ev: KeyboardEvent): void {
    if (ev.key === "Escape") {
      this._closeKeyboard();
    } else if (ev.key === "Enter" && !ev.isComposing) {
      ev.preventDefault();
      this._sendText();
    }
  }

  /** Send mode: sends everything in the text box as one piece of text. */
  private _sendText(): void {
    const input = this.renderRoot.querySelector<HTMLInputElement>(".keyboard input");
    if (!input?.value) return;
    this._haptic();
    this._sendCommands([`text:${input.value}`], "Sending text");
    input.value = "";
    input.focus();
  }

  private _sendKey(key: "DEL" | "ENTER"): void {
    this._haptic();
    this._sendCommands([key], key === "DEL" ? "Delete" : "Enter");
  }

  /** The keyboard pop-up, drawn over the card with the remote dimmed behind it. */
  private _renderKeyboard(mode: KeyboardMode): TemplateResult {
    const live = mode === "live";
    const disabled = !this._remoteEntity;
    const title = live ? BUTTONS.keyboard_live.name : BUTTONS.keyboard.name;
    return html`
      <div class="kb-overlay" @click=${(ev: Event) => ev.target === ev.currentTarget && this._closeKeyboard()}>
        <div class="keyboard" role="dialog" aria-modal="true" aria-label=${title}>
          <div class="keyboard-title">
            <ha-icon .icon=${live ? BUTTONS.keyboard_live.icon : BUTTONS.keyboard.icon}></ha-icon>
            <span class="keyboard-name">${title}</span>
            <button class="key key-close" title="Close" aria-label="Close keyboard" @click=${this._closeKeyboard}>
              <ha-icon .icon=${"mdi:close"}></ha-icon>
            </button>
          </div>
          <div class="keyboard-field">
            <input
              type="text"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              enterkeyhint=${live ? "enter" : "send"}
              aria-label=${live ? "Type on the TV" : "Text to send to the TV"}
              placeholder=${live ? "Each letter goes to the TV" : "Type, then press send"}
              ?disabled=${disabled}
              @input=${live ? this._onLiveInput : nothing}
              @keydown=${live ? this._onLiveKeydown : this._onSendKeydown}
            />
            ${live
              ? nothing
              : html`<button class="key key-send" title="Send" aria-label="Send" ?disabled=${disabled} @click=${this._sendText}>
                  <ha-icon .icon=${"mdi:send"}></ha-icon>
                </button>`}
          </div>
          <div class="keyboard-keys">
            <button class="key" title="Delete" aria-label="Delete" ?disabled=${disabled} @click=${() => this._sendKey("DEL")}>
              <ha-icon .icon=${"mdi:backspace-outline"}></ha-icon>
            </button>
            <button class="key" title="Enter" aria-label="Enter" ?disabled=${disabled} @click=${() => this._sendKey("ENTER")}>
              <ha-icon .icon=${"mdi:keyboard-return"}></ha-icon>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private async _launch(app: ResolvedApp): Promise<void> {
    const remote = this._remoteEntity;
    if (!this.hass || !remote) return;
    this._haptic();
    const hass = this.hass;
    await this._call(`Opening ${app.name}`, () =>
      hass.callService("remote", "turn_on", { entity_id: remote, activity: app.activity }),
    );
  }

  private async _setVolume(ev: Event): Promise<void> {
    if (!this.hass || !this._config) return;
    const level = Number((ev.target as HTMLInputElement).value) / 100;
    this._pendingVolume = level;
    const hass = this.hass;
    await this._call("Setting volume", () =>
      hass.callService("media_player", "volume_set", { entity_id: this._device.entity, volume_level: level }),
    );
  }

  private _renderButton(button: ResolvedButton, extraClass = ""): TemplateResult {
    const needsRemote = !!button.command && !button.service && !button.builtin;
    const disabled = (needsRemote || !!button.keyboard) && !this._remoteEntity;
    const isToggle = !!button.dpadToggle;
    const activeStyle = isToggle ? this._effectiveDpadStyle(this._configuredDpadStyle) : undefined;
    const label = isToggle ? (activeStyle === "gesture" ? "Switch to clickpad" : "Switch to gesture pad") : button.name;
    const icon = isToggle ? (activeStyle === "gesture" ? "mdi:gamepad-circle-outline" : "mdi:gesture-swipe") : button.icon;
    return html`
      <button
        class="btn ${extraClass} btn-${button.key}"
        title=${label}
        aria-label=${label}
        ?disabled=${disabled}
        aria-haspopup=${button.keyboard ? "dialog" : nothing}
        aria-pressed=${isToggle ? String(activeStyle === "gesture") : nothing}
        @pointerdown=${(ev: PointerEvent) => this._onButtonDown(ev, button)}
        @pointermove=${(ev: PointerEvent) => this._onButtonMove(ev)}
        @pointerup=${(ev: PointerEvent) => this._onButtonUp(ev)}
        @pointercancel=${() => this._releaseButton()}
        @lostpointercapture=${() => this._releaseButton()}
        @contextmenu=${(ev: Event) => GoogleTvRemoteCard._holds(button) && ev.preventDefault()}
        @click=${(ev: MouseEvent) => this._onButtonClick(ev, button)}
      >
        ${button.key === "ok" ? html`<span class="label">OK</span>` : html`<ha-icon .icon=${icon}></ha-icon>`}
      </button>
    `;
  }

  private _renderDpad(
    configuredStyle: DpadStyle,
    toggle: boolean,
    corners: Partial<Record<DpadCorner, ResolvedButton>>,
  ): TemplateResult {
    const b = builtinButton;
    const style = this._effectiveDpadStyle(configuredStyle);
    const resolvedCorners = { ...corners };
    if (toggle) {
      const freeCorner = (["bottom_right", "bottom_left", "top_right", "top_left"] as DpadCorner[]).find(
        (c) => !resolvedCorners[c],
      );
      if (freeCorner) resolvedCorners[freeCorner] = b("dpad_toggle");
    }
    return html`
      <div class="dpad">
        ${DPAD_CORNERS.map((corner) => {
          const button = resolvedCorners[corner];
          return button ? this._renderButton(button, `corner corner-${corner.replace("_", "-")}`) : nothing;
        })}
        ${style === "gesture"
          ? this._renderGesturePad()
          : html`<div class="clickpad">
              ${this._renderButton(b("up"), "pad pad-up")} ${this._renderButton(b("left"), "pad pad-left")}
              ${this._renderButton(b("right"), "pad pad-right")} ${this._renderButton(b("down"), "pad pad-down")}
              ${this._renderButton(b("ok"), "pad-ok")}
            </div>`}
      </div>
    `;
  }

  /** A touch surface: swipe to move, tap for OK, hold for a long press of OK. */
  private _renderGesturePad(): TemplateResult {
    const disabled = !this._remoteEntity;
    return html`
      <div
        class="gesturepad ${disabled ? "disabled" : ""}"
        role="application"
        tabindex=${disabled ? "-1" : "0"}
        aria-label="Touchpad. Swipe to move, tap for OK, hold for a long press. Arrow keys and Enter also work."
        aria-disabled=${disabled ? "true" : "false"}
        @pointerdown=${this._onPadDown}
        @pointermove=${this._onPadMove}
        @pointerup=${this._onPadUp}
        @pointercancel=${this._onPadCancel}
        @lostpointercapture=${this._onPadCancel}
        @keydown=${this._onPadKey}
        @contextmenu=${(ev: Event) => ev.preventDefault()}
      >
        <span class="gp-hint"><ha-icon .icon=${"mdi:gesture-swipe"}></ha-icon>Swipe · Tap · Hold</span>
        <span class="gp-edge gp-edge-up"><ha-icon .icon=${"mdi:chevron-up"}></ha-icon></span>
        <span class="gp-edge gp-edge-down"><ha-icon .icon=${"mdi:chevron-down"}></ha-icon></span>
        <span class="gp-edge gp-edge-left"><ha-icon .icon=${"mdi:chevron-left"}></ha-icon></span>
        <span class="gp-edge gp-edge-right"><ha-icon .icon=${"mdi:chevron-right"}></ha-icon></span>
        <span class="gp-dot"></span>
      </div>
    `;
  }

  /** Sends one gesture key press, skipping it if too many are still on their way. */
  private _gestureSend(command: GestureCommand, hold = false): void {
    const remote = this._remoteEntity;
    const hass = this.hass;
    if (!hass || !remote) return;
    if (!hold && this._gesturePending >= GESTURE_MAX_PENDING) return;
    this._haptic();
    this._gesturePending++;
    const data: Record<string, unknown> = { entity_id: remote, command, delay_secs: 0 };
    if (hold) data.hold_secs = HOLD_SECS;
    this._sendQueue = this._sendQueue
      .then(async () => {
        await this._call(GESTURE_NAMES[command], () => hass.callService("remote", "send_command", data));
      })
      .finally(() => this._gesturePending--);
  }

  /** Lights up the pad's edge in the direction just sent, or the center for OK. */
  private _gestureFlash(pad: HTMLElement, what: string): void {
    const el = pad.querySelector<HTMLElement>(what === "ok" ? ".gp-dot" : `.gp-edge-${what}`);
    if (!el) return;
    el.classList.remove("flash");
    void el.offsetWidth; // restart the animation
    el.classList.add("flash");
  }

  private _onPadDown(ev: PointerEvent): void {
    const pad = ev.currentTarget as HTMLElement;
    if (!this._remoteEntity || this._touch || (ev.pointerType === "mouse" && ev.button !== 0)) return;
    ev.preventDefault();
    try {
      pad.setPointerCapture(ev.pointerId);
    } catch {
      // Some browsers refuse capture for synthetic events; the gesture still works inside the pad.
    }
    const touch: GestureTouch = {
      id: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      anchorX: ev.clientX,
      anchorY: ev.clientY,
      lastX: ev.clientX,
      lastY: ev.clientY,
      steps: 0,
      long: false,
    };
    touch.holdTimer = window.setTimeout(() => {
      touch.long = true;
      pad.classList.add("holding");
      this._gestureSend("DPAD_CENTER", true);
      this._gestureFlash(pad, "ok");
    }, LONG_PRESS_MS);
    this._touch = touch;
    pad.classList.add("touching");
    this._moveDot(pad, ev);
  }

  private _onPadMove(ev: PointerEvent): void {
    const touch = this._touch;
    if (!touch || ev.pointerId !== touch.id) return;
    const pad = ev.currentTarget as HTMLElement;
    this._moveDot(pad, ev);
    if (touch.long) return;
    const travel = Math.hypot(ev.clientX - touch.startX, ev.clientY - touch.startY);
    if (travel > TAP_SLOP) this._clearHold(touch);
    const dx = ev.clientX - touch.anchorX;
    const dy = ev.clientY - touch.anchorY;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const distance = horizontal ? Math.abs(dx) : Math.abs(dy);
    touch.lastX = ev.clientX;
    touch.lastY = ev.clientY;
    if (distance < GESTURE_STEP) return;
    const dir: GestureDir = horizontal ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
    if (dir !== touch.dir) {
      this._gestureSend(GESTURE_KEYS[dir]);
      this._gestureFlash(pad, dir);
      touch.steps += 1;
      touch.dir = dir;
      this._restartRepeat(touch, pad);
    }
    touch.anchorX = ev.clientX;
    touch.anchorY = ev.clientY;
  }

  /** True when the finger rests near the pad's edge in the swipe's direction. */
  private _atEdge(touch: GestureTouch, pad: HTMLElement, dir: GestureDir): boolean {
    const r = pad.getBoundingClientRect();
    const x = (touch.lastX - r.left) / r.width;
    const y = (touch.lastY - r.top) / r.height;
    const edge = 1 - GESTURE_EDGE;
    return dir === "up" ? y < GESTURE_EDGE : dir === "down" ? y > edge : dir === "left" ? x < GESTURE_EDGE : x > edge;
  }

  /** After swiping to the pad's edge, holding the finger there keeps moving the same way, for long lists. */
  private _restartRepeat(touch: GestureTouch, pad: HTMLElement): void {
    if (touch.repeatTimer !== undefined) window.clearTimeout(touch.repeatTimer);
    touch.repeatTimer = undefined;
    const dir = touch.dir;
    if (!dir) return;
    let interval = REPEAT_START_MS;
    const tick = (): void => {
      if (this._touch !== touch) return;
      if (!this._atEdge(touch, pad, dir)) {
        interval = REPEAT_START_MS;
        touch.repeatTimer = window.setTimeout(tick, interval);
        return;
      }
      const delay = interval;
      if (this._gesturePending < REPEAT_MAX_PENDING) {
        this._gestureSend(GESTURE_KEYS[dir]);
        this._gestureFlash(pad, dir);
        interval = GoogleTvRemoteCard._nextRepeatMs(interval);
      }
      touch.repeatTimer = window.setTimeout(tick, delay);
    };
    touch.repeatTimer = window.setTimeout(tick, REPEAT_DELAY_MS);
  }

  private _clearHold(touch: GestureTouch): void {
    if (touch.holdTimer !== undefined) window.clearTimeout(touch.holdTimer);
    touch.holdTimer = undefined;
  }

  private _endTouch(pad: HTMLElement): GestureTouch | undefined {
    const touch = this._touch;
    if (!touch) return undefined;
    this._clearHold(touch);
    if (touch.repeatTimer !== undefined) window.clearTimeout(touch.repeatTimer);
    this._touch = undefined;
    pad.classList.remove("touching", "holding");
    return touch;
  }

  /** Returns the direction if (clientX, clientY) falls in an edge band of the pad, or undefined for the center. */
  private _edgeDir(pad: HTMLElement, clientX: number, clientY: number): GestureDir | undefined {
    const r = pad.getBoundingClientRect();
    if (!r.width || !r.height) return undefined;
    const x = (clientX - r.left) / r.width;
    const y = (clientY - r.top) / r.height;
    const edge = 1 - GESTURE_EDGE;
    const inX = x < GESTURE_EDGE || x > edge;
    const inY = y < GESTURE_EDGE || y > edge;
    if (!inX && !inY) return undefined;
    if (inX && (!inY || Math.abs(x - 0.5) >= Math.abs(y - 0.5))) {
      return x < 0.5 ? "left" : "right";
    }
    return y < 0.5 ? "up" : "down";
  }

  private _onPadUp(ev: PointerEvent): void {
    if (!this._touch || ev.pointerId !== this._touch.id) return;
    const pad = ev.currentTarget as HTMLElement;
    const touch = this._endTouch(pad)!;
    const travel = Math.hypot(ev.clientX - touch.startX, ev.clientY - touch.startY);
    if (!touch.long && touch.steps === 0 && travel <= TAP_SLOP) {
      const dir = this._edgeDir(pad, ev.clientX, ev.clientY);
      if (dir) {
        this._gestureSend(GESTURE_KEYS[dir]);
        this._gestureFlash(pad, dir);
      } else {
        this._gestureSend("DPAD_CENTER");
        this._gestureFlash(pad, "ok");
      }
    }
  }

  private _onPadCancel(ev: PointerEvent): void {
    if (this._touch && ev.pointerId === this._touch.id) this._endTouch(ev.currentTarget as HTMLElement);
  }

  private _moveDot(pad: HTMLElement, ev: PointerEvent): void {
    const rect = pad.getBoundingClientRect();
    pad.style.setProperty("--gp-x", `${Math.max(0, Math.min(rect.width, ev.clientX - rect.left))}px`);
    pad.style.setProperty("--gp-y", `${Math.max(0, Math.min(rect.height, ev.clientY - rect.top))}px`);
  }

  private _onPadKey(ev: KeyboardEvent): void {
    const pad = ev.currentTarget as HTMLElement;
    const dir = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as Record<string, GestureDir>)[ev.key];
    if (dir) {
      ev.preventDefault();
      this._gestureSend(GESTURE_KEYS[dir]);
      this._gestureFlash(pad, dir);
    } else if ((ev.key === "Enter" || ev.key === " ") && !ev.repeat) {
      ev.preventDefault();
      this._gestureSend("DPAD_CENTER");
      this._gestureFlash(pad, "ok");
    }
  }

  private _renderVolumeButtons(): TemplateResult {
    const b = builtinButton;
    return html`
      <div class="row">
        <div class="capsule">
          ${this._renderButton(b("volume_down"), "seg")}
          <span class="divider"></span>
          ${this._renderButton(b("mute"), "seg")}
          <span class="divider"></span>
          ${this._renderButton(b("volume_up"), "seg")}
        </div>
      </div>
    `;
  }

  private _renderVolumeSlider(): TemplateResult {
    const attrs = this.hass!.states[this._device.entity]?.attributes ?? {};
    const level = this._pendingVolume ?? (typeof attrs.volume_level === "number" ? attrs.volume_level : undefined);
    const supported = level !== undefined;
    const muted = !!attrs.is_volume_muted;
    const pct = Math.round((level ?? 0) * 100);
    const mute: ResolvedButton = { key: "mute", ...BUTTONS.mute };
    return html`
      <div class="volume-slider">
        <div class="slider ${pct >= 18 ? "filled" : ""}" style="--pct: ${pct}%">
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            aria-label="Volume"
            .value=${String(pct)}
            ?disabled=${!supported}
            @input=${(ev: Event) => (this._pendingVolume = Number((ev.target as HTMLInputElement).value) / 100)}
            @change=${this._setVolume}
          />
          <ha-icon class="slider-icon" .icon=${pct === 0 || muted ? "mdi:volume-off" : pct < 50 ? "mdi:volume-medium" : "mdi:volume-high"}></ha-icon>
          <span class="slider-value">${supported ? pct : "–"}</span>
        </div>
        ${this._renderButton({ ...mute, icon: muted ? "mdi:volume-off" : "mdi:volume-mute" }, muted ? "active" : "")}
      </div>
    `;
  }

  private _renderApps(apps: ResolvedApp[], center: boolean): TemplateResult {
    const disabled = !this._remoteEntity;
    return html`
      <div class="apps ${center ? "centered" : ""}">
        ${apps.map(
          (app) => html`
            <button
              class="app"
              style="--app-color: ${app.color}; --app-text-color: ${app.text_color ?? "#fff"}"
              title=${app.name}
              aria-label=${app.name}
              ?disabled=${disabled}
              @click=${() => this._launch(app)}
            >
              <span class="app-icon">
                ${app.logo
                  ? html`<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d=${app.logo}></path></svg>`
                  : app.icon
                    ? html`<ha-icon .icon=${app.icon}></ha-icon>`
                    : html`<span class="badge ${(app.badge ?? "").length > 2 ? "wide" : ""}">${app.badge}</span>`}
              </span>
              <span class="app-name">${app.name}</span>
            </button>
          `,
        )}
      </div>
    `;
  }

  private _renderRow(row: ResolvedRow): TemplateResult {
    switch (row.type) {
      case "buttons":
        return html`<div class="row">${row.buttons.map((b) => this._renderButton(b))}</div>`;
      case "dpad":
        return this._renderDpad(row.style, row.toggle, row.corners);
      case "volume_slider":
        return this._renderVolumeSlider();
      case "volume_buttons":
        return this._renderVolumeButtons();
      case "apps":
        return this._renderApps(row.apps, row.center);
    }
  }

  private _isOn(entity: string): boolean {
    const state = this.hass?.states[entity]?.state;
    return !!state && !["off", "unavailable", "unknown", "standby"].includes(state);
  }

  private _deviceName(device: DeviceConfig): string {
    return device.name ?? this.hass?.states[device.entity]?.attributes.friendly_name ?? device.entity;
  }

  private _renderSwitcher(): TemplateResult | typeof nothing {
    if (this._devices.length < 2) return nothing;
    return html`
      <div class="switcher" role="tablist">
        ${this._devices.map(
          (device, i) => html`
            <button
              class="tab ${i === this._selected ? "selected" : ""} ${device.icon ? "has-icon" : ""}"
              role="tab"
              aria-selected=${i === this._selected ? "true" : "false"}
              title=${this._deviceName(device)}
              @click=${() => this._select(i)}
            >
              <span class="dot ${this._isOn(device.entity) ? "on" : ""}"></span>
              ${device.icon ? html`<ha-icon .icon=${device.icon}></ha-icon>` : nothing}
              <span class="tab-name">${this._deviceName(device)}</span>
            </button>
          `,
        )}
      </div>
    `;
  }

  protected render() {
    if (!this._config || !this.hass) return nothing;
    const device = this._device;
    const stateObj = this.hass.states[device.entity];
    if (!stateObj) {
      return html`<ha-card>
        ${this._renderSwitcher()}
        <div class="warning">Entity not found: ${device.entity}</div>
      </ha-card>`;
    }
    const name = this._deviceName(device);
    const isOn = this._isOn(device.entity);
    return html`
      <ha-card class="${isOn ? "on" : "off"} ${this._keyboard ? "kb-open" : ""}">
        ${this._renderSwitcher()}
        ${this._showHeader
          ? html`<div class="header">
              <span class="name">${name}</span>
              <span class="state">${stateObj.attributes.app_name ?? stateObj.state}</span>
            </div>`
          : nothing}
        ${this._remoteEntity
          ? nothing
          : html`<div class="warning">
              No remote entity found for ${device.entity}. Set <code>remote_entity</code> in the card config.
            </div>`}
        <div class="rows">${this._rows.map((row) => this._renderRow(row))}</div>
        ${this._keyboard ? this._renderKeyboard(this._keyboard) : nothing}
      </ha-card>
    `;
  }

  static styles = css`
    :host {
      --gtv-btn-size: 56px;
      --gtv-ink: var(--primary-text-color, #1c1c1e);
      --gtv-surface: color-mix(in srgb, var(--gtv-ink) 8%, transparent);
      --gtv-surface-raised: color-mix(in srgb, var(--gtv-ink) 12%, transparent);
      --gtv-surface-pressed: color-mix(in srgb, var(--gtv-ink) 22%, transparent);
      --gtv-accent: var(--primary-color, #0a84ff);
      --gtv-red: #ff3b30;
      --gtv-ease: cubic-bezier(0.2, 0.8, 0.2, 1);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", var(--paper-font-body1_-_font-family, Roboto), sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    ha-card {
      padding: 20px;
      border-radius: var(--ha-card-border-radius, 24px);
      overflow: hidden;
      position: relative;
    }
    /* Room for the keyboard pop-up on a card with only a row or two. */
    ha-card.kb-open {
      min-height: 230px;
    }
    ha-icon {
      --mdc-icon-size: 24px;
      display: inline-flex;
      pointer-events: none;
    }
    .switcher {
      display: flex;
      gap: 4px;
      padding: 4px;
      margin-bottom: 16px;
      border-radius: 999px;
      background: var(--gtv-surface);
      overflow-x: auto;
      scrollbar-width: none;
    }
    .switcher::-webkit-scrollbar {
      display: none;
    }
    .tab {
      flex: 1 1 0;
      min-width: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px 12px;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: var(--secondary-text-color);
      font: inherit;
      font-size: 0.85em;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease;
    }
    .tab ha-icon {
      --mdc-icon-size: 18px;
    }
    .tab-name {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    /* With icons, unselected tabs collapse to icon only so names never get cut off. */
    .tab.has-icon:not(.selected) {
      flex: 0 0 auto;
    }
    .tab.has-icon:not(.selected) .tab-name {
      display: none;
    }
    .tab.selected {
      background: var(--card-background-color, #fff);
      color: var(--gtv-ink);
      box-shadow: 0 1px 4px color-mix(in srgb, #000 18%, transparent);
    }
    .tab:focus-visible {
      outline: 2px solid var(--gtv-accent);
      outline-offset: 1px;
    }
    .dot {
      flex: 0 0 auto;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: color-mix(in srgb, var(--gtv-ink) 25%, transparent);
    }
    .dot.on {
      background: #34c759;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 18px;
    }
    .name {
      font-size: 1.25em;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .state {
      font-size: 0.85em;
      font-weight: 500;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--gtv-surface);
      color: var(--secondary-text-color);
      text-transform: capitalize;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 50%;
    }
    .rows {
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .row {
      display: flex;
      justify-content: space-evenly;
      align-items: center;
      gap: 10px;
    }

    /* Round, translucent buttons with a soft press animation. */
    .btn {
      width: var(--gtv-btn-size);
      height: var(--gtv-btn-size);
      flex: 0 0 auto;
      border-radius: 50%;
      border: none;
      padding: 0;
      background: var(--gtv-surface);
      color: var(--gtv-ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      /* Holding a button shouldn't select text or open the iOS callout. */
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      touch-action: manipulation;
      backdrop-filter: blur(20px) saturate(180%);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
      transition: transform 0.25s var(--gtv-ease), background-color 0.2s ease, filter 0.2s ease;
    }
    .btn:hover:not([disabled]) {
      background: var(--gtv-surface-raised);
    }
    .btn:active:not([disabled]) {
      transform: scale(0.9);
      background: var(--gtv-surface-pressed);
      transition-duration: 0.08s;
    }
    .btn:focus-visible,
    .app:focus-visible {
      outline: 2px solid var(--gtv-accent);
      outline-offset: 2px;
    }
    .btn[disabled],
    .app[disabled],
    input[disabled] {
      opacity: 0.35;
      cursor: not-allowed;
    }
    .btn.active {
      background: var(--gtv-accent);
      color: #fff;
    }
    .btn-power {
      background: var(--gtv-red);
      color: #fff;
    }
    .btn-power:hover:not([disabled]),
    .btn-power:active:not([disabled]) {
      background: var(--gtv-red);
      filter: brightness(1.1);
    }
    .off .btn-power {
      background: var(--gtv-surface);
      color: var(--gtv-red);
    }

    /* Apple TV style clickpad: one disc with four directions and a center. */
    .dpad {
      position: relative;
    }
    /* Optional buttons in the empty space at each corner around the disc. */
    .dpad .corner {
      position: absolute;
      width: 44px;
      height: 44px;
      z-index: 1;
    }
    .corner-top-left,
    .corner-top-right {
      top: 0;
    }
    .corner-bottom-left,
    .corner-bottom-right {
      bottom: 0;
    }
    .corner-top-left,
    .corner-bottom-left {
      left: max(0px, calc(50% - 108px - 52px));
    }
    .corner-top-right,
    .corner-bottom-right {
      right: max(0px, calc(50% - 108px - 52px));
    }
    .clickpad {
      position: relative;
      width: 216px;
      height: 216px;
      margin: 0 auto;
      border-radius: 50%;
      background: var(--gtv-surface);
      box-shadow: inset 0 1px 0 color-mix(in srgb, #fff 18%, transparent);
    }
    .clickpad .pad {
      position: absolute;
      width: 72px;
      height: 72px;
      background: transparent;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      color: color-mix(in srgb, var(--gtv-ink) 70%, transparent);
    }
    .clickpad .pad:hover:not([disabled]) {
      background: transparent;
      color: var(--gtv-ink);
    }
    .clickpad .pad:active:not([disabled]) {
      transform: scale(0.85);
      background: var(--gtv-surface);
    }
    .pad-up {
      top: 4px;
      left: 72px;
    }
    .pad-down {
      bottom: 4px;
      left: 72px;
    }
    .pad-left {
      left: 4px;
      top: 72px;
    }
    .pad-right {
      right: 4px;
      top: 72px;
    }
    .clickpad .pad-ok {
      position: absolute;
      top: 64px;
      left: 64px;
      width: 88px;
      height: 88px;
      background: var(--gtv-surface-raised);
      box-shadow:
        0 1px 3px color-mix(in srgb, #000 15%, transparent),
        inset 0 1px 0 color-mix(in srgb, #fff 20%, transparent);
    }
    .pad-ok .label {
      font-weight: 600;
      font-size: 0.95em;
      letter-spacing: 0.04em;
      color: color-mix(in srgb, var(--gtv-ink) 75%, transparent);
    }

    /* Gesture style: a touch surface like the Google TV and Apple TV phone remotes. */
    .gesturepad {
      position: relative;
      width: 216px;
      height: 216px;
      margin: 0 auto;
      border-radius: 36px;
      background: var(--gtv-surface);
      box-shadow: inset 0 1px 0 color-mix(in srgb, #fff 18%, transparent);
      overflow: hidden;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      -webkit-tap-highlight-color: transparent;
      cursor: grab;
      outline: none;
      transition: background-color 0.2s ease;
    }
    .gesturepad:focus-visible {
      outline: 2px solid var(--gtv-accent);
      outline-offset: 2px;
    }
    .gesturepad.touching {
      cursor: grabbing;
      background: var(--gtv-surface-raised);
    }
    .gesturepad.disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }
    .gp-hint {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font-size: 0.8em;
      letter-spacing: 0.02em;
      color: color-mix(in srgb, var(--gtv-ink) 40%, transparent);
      pointer-events: none;
      transition: opacity 0.25s ease;
    }
    .gp-hint ha-icon {
      --mdc-icon-size: 30px;
    }
    .touching .gp-hint {
      opacity: 0;
    }
    .gp-edge {
      position: absolute;
      display: flex;
      align-items: center;
      justify-content: center;
      color: color-mix(in srgb, var(--gtv-ink) 22%, transparent);
      pointer-events: none;
    }
    .gp-edge-up,
    .gp-edge-down {
      left: 0;
      right: 0;
      height: 34px;
    }
    .gp-edge-up {
      top: 0;
    }
    .gp-edge-down {
      bottom: 0;
    }
    .gp-edge-left,
    .gp-edge-right {
      top: 0;
      bottom: 0;
      width: 34px;
    }
    .gp-edge-left {
      left: 0;
    }
    .gp-edge-right {
      right: 0;
    }
    .gp-edge.flash {
      animation: gp-flash 0.35s ease-out;
    }
    @keyframes gp-flash {
      0% {
        color: var(--gtv-accent);
        background: color-mix(in srgb, var(--gtv-accent) 22%, transparent);
      }
      100% {
        color: color-mix(in srgb, var(--gtv-ink) 22%, transparent);
        background: transparent;
      }
    }
    .gp-dot {
      position: absolute;
      left: var(--gp-x, 50%);
      top: var(--gp-y, 50%);
      width: 56px;
      height: 56px;
      margin: -28px 0 0 -28px;
      border-radius: 50%;
      background: radial-gradient(circle, color-mix(in srgb, var(--gtv-accent) 45%, transparent), transparent 70%);
      opacity: 0;
      transform: scale(0.6);
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .touching .gp-dot {
      opacity: 1;
      transform: scale(1);
    }
    .holding .gp-dot {
      transform: scale(1.6);
    }
    .gp-dot.flash {
      animation: gp-tap 0.3s ease-out;
    }
    @keyframes gp-tap {
      0% {
        opacity: 1;
        transform: scale(0.8);
      }
      100% {
        transform: scale(1.8);
      }
    }

    /* Volume as a segmented capsule. */
    .capsule {
      display: flex;
      align-items: center;
      border-radius: 999px;
      background: var(--gtv-surface);
      padding: 0 4px;
    }
    .capsule .seg {
      width: 72px;
      background: transparent;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      border-radius: 999px;
    }
    .capsule .seg:hover:not([disabled]) {
      background: transparent;
    }
    .capsule .seg:active:not([disabled]) {
      background: var(--gtv-surface);
    }
    .divider {
      width: 1px;
      height: 24px;
      background: color-mix(in srgb, var(--gtv-ink) 15%, transparent);
    }

    /* Control Center style slider: a thick rounded bar that fills. */
    .volume-slider {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .slider {
      position: relative;
      flex: 1;
      height: var(--gtv-btn-size);
      border-radius: 18px;
      overflow: hidden;
      background: var(--gtv-surface);
    }
    .slider input {
      -webkit-appearance: none;
      appearance: none;
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      cursor: pointer;
      background: linear-gradient(to right, var(--gtv-accent) var(--pct), transparent var(--pct));
    }
    .slider input::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 1px;
      height: var(--gtv-btn-size);
      background: transparent;
    }
    .slider input::-moz-range-thumb {
      width: 1px;
      height: var(--gtv-btn-size);
      border: 0;
      background: transparent;
    }
    .slider-icon,
    .slider-value {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      pointer-events: none;
      color: var(--secondary-text-color);
    }
    .slider.filled .slider-icon {
      color: #fff;
    }
    .slider-icon {
      left: 16px;
    }
    .slider-value {
      right: 16px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    /* App tiles: iOS-style app icons with the name underneath. */
    .apps {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
      gap: 14px 4px;
      justify-items: center;
    }
    /* Centered: apps wrap like text and every line, including a short last one, is centered. */
    .apps.centered {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
    }
    .apps.centered .app {
      flex: 0 0 72px;
    }
    .app {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      width: 100%;
      padding: 0;
      border: none;
      background: none;
      color: var(--gtv-ink);
      font: inherit;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }
    .app-icon {
      width: var(--gtv-app-size, 56px);
      height: var(--gtv-app-size, 56px);
      border-radius: 22.5%;
      display: flex;
      align-items: center;
      justify-content: center;
      background:
        linear-gradient(180deg, color-mix(in srgb, #fff 22%, transparent), transparent 60%),
        var(--app-color);
      color: var(--app-text-color, #fff);
      box-shadow:
        0 1px 2px color-mix(in srgb, #000 18%, transparent),
        0 4px 12px -4px color-mix(in srgb, var(--app-color) 60%, transparent);
      transition: transform 0.25s var(--gtv-ease), filter 0.2s ease;
    }
    .app-icon svg {
      width: 52%;
      height: 52%;
    }
    .app-icon ha-icon {
      --mdc-icon-size: 28px;
    }
    .badge {
      font-weight: 800;
      font-size: 1.35em;
      letter-spacing: -0.03em;
    }
    .badge.wide {
      font-size: 0.95em;
      letter-spacing: -0.01em;
    }
    .app-name {
      max-width: 100%;
      font-size: 0.75em;
      font-weight: 500;
      color: var(--secondary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .app:hover:not([disabled]) .app-icon {
      filter: brightness(1.08);
    }
    .app:active:not([disabled]) .app-icon {
      transform: scale(0.92);
      transition-duration: 0.08s;
    }
    /* Keyboard pop-up: a sheet over the card, with the remote dimmed and blurred behind it. */
    .kb-overlay {
      position: absolute;
      inset: 0;
      z-index: 5;
      padding: 16px;
      background: color-mix(in srgb, var(--card-background-color, #fff) 55%, transparent);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
      animation: gtv-fade 0.18s ease-out;
    }
    .keyboard {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 14px;
      border-radius: 22px;
      background: var(--card-background-color, #fff);
      box-shadow:
        0 0 0 1px color-mix(in srgb, var(--gtv-ink) 8%, transparent),
        0 12px 32px -6px color-mix(in srgb, #000 35%, transparent);
      animation: gtv-pop 0.24s var(--gtv-ease);
    }
    @keyframes gtv-fade {
      from {
        opacity: 0;
      }
    }
    @keyframes gtv-pop {
      from {
        opacity: 0;
        transform: translateY(-8px) scale(0.97);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .kb-overlay,
      .keyboard {
        animation: none;
      }
    }
    .keyboard-title {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .keyboard-title > ha-icon {
      color: var(--gtv-accent);
    }
    .keyboard-name {
      flex: 1;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .key.key-close {
      flex: 0 0 36px;
      height: 36px;
    }
    .keyboard-field {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .keyboard input {
      flex: 1;
      min-width: 0;
      height: 44px;
      padding: 0 16px;
      border: none;
      border-radius: 999px;
      background: var(--card-background-color, #fff);
      color: var(--gtv-ink);
      font: inherit;
      font-size: 16px; /* 16px stops iOS from zooming in on focus. */
      outline: none;
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--gtv-ink) 12%, transparent);
    }
    .keyboard input:focus {
      box-shadow: inset 0 0 0 2px var(--gtv-accent);
    }
    .keyboard-keys {
      display: flex;
      justify-content: space-evenly;
      gap: 8px;
    }
    .key {
      flex: 1;
      height: 40px;
      border: none;
      border-radius: 999px;
      background: var(--gtv-surface);
      color: var(--gtv-ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      transition: transform 0.25s var(--gtv-ease), background-color 0.2s ease;
    }
    .key:hover:not([disabled]) {
      background: var(--gtv-surface-raised);
    }
    .key:active:not([disabled]) {
      transform: scale(0.94);
      background: var(--gtv-surface-pressed);
      transition-duration: 0.08s;
    }
    .key:focus-visible {
      outline: 2px solid var(--gtv-accent);
      outline-offset: 2px;
    }
    .key[disabled] {
      opacity: 0.35;
      cursor: not-allowed;
    }
    .key-send {
      flex: 0 0 44px;
      height: 44px;
      background: var(--gtv-accent);
      color: #fff;
    }
    .key-send:hover:not([disabled]),
    .key-send:active:not([disabled]) {
      background: var(--gtv-accent);
      filter: brightness(1.1);
    }
    .warning {
      padding: 0 0 12px;
      color: var(--error-color, #db4437);
    }
  `;
}

declare global {
  interface Window {
    customCards?: Array<Record<string, unknown>>;
  }
  interface HTMLElementTagNameMap {
    "google-tv-remote-card": GoogleTvRemoteCard;
  }
}

// Define the elements only once. The file can be loaded twice, for example when
// an old manual resource and the HACS resource both point at a copy, and a
// second define() would throw and make Home Assistant report the load as failed.
if (!customElements.get("google-tv-remote-card")) {
  customElements.define("google-tv-remote-card", GoogleTvRemoteCard);
}
// Keep dashboards made with the card's earlier name (custom:tcl-remote-card) working.
if (!customElements.get("tcl-remote-card")) {
  customElements.define("tcl-remote-card", class extends GoogleTvRemoteCard {});
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "google-tv-remote-card")) {
  window.customCards.push({
    type: "google-tv-remote-card",
    name: "Google TV Remote Card",
    description: "An iOS-style remote for Google TV and Android TV devices (TCL, Shield, Google TV Streamer, ...)",
    preview: true,
    documentationURL: "https://github.com/YounesN/google-tv-remote-card",
  });
}
