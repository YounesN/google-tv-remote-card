import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import {
  DPAD_CORNERS,
  resolveDevices,
  resolveKeyboardConfig,
  resolveRows,
  type ResolvedApp,
  type ResolvedButton,
  type ResolvedKeyboardConfig,
  type ResolvedRow,
} from "./config";
import { BUTTONS } from "./presets";
import "./editor";
import type { DeviceConfig, DpadCorner, HomeAssistant, GoogleTvRemoteCardConfig } from "./types";

export const CARD_VERSION = "0.5.0";

type TextDelta = { removed: number; added: string };

/** The characters that changed between two values, counted in code points. */
function textDelta(before: string, after: string): TextDelta {
  const a = Array.from(before);
  const b = Array.from(after);
  let prefix = 0;
  const maxPrefix = Math.min(a.length, b.length);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  const maxSuffix = Math.min(a.length - prefix, b.length - prefix);
  while (suffix < maxSuffix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  return {
    removed: a.length - prefix - suffix,
    added: b.slice(prefix, b.length - suffix).join(""),
  };
}

console.info(
  `%c GOOGLE-TV-REMOTE-CARD %c v${CARD_VERSION} `,
  "color: white; background: #4285f4; font-weight: 700;",
  "color: #4285f4; background: white; font-weight: 700;",
);

export class GoogleTvRemoteCard extends LitElement {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: GoogleTvRemoteCardConfig;
  @state() private _rows: ResolvedRow[] = [];
  @state() private _devices: DeviceConfig[] = [];
  @state() private _selected = 0;
  /** Volume the user is dragging to, shown until the TV reports back. */
  @state() private _pendingVolume?: number;
  @state() private _keyboardOpenRow?: number;
  private _keyboard?: ResolvedKeyboardConfig;
  /** Text we believe is in the TV field: exactly what this card has sent. */
  private readonly _keyboardSent = new Map<number, string>();
  private readonly _keyboardActive = new Map<number, Promise<void>>();
  private readonly _keyboardPending = new Map<number, boolean>();
  private _keyboardEpoch = 0;
  private _lastKeyboardContext?: string;
  private _keyboardWarned = false;
  private _keyboardWarnTimer?: number;

  public setConfig(config: GoogleTvRemoteCardConfig): void {
    if (!config) throw new Error("Invalid configuration");
    // Both throw a readable error for invalid config, which HA shows in the card.
    this._devices = resolveDevices(config);
    this._rows = resolveRows(config);
    this._keyboard = resolveKeyboardConfig(config.keyboard);
    this._config = { ...config };
    const saved = this._loadSelection();
    this._selected = saved !== undefined && saved < this._devices.length ? saved : 0;
    this._pendingVolume = undefined;
    this._lastKeyboardContext = undefined;
    this._resetKeyboards();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._resetKeyboards();
  }

  /** The device currently shown. */
  private get _device(): DeviceConfig {
    return this._devices[this._selected] ?? this._devices[0];
  }

  private get _storageKey(): string {
    return `google-tv-remote-card:${this._devices.map((d) => d.entity).join(",")}`;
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
    this._resetKeyboards();
    this._lastKeyboardContext = undefined;
    this._selected = index;
    this._pendingVolume = undefined;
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
    // Reset typed text when the app or playback state changes, so a later
    // backspace cannot turn into BACK in a screen that no longer has a field.
    if (changed.has("hass") && this.hass && this._config && this._devices.length) {
      const state = this.hass.states[this._device.entity];
      const context = state ? `${state.attributes.app_name ?? ""}|${state.state}` : "";
      if (this._lastKeyboardContext !== undefined && context !== this._lastKeyboardContext) {
        this._resetKeyboards();
      }
      this._lastKeyboardContext = context;
    }
    // Drop the optimistic slider value once HA reports the new volume.
    if (changed.has("hass") && this._pendingVolume !== undefined && this._config && this.hass) {
      const level = this.hass.states[this._device.entity]?.attributes.volume_level;
      if (typeof level === "number" && Math.abs(level - this._pendingVolume) < 0.011) this._pendingVolume = undefined;
    }
  }

  private _haptic(): void {
    this.dispatchEvent(new CustomEvent("haptic", { detail: "light", bubbles: true, composed: true }));
  }

  /** Shows a Home Assistant toast at the bottom of the screen. */
  private _toast(message: string): void {
    this.dispatchEvent(new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }));
  }

  /** Runs a service call and shows a toast if it fails, instead of failing silently. */
  private async _call(what: string, run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch (err: any) {
      const reason = err?.message ?? err?.error?.message ?? String(err);
      this._toast(`${what} failed: ${reason}`);
      console.warn(`google-tv-remote-card: ${what} failed`, err);
    }
  }

  private async _press(button: ResolvedButton): Promise<void> {
    if (!this.hass || !this._config) return;
    this._haptic();
    const hass = this.hass;
    const remote = this._remoteEntity;
    await this._call(button.name, async () => {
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

  private _renderButton(
    button: ResolvedButton,
    extraClass = "",
    onPress?: () => void,
  ): TemplateResult {
    const needsRemote = (!!button.command && !button.service && !button.builtin) || button.key === "keyboard";
    const disabled = needsRemote && !this._remoteEntity;
    return html`
      <button
        class="btn ${extraClass} btn-${button.key}"
        title=${button.name}
        aria-label=${button.name}
        ?disabled=${disabled}
        @click=${() => (onPress ? onPress() : this._press(button))}
      >
        ${button.key === "ok" ? html`<span class="label">OK</span>` : html`<ha-icon .icon=${button.icon}></ha-icon>`}
      </button>
    `;
  }

  private _renderDpad(corners: Partial<Record<DpadCorner, ResolvedButton>>): TemplateResult {
    const b = (key: string): ResolvedButton => ({ key, ...BUTTONS[key] });
    return html`
      <div class="dpad">
        ${DPAD_CORNERS.map((corner) => {
          const button = corners[corner];
          return button ? this._renderButton(button, `corner corner-${corner.replace("_", "-")}`) : nothing;
        })}
        <div class="clickpad">
          ${this._renderButton(b("up"), "pad pad-up")} ${this._renderButton(b("left"), "pad pad-left")}
          ${this._renderButton(b("right"), "pad pad-right")} ${this._renderButton(b("down"), "pad pad-down")}
          ${this._renderButton(b("ok"), "pad-ok")}
        </div>
      </div>
    `;
  }

  private _keyboardInput(index: number): HTMLInputElement | null {
    const root = this.renderRoot;
    return root ? root.querySelector<HTMLInputElement>(`input[data-keyboard-index="${index}"]`) : null;
  }

  private _onKeyboardInput(index: number): void {
    if (this._keyboard?.mode !== "live") return;
    void this._flushKeyboard(index);
  }

  private _onKeyboardKeyDown(index: number, ev: KeyboardEvent): void {
    if (ev.key !== "Enter") return;
    ev.preventDefault();
    if (this._keyboard?.mode === "send") {
      void this._sendKeyboardText(index);
    } else {
      (ev.currentTarget as HTMLInputElement | null)?.blur();
    }
  }

  private async _sendKeyboardText(index: number): Promise<void> {
    const config = this._keyboard;
    const input = this._keyboardInput(index);
    const remote = this._remoteEntity;
    if (!config || !input || !remote) return;
    const text = input.value;
    if (!text) return;
    this._haptic();
    await this._sendRemoteCommand(`text:${text}`, remote);
    this._keyboardSent.set(index, (this._keyboardSent.get(index) ?? "") + text);
    if (config.clearOnSend) input.value = "";
  }

  private _clearKeyboardOnTv(index: number): void {
    const config = this._keyboard;
    const remote = this._remoteEntity;
    const sent = this._keyboardSent.get(index) ?? "";
    const count = Array.from(sent).length;
    const active = this._keyboardActive.get(index);
    this._keyboardEpoch++;
    this._keyboardActive.delete(index);
    this._keyboardPending.delete(index);
    const input = this._keyboardInput(index);
    if (input) input.value = "";
    this._keyboardSent.set(index, "");
    this._haptic();
    if (!config || !remote || !count) return;
    void (async () => {
      if (active) await active.catch(() => undefined);
      if (config.clearMode === "hold") {
        await this._sendRemoteCommand("DEL", remote, { hold_secs: config.clearHold });
      } else {
        const delay = count > 1 ? config.clearDuration / count : 0;
        await this._sendRemoteCommand("DEL", remote, { num_repeats: count, delay_secs: delay });
      }
    })();
  }

  private _openKeyboardRow(index: number): void {
    this._keyboardOpenRow = index;
    void this.updateComplete.then(() => this._keyboardInput(index)?.focus());
  }

  private _closeKeyboardRow(index: number): void {
    if (this._keyboardOpenRow === index) this._keyboardOpenRow = undefined;
  }

  private _flushKeyboard(index: number): Promise<void> {
    if (this._keyboard?.mode !== "live") return Promise.resolve();
    const active = this._keyboardActive.get(index);
    if (active) {
      this._keyboardPending.set(index, true);
      return active;
    }
    const input = this._keyboardInput(index);
    const remote = this._remoteEntity;
    if (!input || !remote) return Promise.resolve();

    const epoch = this._keyboardEpoch;
    const run = (async () => {
      let again = true;
      while (again) {
        if (this._keyboardEpoch !== epoch) return;
        this._keyboardPending.set(index, false);
        const value = input.value;
        const sent = this._keyboardSent.get(index) ?? "";
        if (value !== sent) {
          const delta = textDelta(sent, value);
          this._keyboardSent.set(index, value);
          for (let i = 0; i < delta.removed; i++) {
            if (this._keyboardEpoch !== epoch) return;
            await this._sendRemoteCommand("DEL", remote);
          }
          if (delta.added && this._keyboardEpoch === epoch) {
            await this._sendRemoteCommand(`text:${delta.added}`, remote);
          }
        }
        again = this._keyboardPending.get(index) === true;
      }
    })();
    this._keyboardActive.set(index, run);
    void run.finally(() => {
      if (this._keyboardActive.get(index) === run) this._keyboardActive.delete(index);
    });
    return run;
  }

  private async _sendRemoteCommand(
    command: string,
    remote = this._remoteEntity,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    if (!this.hass || !remote) return;
    const hass = this.hass;
    try {
      await hass.callService("remote", "send_command", { entity_id: remote, command, ...extra });
    } catch (err: any) {
      const reason = err?.message ?? err?.error?.message ?? String(err);
      if (!this._keyboardWarned) {
        this._keyboardWarned = true;
        this._toast(`Typing failed: ${reason}`);
        if (this._keyboardWarnTimer !== undefined) window.clearTimeout(this._keyboardWarnTimer);
        this._keyboardWarnTimer = window.setTimeout(() => {
          this._keyboardWarnTimer = undefined;
          this._keyboardWarned = false;
        }, 5000);
      }
      console.warn("google-tv-remote-card: typing failed", err);
    }
  }

  private _resetKeyboards(): void {
    this._keyboardEpoch++;
    this._keyboardOpenRow = undefined;
    this._keyboardSent.clear();
    this._keyboardActive.clear();
    this._keyboardPending.clear();
    if (this._keyboardWarnTimer !== undefined) {
      window.clearTimeout(this._keyboardWarnTimer);
      this._keyboardWarnTimer = undefined;
    }
    this._keyboardWarned = false;
    const root = this.renderRoot;
    if (root) {
      root.querySelectorAll<HTMLInputElement>("input[data-keyboard-index]").forEach((input) => {
        input.value = "";
      });
    }
  }

  private _renderKeyboardInput(index: number): TemplateResult {
    const config = this._keyboard;
    if (!config) return html``;
    const disabled = !this._remoteEntity;
    return html`
      <div class="row keyboard-row">
        <label class="keyboard-field ${disabled ? "disabled" : ""}">
          <ha-icon class="keyboard-icon" .icon=${"mdi:keyboard"}></ha-icon>
          <input
            type="text"
            data-keyboard-index=${index}
            .placeholder=${config.placeholder}
            aria-label=${config.placeholder}
            ?disabled=${disabled}
            autocapitalize="none"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint=${config.mode === "send" ? "send" : "done"}
            @input=${() => this._onKeyboardInput(index)}
            @keydown=${(ev: KeyboardEvent) => this._onKeyboardKeyDown(index, ev)}
          />
        </label>
        ${config.clearButton
          ? html`
              <button
                class="btn keyboard-action"
                title="Clear text on TV"
                aria-label="Clear text on TV"
                ?disabled=${disabled}
                @click=${() => this._clearKeyboardOnTv(index)}
              >
                <ha-icon .icon=${"mdi:delete-sweep"}></ha-icon>
              </button>
            `
          : nothing}
        ${config.mode === "send"
          ? html`
              <button
                class="btn keyboard-action"
                title="Send text"
                aria-label="Send text"
                ?disabled=${disabled}
                @click=${() => void this._sendKeyboardText(index)}
              >
                <ha-icon .icon=${"mdi:send"}></ha-icon>
              </button>
            `
          : nothing}
        <button
          class="btn keyboard-action keyboard-close"
          title="Close keyboard"
          aria-label="Close keyboard"
          @click=${() => this._closeKeyboardRow(index)}
        >
          <ha-icon .icon=${"mdi:chevron-down"}></ha-icon>
        </button>
      </div>
    `;
  }

  private _renderVolumeButtons(): TemplateResult {
    const b = (key: string): ResolvedButton => ({ key, ...BUTTONS[key] });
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

  private _renderRow(row: ResolvedRow, index: number): TemplateResult {
    switch (row.type) {
      case "buttons":
        if (this._keyboardOpenRow === index) return this._renderKeyboardInput(index);
        return html`<div class="row">${row.buttons.map((b) =>
          this._renderButton(
            b,
            "",
            b.key === "keyboard" ? () => this._openKeyboardRow(index) : undefined,
          ),
        )}</div>`;
      case "dpad":
        return this._renderDpad(row.corners);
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
      <ha-card class=${isOn ? "on" : "off"}>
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
        <div class="rows">${this._rows.map((row, index) => this._renderRow(row, index))}</div>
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

    /* Text input that opens the phone keyboard and sends text to the TV. */
    .keyboard-row {
      justify-content: stretch;
      gap: 8px;
      min-width: 0;
      animation: keyboard-expand 0.2s var(--gtv-ease);
    }
    @keyframes keyboard-expand {
      from {
        opacity: 0;
        transform: scaleX(0.96);
      }
      to {
        opacity: 1;
        transform: scaleX(1);
      }
    }
    .keyboard-field {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 8px;
      height: var(--gtv-btn-size);
      padding: 0 16px;
      border-radius: 999px;
      background: var(--gtv-surface);
      color: var(--gtv-ink);
      cursor: text;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.2s ease, box-shadow 0.2s ease;
    }
    .keyboard-field:focus-within {
      background: var(--gtv-surface-raised);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--gtv-accent) 35%, transparent);
    }
    .keyboard-field.disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }
    .keyboard-icon {
      --mdc-icon-size: 22px;
      flex: 0 0 auto;
      color: var(--secondary-text-color);
    }
    .keyboard-field input {
      flex: 1;
      min-width: 0;
      height: 100%;
      padding: 0;
      border: none;
      outline: none;
      background: transparent;
      color: var(--gtv-ink);
      font: inherit;
      font-size: max(16px, 0.95em);
    }
    .keyboard-field input::placeholder {
      color: var(--secondary-text-color);
      opacity: 0.8;
    }
    .keyboard-action {
      width: 48px;
      height: 48px;
      flex: 0 0 auto;
    }
    .keyboard-close {
      width: 40px;
      height: 40px;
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
