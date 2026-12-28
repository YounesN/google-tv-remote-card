# Google TV Remote Card

[![Home Assistant Marketplace](https://img.shields.io/badge/Home%20Assistant-Marketplace-41BDF5.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=YounesN&repository=google-tv-remote-card&category=plugin)
[![Build](https://github.com/YounesN/google-tv-remote-card/actions/workflows/build.yml/badge.svg)](https://github.com/YounesN/google-tv-remote-card/actions/workflows/build.yml)

A Home Assistant dashboard card that turns your **Google TV or Android TV** device, whether a TV, an NVIDIA Shield or a Google TV Streamer, into a clean, iOS-style remote. Pick the rows you want: buttons, an Apple TV–style clickpad, volume as buttons or a slider, media controls, and one-tap app launchers.

![Google TV Remote Card: device tabs and app icons in light and dark themes](docs/preview.png)

- Works with the built-in **Android TV Remote** integration. No extra add-ons or ADB needed.
- Row-based config: choose exactly which buttons and apps appear, and in what order.
- 29 built-in buttons, 15 built-in apps, plus your own buttons (any Android TV key or Home Assistant script) and apps.
- Follows your Home Assistant theme in light and dark mode.

> Works with any device the Android TV Remote integration supports: TVs running **Google TV or Android TV** (Sony, TCL, Hisense, Philips and others), **NVIDIA Shield**, **Google TV Streamer** and **Chromecast with Google TV**. One card can switch between several devices. Roku, webOS and Tizen TVs use different integrations and aren't supported. This project isn't affiliated with Google, NVIDIA or any TV maker.
>
> Previously called *TCL Remote Card*. Existing `custom:tcl-remote-card` dashboards keep working.

---

## Contents

1. [Pair your TV with Home Assistant](#1-pair-your-tv-with-home-assistant)
2. [Install the card](#2-install-the-card)
3. [Add the card to a dashboard](#3-add-the-card-to-a-dashboard)
4. [Configuration](#configuration)
5. [Troubleshooting](#troubleshooting)

---

## 1. Pair your TV with Home Assistant

These steps say "TV", but they're the same for a Shield or a Google TV Streamer. The card talks to your TV through Home Assistant's official [Android TV Remote](https://www.home-assistant.io/integrations/androidtv_remote/) integration, which uses the same protocol as the Google TV app on your phone.

### Before you start

- Your TV and Home Assistant must be on the **same network**.
- Turn the TV **on** and keep it on the home screen during pairing.
- Write down the TV's IP address: on the TV, open **Settings → Network & Internet**, select your network, and look for **IP address**. Giving the TV a fixed address (a DHCP reservation in your router) prevents it from dropping out later.

### Pair

1. In Home Assistant, go to **Settings → Devices & services**.
2. Your TV is often discovered automatically and shows up under **Discovered**. Click **Add** on it. If it doesn't appear, click **+ Add integration**, search for **Android TV Remote**, and enter the TV's IP address.
3. A **pairing code** appears on the TV screen (6 characters, letters and numbers).
4. Type the code into Home Assistant and click **Submit**.
5. Pick an area for the TV and finish.

Home Assistant now has two entities for your TV, for example:

| Entity | Used by the card for |
| --- | --- |
| `media_player.living_room_tv` | Power, current app, volume slider |
| `remote.living_room_tv` | Button presses and launching apps |

You only give the card the `media_player`. It finds the matching `remote` automatically.

### Let Home Assistant turn the TV on

When a TV is off it may also turn off its network connection, and then Home Assistant can't wake it. To keep the power button working, enable the TV's network standby option. Its name varies by brand and model. On most Google TVs, look under **Settings → System → Power & energy** for something like **Network standby**, **Wake on network**, or **Turn on with Chromecast**.

### Optional: app shortcuts in the integration

Under **Settings → Devices & services → Android TV Remote → Configure**, you can give apps friendly names and icons. This doesn't affect the card. The card has its own app list (see [Apps](#apps)).

---

## 2. Install the card

### Marketplace (recommended)

On Home Assistant 2026.11 and newer, the Marketplace replaces HACS, and the card is in its catalog. Click this button to open the card in your own Home Assistant:

[![Open your Home Assistant instance and show this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=YounesN&repository=google-tv-remote-card&category=plugin)

Or find it yourself:

1. Go to **Settings → Marketplace**. You need an administrator account.
2. On your first visit, read the notice and select **I understand the risks and agree**.
3. Search for **Google TV Remote Card** and select **Install**.
4. Reload your browser.

The Marketplace adds the card to your dashboard resources for you. If you manage resources in YAML, add `/local/community/google-tv-remote-card/google-tv-remote-card.js` as a `module` resource yourself.

Already installed it with HACS? You don't need to do anything. Home Assistant moves it to the Marketplace when you update to 2026.11, and it keeps getting updates.

### Older Home Assistant (HACS)

Before 2026.11, install it through HACS:

1. Open **HACS** in Home Assistant.
2. Search for **Google TV Remote Card** and open it.
3. Click **Download**, then **Download** again to confirm.
4. Reload your browser when prompted.

### Custom repository (fallback)

If the card doesn't show up when you search, add the repository by its link:

- **Marketplace:** in **Settings → Marketplace**, select **Add from link** and enter `https://github.com/YounesN/google-tv-remote-card`. This needs your Home Assistant connected to GitHub (by device sign-in). Then install it as above.
- **HACS:** click the **⋮** menu in the top right → **Custom repositories**, add `https://github.com/YounesN/google-tv-remote-card` with type **Dashboard**, and click **Add**. Then search for the card and download it.

### Manual

1. Download `google-tv-remote-card.js` from the [latest release](https://github.com/YounesN/google-tv-remote-card/releases/latest).
2. Copy it to `/config/www/google-tv-remote-card.js`.
3. Go to **Settings → Dashboards → ⋮ → Resources → + Add resource**, enter `/local/google-tv-remote-card.js`, and choose **JavaScript module**.
4. Reload your browser.

---

## 3. Add the card to a dashboard

Edit a dashboard, click **+ Add card**, and search for **Google TV Remote Card**. Or add a **Manual** card with:

```yaml
type: custom:google-tv-remote-card
entity: media_player.living_room_tv
```

Everything can be set up in the **visual editor**: pick one or more devices, then add, remove, reorder and change rows (buttons, D-pad, volume buttons or slider, media controls, apps). Rows with custom buttons or apps, and per-device tab names and icons, are edited in the code editor.

The minimal config gives you the default layout: power / input / home / back, the clickpad, volume buttons, media controls, and Netflix, YouTube, Prime Video and Disney+.

---

## Configuration

| Option | Required | Description |
| --- | --- | --- |
| `entity` | yes\* | The TV's `media_player` entity. |
| `entities` | yes\* | Several devices to switch between. See [Multiple devices](#multiple-devices). |
| `remote_entity` | no | The TV's `remote` entity. Only needed if the card can't find it by itself. |
| `name` | no | Title shown on the card. Defaults to the TV's name. |
| `show_header` | no | Set to `false` to hide the title and current app. |
| `rows` | no | The rows of the remote, top to bottom. See below. Defaults to the layout above. |

\* Set `entity`, `entities`, or both.

### Multiple devices

One card can control several devices. They appear as tabs at the top, and a green dot shows which ones are on. Each browser remembers the last tab you picked.

<img src="docs/preview-multi.png" alt="Device tabs" width="360">

```yaml
type: custom:google-tv-remote-card
entities:
  - entity: media_player.living_room_tv
    name: Living room
    icon: mdi:television
  - entity: media_player.shield
    name: Shield
    icon: mdi:play-box-outline
  - media_player.bedroom_streamer      # just the entity works too
rows:
  - [power, source, home, back]
  - dpad
  - volume: slider
  - apps: [netflix, youtube, plex]
```

Each device accepts `entity`, `name`, `icon` and `remote_entity`. All devices share the same `rows`. When devices have icons, the tabs that aren't selected shrink to just the icon, so long names never get cut off.

### Rows

Each entry in `rows` is one row of the remote:

| Row | What it shows |
| --- | --- |
| `[power, source, home, back]` | A row with any buttons you list (see [Buttons](#buttons)). |
| `dpad` | The round clickpad: up, down, left, right and OK. Optional buttons can go in its corners, see [D-pad corners](#d-pad-corners). Add `style: gesture` for a swipe touchpad instead, see [Gesture D-pad](#gesture-d-pad). |
| `volume: buttons` | Volume down, mute and volume up in one pill. Shorthand: `volume`. |
| `volume: slider` | A volume slider with a mute button. Shorthand: `volume_slider`. |
| `media` | Rewind, play/pause, fast forward. |
| `apps: [netflix, youtube]` | App tiles, centered (see [Apps](#apps) and [Centered apps](#centered-apps)). Shorthand `apps` shows the four defaults. |
| `buttons: [...]` | Same as a plain list. Handy when mixing in custom buttons. |
| `power` (any button name) | That single button on its own row. |

<img src="docs/preview-row-options.png" alt="The default D-pad, a D-pad with a button in every corner, and a D-pad with Back in one corner and left-aligned apps" width="720">

#### D-pad corners

The clickpad has room for a small button in each of its four corners: `top_left`, `top_right`, `bottom_left` and `bottom_right`. They're empty by default. To add buttons, list the corners you want under `dpad`.

```yaml
rows:
  - dpad:
      top_left: back
      top_right: home
      bottom_left: menu
      bottom_right: settings
```

Each corner takes any [button name](#buttons) or a [custom button](#custom-buttons). Corners you leave out stay empty, so `dpad: { top_left: back }` adds just a Back button. Corners can also be picked in the visual editor.

#### Gesture D-pad

Prefer swiping, like the Google TV phone app? Set `style: gesture` and the clickpad becomes a touch surface:

- **Swipe** up, down, left or right to move one step. Swipe to an edge and hold to keep moving.
- **Tap** the center for OK, or tap an edge arrow to step in that direction.
- **Hold** still for about half a second for a long press of OK (opens the menu for the item you're on).
- **Swipe to an edge and keep your finger there** to keep moving that way, handy in long lists.

```yaml
rows:
  - dpad:
      style: gesture
      toggle: true
      top_left: back
      top_right: home
```

Corner buttons work the same as with the clickpad. Add `toggle: true` (or place the `dpad_toggle` button in any row or corner) to show a switch button that flips between clickpad and gesture modes on the fly and remembers the choice per browser. With a keyboard, the arrow keys and Enter also work once the touchpad is focused. The style and toggle can be picked in the visual editor too.

#### Centered apps

App tiles are centered, including a shorter last line. Add `center: false` to line them up from the left instead. The visual editor has a switch for it too.

```yaml
rows:
  - apps: [netflix, youtube, plex]
    center: false
```

### Example

```yaml
type: custom:google-tv-remote-card
entity: media_player.living_room_tv
name: Living Room
rows:
  - [power, source, home, back, menu]
  - volume: slider
  - dpad
  - [previous, play_pause, next]
  - apps: [netflix, youtube, plex, spotify, hulu, max]
```

### Buttons

| Name | Does | | Name | Does |
| --- | --- | --- | --- | --- |
| `power` | Turn TV on/off | | `volume_up` | Volume up |
| `source` | Input / source menu | | `volume_down` | Volume down |
| `home` | Home screen | | `mute` | Mute |
| `back` | Back | | `channel_up` | Channel up |
| `menu` | Menu | | `channel_down` | Channel down |
| `settings` | Settings | | `play_pause` | Play / pause |
| `info` | Info | | `play` | Play |
| `guide` | Program guide | | `pause` | Pause |
| `search` | Search | | `stop` | Stop |
| `assistant` | Google Assistant | | `rewind` | Rewind |
| `captions` | Subtitles | | `fast_forward` | Fast forward |
| `up` `down` `left` `right` `ok` | Navigation | | `previous` / `next` | Previous / next track |
| `keyboard` | Type text, then send it all at once | | `keyboard_live` | Type on the TV letter by letter |
| `dpad_toggle` | Switch D-pad between clickpad and gesture modes | | | |

#### Holding buttons

Buttons work like a real remote when you hold them:

- **Arrows, volume, channel, rewind and fast forward repeat** while held. The next repeat waits until the TV got the last one, so letting go stops right away.
- **Other keys send a long press** (the key held down for a second), the same as holding the button on the physical remote. For example, holding `ok` opens the options for the item you're on.
- **Holding `power` opens the TV's power menu** (restart, sleep, turn off). A tap still turns the TV on or off.

The keyboard buttons don't do anything extra when held.

#### Typing on the TV

The two keyboard buttons open a text box in a pop-up over the card. Use them in any search or text field on the TV: select the field with the remote first, then type.

- `keyboard` sends what you typed as one piece of text when you press **Send** (or Enter on your keyboard). This is the quickest way to search for a title.
- `keyboard_live` sends each letter as you type it, and deleting in the box deletes on the TV. Use it when the TV suggests results as you type.

Both have a **Delete** key and an **Enter** key that submits the field on the TV. Close the pop-up with its close button, by tapping outside it, or with Escape.

```yaml
rows:
  - [power, home, back, keyboard, keyboard_live]
```

Typing needs **Enable IME** turned on, which is the default. You'll find it under **Settings → Devices & services → Android TV Remote → Configure**.

#### Custom buttons

Send any Android TV key, or call any Home Assistant service:

```yaml
rows:
  - buttons:
      - channel_down
      - icon: mdi:numeric-1
        name: "1"
        command: "1"                 # an Android TV key code
      - icon: mdi:movie-open
        name: Movie mode
        service: script.movie_mode   # any service
        data: {}
      - channel_up
```

Holding a custom button with a `command` sends a long press of that key. You can change what holding it does:

```yaml
rows:
  - buttons:
      - icon: mdi:numeric-1
        command: "1"
        repeat: true                 # repeat while held, instead of a long press
      - icon: mdi:television-guide
        command: GUIDE
        hold_command: MENU           # send a different key when held
      - icon: mdi:movie-open
        service: script.movie_mode
        hold_service: script.lights_off   # call a service when held
        hold_data: {}
```

`repeat` also works with `service`. A custom button with only a `service` does nothing extra when held, unless you give it `hold_command` or `hold_service`.

`command` is sent with `remote.send_command`, so any key the [Android TV Remote integration](https://www.home-assistant.io/integrations/androidtv_remote/#remote) supports works (for example `PROG_RED`, `DVR`, `KEYCODE_TV`). Icons come from [Material Design Icons](https://pictogrammers.com/library/mdi/).

### Apps

| Name | | Name | | Name |
| --- | --- | --- | --- | --- |
| `netflix` | | `max` (HBO Max) | | `spotify` |
| `youtube` | | `apple_tv` | | `twitch` |
| `youtube_music` | | `paramount_plus` | | `crunchyroll` |
| `prime_video` | | `peacock` | | `google_tv` |
| `disney_plus` | | `hulu` | | `plex` |

Built-in apps show their logo on a colored tile, like app icons on a phone. Logos come from [Simple Icons](https://simpleicons.org) (CC0). Apps without a free logo (Prime Video, Disney+, Hulu, Peacock) show a short text badge. All logos are trademarks of their owners and are only used to identify each app.

#### Custom apps

Any installed app can be added with a deep link or its package name. Deep links are the most reliable:

- An app's own link, such as `plex://`, `netflix://` or `vnd.youtube://`, opens that app directly.
- A web link (`https://…`) also works, but some TVs ask whether to open it in the app or in a browser. Pick the app and choose **Always** to stop the question.
- A package name, such as `org.xbmc.kodi`, is launched through the Play Store. Because of a Play Store change, many TVs now ignore this without any error, so use it only for apps that have no deep link.

```yaml
rows:
  - apps:
      - netflix
      - name: Kodi
        activity: org.xbmc.kodi
        color: "#17b2e7"       # tile color (optional)
        text_color: "#ffffff"  # label color (optional)
        icon: mdi:kodi         # icon on the tile (optional, defaults to the first letter)
```

**Finding an app's package name:** open the app on the TV, then in Home Assistant go to **Developer tools → States**, find your `media_player`, and read its `app_id` attribute.

### Styling

The card follows your theme. To fine-tune it, set these CSS variables in your theme (or with [card-mod](https://github.com/thomasloven/lovelace-card-mod)):

| Variable | Default | Effect |
| --- | --- | --- |
| `--gtv-btn-size` | `56px` | Size of round buttons |
| `--gtv-accent` | theme primary color | Volume slider fill |
| `--gtv-red` | `#ff3b30` | Power button color |
| `--gtv-app-size` | `56px` | Size of app icons |

---

## Troubleshooting

**No pairing code appears on the TV.** Make sure the TV is on and awake, then try again. Restarting the TV usually helps. On some TVs the *Android TV Remote Service* app needs an update from the Play Store.

**The card says "No remote entity found".** Check that the Android TV Remote integration created a `remote.` entity for the TV, then set it with `remote_entity:`.

**Buttons work but the power button can't turn the TV on.** Enable network standby on the TV (see [Let Home Assistant turn the TV on](#let-home-assistant-turn-the-tv-on)).

**An app tile does nothing.** The TV can ignore a launch without telling Home Assistant, so no error appears. Test the link in **Developer tools → Actions** with `remote.turn_on` and an `activity`. Try the app's own link first (see [Custom apps](#custom-apps)), then its `https://` link. When one works, add it as a custom app with that `activity`. If Home Assistant itself can't send the command, the card shows a message at the bottom of the screen.

**Typed text doesn't show up on the TV.** Select a text field on the TV first, so its on-screen keyboard is open. Check that **Enable IME** is on in the integration's options (see [Typing on the TV](#typing-on-the-tv)). Some apps use their own on-screen keyboard and ignore typed text; the TV's search usually works.

**The TV became unavailable after a router change.** Its IP address probably changed. Give it a fixed address in your router. If it still doesn't reconnect, delete the integration entry and pair again.

**The card doesn't show up after installing.** Clear your browser cache or reload with the cache disabled. In the Home Assistant mobile app, use **Settings → Companion app → Debugging → Reset frontend cache**.

---

## Development

```bash
npm install
npm run build      # outputs dist/google-tv-remote-card.js
npm run watch      # rebuild on change
npm run typecheck
```

## License

[MIT](LICENSE)
