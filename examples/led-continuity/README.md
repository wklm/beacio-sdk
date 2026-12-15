# Blink an LED

[Open the demo](https://wklm.github.io/beacio-sdk/?v=2.2.4.1) on an iPhone with [beacio](https://beacio.com),
the Safari extension that brings Web Bluetooth to iOS.

**Returning to the demo?** Close older tabs and check this site’s background settings in beacio for any previous program. Older versions could stop a different background connection. Open the link above and look for **Use one tab** under **Good to know** before starting.

Choose how to blink the LED.

- **Foreground only.** The page sends each on and off itself. Safari slows it, then pauses it, when the page is hidden.
- **Background continuity.** The page hands beacio a tiny program, and beacio keeps blinking while the page is hidden or the phone is locked.

**Use the emulator below or a verified, noncritical LED.** A device advertising `FFF0` might speak a different protocol. Confirm that `FFF1` accepts `01` for on and `00` for off before allowing writes.

## Step by step

1. **For Background continuity, open the beacio app first.** You see the beacio app. Come back to Safari and tap Start blinking within 10 minutes. Background continuity works from iOS 26. Foreground only works without the app.
2. **Tap Connect and choose your LED** (or **EmulatedPeripheral**). The page listens and reads without sending commands.
3. **Choose Foreground only or Background continuity.** Use one tab. This site's pages, [tap to record](../tap-to-record) included, share one background connection. Background continuity can keep writing for hours after you close Safari.
4. **Tap Start blinking** to approve the selected mode for this LED. In background mode, wait for the page to show step 5 before leaving. You can tap Stop while the request is pending.
5. **Leave Safari or lock the phone.** Watch the LED. The foreground timer slows and can pause. Background continuity aims to change the LED every two seconds.
6. **Come back to the page.** You see the lamp catch up. Coming back does not stop a background program.
7. **Tap Stop.** This ends the timer or checks and removes the registered program. The page sends off only on the original connection.

**Reopened the page?** The banner offers Stop for the saved program. If a status check is still pending, Start checks local storage and offers Stop first. In Safari, use Page Menu → beacio → Enable Web Bluetooth if asked, then retry Stop. Stopping a saved program leaves the LED in its last state. To switch it off, connect to that LED, choose Foreground only, tap Start blinking and then Stop.

**Can't confirm Stop?** Foreground Stop ends this page’s timer and can switch the LED off. An unverified background connection can keep writing. Retry Stop for a saved program or check this site's background settings in beacio. Use those settings if you changed tabs, used another app here, cleared site data or started a program in a version of this demo that did not save its registration.

## Who does what

![Who does what: this page starts and stops a blink program, the beacio app sends on and off to the LED every 2 seconds, and the LED reports each value back.](flow.svg)

In Foreground only, the page sends every blink itself, through beacio. In Background continuity,
it hands the beacio app one small program, and the app keeps it going.

## Why the page alone stops

![Timeline: while the page is visible, the page and the beacio program blink alike, 2 seconds on and 2 seconds off. When the page is hidden, its own timer slows down and then pauses, while the beacio program keeps the same rhythm.](timeline.svg)

A sketch, not a measurement: how soon Safari slows and pauses a hidden page varies.

## Good to know

- **2 s on, 2 s off.** 2000 ms is the time between commands and beacio's current minimum, not an iOS limit.
  A faster program is rejected, not slowed down.
- **Leaving Safari does not unregister a program.** Keep access to the site and to beacio’s background settings until you verify Stop.
- **Best effort.** If iOS ends the beacio app or the Bluetooth link drops, blinks can be late or missed.
- **Twice is fine.** While beacio runs, a notified value can arrive twice. The lamp shows the value,
  not a count, so it stays right.

## How the code works

[`index.html`](index.html) loads [`app.js`](app.js) and [`blink.js`](blink.js) directly. No build or library is required. Standard Web Bluetooth handles the chooser, GATT, reads, notifications and foreground writes. The beacio Safari extension provides `navigator.bluetooth` on iPhone and iPad. Background continuity works from iOS 26. It also needs the companion app, opened in the 10 minutes before Start, and a [website pass](https://beacio.com/docs#registered-websites).

- `connect()` calls `navigator.bluetooth.requestDevice()` directly from the tap. It attaches the listener before `startNotifications()`, handles an immediate value, and discards stale reads, listeners and timers on disconnect. Reconnecting gets fresh GATT objects.
- `startForegroundBlinking()` writes alternating commands every two seconds, skipping a tick when another operation is pending. Stop clears the timer and waits for that operation.
- `startBackgroundBlinking()` checks `window.beacioIOS.backgroundSync.getRegistrations()` before calling `requestBackgroundConnection({ deviceId, program })`. It refuses to replace an existing connection. The companion runs the same two frames with a uniform 2000 ms timer.
- The demo saves the purpose, device ID, registration ID and creation time in this browser’s local storage for this app path. If your browser blocks storage, use Foreground only and check beacio’s background settings first. A failed save after registration triggers a fresh check before rollback. Stop stays available if removal is uncertain.

The 2.2.4 CLI can report `unsupported_role` for `beacio check --intent background` or `--intent programs` here. Its static check misses the `background()` helper. Check `canProgram()` on the connected device and use the [steps above](#step-by-step) to verify the program and Stop.

### How Stop identifies a program

`getRegistrations()` omits device and program details. A connection can keep its ID when switching devices. Even the creation time can repeat. The demo checks the local record, type, ID, whole milliseconds and absence of a rule before removing a registration by ID. It verifies removal before clearing the matching local record. Listing and removal are separate calls. Other apps can change the connection in between, so keep to one tab: this site's pages share one background connection.

```mermaid
flowchart TD
    connect[Connect and listen] --> choose[Choose a mode and approve Start]
    choose --> local{Saved program here?}
    local -->|Yes| saved
    local -->|No, foreground| timer[Page timer]
    timer -->|Stop| wait[Clear timer and await pending write]
    wait --> off{Original approved connection still live?}
    local -->|No, background| inspect{Existing connection?}
    inspect -->|Yes or unclear| settings[Review background settings in beacio]
    inspect -->|Stop before request| cancelled[Cancel without writing]
    inspect -->|No| register[Request program and save local record]
    register -->|Stop or failed save| check{Fresh listing matches?}
    register -->|Reload| saved[Check saved record and offer Stop]
    saved -->|Another tab removed both record and registration| keep
    saved -->|Stop| check
    check -->|Changed or uncertain| settings
    check -->|Already absent| keep[Leave LED in last state]
    check -->|Yes| remove[Unregister and list again]
    remove -->|Unconfirmed| retry[Retry Stop or review in beacio]
    retry -->|Stop| check
    remove -->|Confirmed| off
    off -->|Yes| write[Send off]
    off -->|No| keep
```

To host the page yourself, serve this folder over HTTPS with a certificate the iPhone trusts. Background continuity needs a website pass: a page another website embeds, an IP address and `localhost` cannot use it (see https://beacio.com/docs#registered-websites).
On a computer, `python3 -m http.server` and `http://localhost:8000` in desktop Chrome
runs foreground mode, since Chrome has Web Bluetooth built in.

## Make it yours

Put your device's service, characteristic and commands in the four "Your device" lines at the top of
[`blink.js`](blink.js). A command can be several bytes, for example the encoded command your own SDK sends:
`export const ON = Uint8Array.from(yourOnCommand);`.

## No LED? Run the emulator

On a Mac or Linux computer near the phone:

```sh
cd examples/led-continuity/emulator
npm ci
npm start
```

- **macOS:** allow Bluetooth for your terminal app in System Settings > Privacy & Security > Bluetooth.
- **Linux:** stop `bluetoothd` (`sudo systemctl stop bluetooth`), then run with `sudo` or grant Node
  raw-socket access once: `sudo setcap cap_net_raw+eip "$(readlink -f "$(command -v node)")"`.

It advertises service `0000FFF0-0000-1000-8000-00805F9B34FB` with one characteristic,
`0000FFF1-0000-1000-8000-00805F9B34FB` (read, write with response, notify). It starts at `BE AC`,
so the page shows Connected until the LED reports on or off. Write `01` for on and `00` for off;
every write is notified back. Built on [`@stoprocent/bleno`](https://github.com/stoprocent/bleno)
(MIT). Its install scripts are denied in `package.json`: the packages ship prebuilt binaries.

## Test

```sh
cd examples/led-continuity/test
npm ci
npx playwright install chromium
npx playwright test
```

Playwright runs the page against simulated Web Bluetooth and background registrations. The tests cover the steps, pictures, deployment files, immediate notifications, disconnects, pending Stop, reload, conflicting registrations and failed removal. Verify radio behavior and background timing separately on an iPhone.
