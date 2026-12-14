# Build a Bluetooth LE web app for iPhone or iPad

Safari has no built-in Web Bluetooth. The **beacio Safari extension** provides `navigator.bluetooth` on HTTPS. Existing Web Bluetooth apps can work with **no code changes**. The SDK is optional. Keep the user's design, framework and device protocol. Standard Web Bluetooth also works in supporting browsers such as Chrome on Android.

**Building with a coding agent?** Give it your goal and this page. Start in the existing project, or save either example below as `index.html`. No package install, build step, device profile or MCP server required.

| What should happen? | Where to start |
| --- | --- |
| The web app talks to a device | From a tap, use `navigator.bluetooth.requestDevice`, connect to GATT and read, write or subscribe. Use standard or custom UUIDs. |
| A device only broadcasts data | From a tap, check and call `navigator.bluetooth.requestLEScan`. Listen for `advertisementreceived` there and provide `scan.stop()`. Foreground scans need no website pass or GATT connection. |
| A session continues when the screen locks | An eligible connection can get an automatic Lock Screen hold and Live Activity. For an explicit background connection, use `window.beacioIOS.backgroundSync.requestBackgroundConnection`. |
| A reading changes or a beacon comes near | For iOS alerts use `registerCharacteristicNotifications` or `registerBeaconScanning` on `window.beacioIOS.backgroundSync`. In-page GATT notifications alone cannot alert an absent user. |
| A device needs periodic writes while Safari is hidden | Consider `window.beacioIOS.backgroundSync.declareProgram` for a short run or a companion program for longer runs. Bound the duration and provide Stop. |
| A device expects a reply when it sends a particular value | On supported releases, offer a [background rule](https://beacio.com/docs-md/premium.md#reply-to-a-gatt-notification) for a noncritical action. The person approves it in beacio and can stop it there even with Safari closed. |
| Another device connects to the phone | Use `window.beacioIOS.peripheral`. Advertise a custom GATT service without opening a chooser. |

## Try it on your phone

[Compare ways to use Bluetooth on iPhone](https://beacio.com/docs-md/ways-to-use-web-bluetooth-on-iphone.md) · [Check findings, SDK errors and recovery](https://beacio.com/docs-md/errors.md)

1. **Phone access** · Prefer a private or existing HTTPS preview. Otherwise, if beacio share is listed, review the static build and ask before opening a temporary public tunnel. Anyone with the link can read the files until you stop it. Keep it running for the test. Without an approved host, return the bundle and report phone access as blocked. Ask separately before publishing.
2. On iPhone or iPad, [install beacio from the App Store](https://beacio.com/setup). Open Settings → Apps → Safari → Extensions → beacio. Turn on Allow Extension, then under Permissions choose Other Websites → Allow. Return to your app and reload if needed.
3. Open the HTTPS link in a regular Safari tab outside the preview frame or Home Screen web app. Tap the app's action. Allow Bluetooth when asked. For a connection, choose your device. Cancelling leaves you in control of the next attempt.

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

If listed, use `beacio --json` and follow its argument arrays. Preview optional project instructions with `beacio init --agents --json`. Get an offline example with `beacio guide backgroundSync --json`. Check the role with `beacio check --intent background --json`. Inspect public files with `beacio preview dist --json` and check `hostingEnabled`. Temporary origins need independent Stop for persistent work.

## Connect and stream live readings

This example uses a band broadcasting the standard Heart Rate Service. Turn on broadcast mode if needed. Attach the listener before starting notifications. Byte zero holds flags. Bit zero selects an 8- or 16-bit value.

Enable **Disconnect** as soon as the device is chosen. On Disconnect or `pagehide`, call `device.gatt.disconnect()` even while `connected` is false. Allow immediate retry. Ignore late replies without closing a new connection to the same device.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Live heart rate</title>
<h1>Live heart rate</h1>
<p id="setup" hidden>Open this HTTPS page in a supported browser. On iPhone or iPad,
  <a href="https://beacio.com/setup" rel="noreferrer">enable beacio in Safari</a>. Return here with Back and reload if needed.</p>
<button type="button" id="connect">Connect band</button>
<button type="button" id="stop" disabled>Disconnect</button>
<p role="status" id="status">Ready</p>
<p id="reading"></p>
<p id="gap" role="status"></p>
<script>
  const byId = id => document.getElementById(id);
  const connect = byId('connect'), stop = byId('stop');
  const message = byId('status'), reading = byId('reading');
  let session;

  function checkSupport() {
    const ready = isSecureContext && typeof navigator.bluetooth?.requestDevice === 'function';
    byId('setup').hidden = ready;
    connect.disabled = !ready || !!session;
  }
  window.addEventListener('pageshow', checkSupport);
  checkSupport();

  function end(text) {
    const old = session;
    session = undefined;
    old?.events.abort();
    reading.textContent = '';
    byId('gap').textContent = '';
    message.textContent = text;
    stop.disabled = true;
    checkSupport();
    old?.device?.gatt?.disconnect();
  }
  stop.onclick = () => end('Disconnected.');
  window.addEventListener('pagehide', () => end('Disconnected. Tap Connect band to resume.'));

  connect.onclick = async () => {
    const current = { events: new AbortController() };
    session = current;
    const { signal } = current.events;
    connect.disabled = true;
    message.textContent = 'Choose a band.';
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: ['heart_rate'] }]
      });
      if (signal.aborted) return;
      current.device = device;
      stop.disabled = false;
      device.addEventListener('gattserverdisconnected', () => end('Connection lost. Tap Connect band to retry.'), { signal });
      message.textContent = 'Connecting…';
      const server = await device.gatt.connect();
      if (signal.aborted) {
        const next = session?.device;
        const reused = next === device || next?.gatt === server || (device.id && next?.id === device.id);
        if (!reused && server.connected) server.disconnect();
        return;
      }
      const service = await server.getPrimaryService('heart_rate');
      if (signal.aborted) return;
      const sensor = await service.getCharacteristic('heart_rate_measurement');
      if (signal.aborted) return;
      message.textContent = 'Waiting for a reading…';
      sensor.addEventListener('beacio:overflow', event => {
        if (signal.aborted) return;
        byId('gap').textContent = 'Data gap. Reported loss count ' + (event.detail?.lostCount ?? 'unknown');
      }, { signal });
      sensor.addEventListener('characteristicvaluechanged', event => {
        if (signal.aborted) return;
        const v = event.target.value;
        const flags = v?.byteLength ? v.getUint8(0) : 0;
        const wide = flags & 1;
        const remaining = (v?.byteLength ?? 0) - (wide ? 3 : 2) - (flags & 8 ? 2 : 0);
        if (remaining < 0 || (flags & 16 ? remaining < 2 || remaining % 2 : remaining !== 0)) {
          reading.textContent = 'Incomplete reading';
          return;
        }
        const bpm = wide ? v.getUint16(1, true) : v.getUint8(1);
        const delay = Math.max(0, performance.now() - event.timeStamp);
        reading.textContent = bpm + ' bpm' + (delay >= 1000 ? ' · delayed ' + Math.round(delay / 1000) + ' s' : '');
        if (message.textContent !== 'Connected') message.textContent = 'Connected';
      }, { signal });
      await sensor.startNotifications();
    } catch (error) {
      if (signal.aborted) return;
      if (error.name === 'NotFoundError' && error.message === 'User has not enabled Web Bluetooth for this origin.') {
        end('On iPhone, tap Page Menu. On iPad in full-width Safari, tap Manage Extensions in the address bar. Choose beacio → Enable Web Bluetooth and retry.');
      } else if (error.message === 'Reload this page and try again.' || error.message === 'Beacio activation timed out') {
        end('Reload this page, then tap Connect band again.');
      } else if (error.name === 'NotFoundError' && !current.device) {
        end('No band selected. Check broadcast mode or tap Connect band again.');
      } else if (error.name === 'SecurityError' || error.name === 'NotAllowedError') {
        end('Check Bluetooth and site permissions, then try again.');
      } else {
        end('Could not stream heart rate. Check the band, permissions and Bluetooth.');
      }
    }
  };
</script>
</html>
```

**Custom or unknown device?** A profile is a shortcut. Use the actual protocol. Filter by services the device advertises. For a name filter, add the required service UUIDs to `optionalServices`. If you have no reliable filter, use `acceptAllDevices: true` **instead of** `filters` and list known services in `optionalServices`. A chooser grant only covers the services requested. Offer a read-only “Find my device” action. After learning a new UUID, ask for that service from a new tap. For an advertisement-only device, feature-detect `navigator.bluetooth.requestLEScan` on a user gesture and stop the scan when done. A supported broadcast can be useful without connecting. Ask for the model or protocol only when needed. Never invent UUIDs, commands or credentials.

**Find the protocol** · Start with the model’s protocol guide or vendor SDK. Check open-source integrations and their licences before reuse. Try the [read-only finder](https://beacio.com/docs-md/identify-bluetooth-device.md), then inspect services locally with a phone BLE inspector. Ask for the user’s spec if needed. If authentication or encryption is required, pause writes until the supported flow works.

**Recording a session?** A live broadcast cannot supply missing history. Check for stored readings on the band. Even a background connection through the companion can buffer only a limited history (up to one hour and 16 MB per site in the current implementation). Safari can pause the page and deliver values later. For beacio notifications that carry receipt time, check `performance.now() - event.timeStamp` in the callback. Mark gaps when `beacio:overflow` reports `event.detail.lostCount`. An absent count is unknown. Reacquire GATT objects and resubscribe after a disconnect. Label sleep estimates separately from measurements. For a full night, use authorized on-device history if available. A connection cannot guarantee continuous recording. Keep health data on the phone unless the user chooses to share it.

## Make the iPhone a peripheral

For example, let a laptop read a test byte from the phone. This feature needs the beacio companion app running. Tap **Start advertising**. Use a second BLE central to find the service below, connect and read the characteristic. Expect one byte, 42. Disconnect the central, tap **Stop advertising** and check that advertising stopped. A reload in the same Safari tab can keep a previously registered service. These UUIDs define this example's own protocol.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Share a test byte</title>
<h1>Share a test byte</h1>
<button type="button" id="start">Start advertising</button>
<button type="button" id="stop" disabled>Stop advertising</button>
<p role="status" id="state">Ready</p>
<p><a href="https://beacio.com/setup" rel="noreferrer">Set up beacio in Safari</a></p>
<script>
  const start = document.getElementById('start'), stop = document.getElementById('stop');
  const message = document.getElementById('state');
  const serviceUuid = '6dc33a01-34f0-420b-9379-a9fb5a66bfbd';
  const characteristicUuid = '6dc33a02-34f0-420b-9379-a9fb5a66bfbd';
  const p = window.beacioIOS?.peripheral;
  const active = 'Already advertising. Review the current session in beacio first.';
  let added = false, opening = false, ending = false;
  let requested = false, cancelled = false, failed = false;

  function controls() {
    // Keep ownership through an outstanding reply, then release it once inactive.
    if (!opening && !ending && !p?.advertising) requested = cancelled = failed = false;
    start.disabled = opening || ending || !!p?.advertising;
    stop.disabled = ending || !(opening || (requested && p?.advertising));
  }

  async function stopIfNeeded() {
    if (ending || failed) return;
    if (!requested) {
      message.textContent = p.advertising ? active
        : opening ? 'Start cancelled. Waiting for service setup.' : 'Start cancelled.';
      controls();
      return;
    }
    if (p.advertising) {
      ending = true;
      controls();
      message.textContent = 'Stopping… Check beacio if this does not change.';
      try {
        await p.stopAdvertising();
        failed = p.advertising;
      } catch {
        failed = true;
      } finally {
        ending = false;
      }
    }
    message.textContent = failed ? 'Stop unconfirmed. Check beacio. Retry Stop if still advertising.'
      : opening ? 'Start still pending. Keep this page open and check beacio.'
      : 'Advertising stopped. Connected devices may remain.';
    controls();
  }

  p?.addEventListener?.('advertisingstatechange', () => {
    controls();
    if (p.advertising && !requested) {
      message.textContent = active;
      return;
    }
    if (cancelled && requested) {
      if (p.advertising) void stopIfNeeded();
      return;
    }
    if (opening || ending) return;
    if (!p.advertising) {
      message.textContent = 'Advertising ended. Connected devices may remain.';
    }
  });
  controls();
  if (p?.advertising) message.textContent = active;

  function recovery(error) {
    if (p.advertising) return requested ? 'Still advertising. Tap Stop advertising.' : active;
    if (error?.message === 'User has not enabled Web Bluetooth for this origin.') {
      return 'On iPhone, tap Page Menu. On iPad in full-width Safari, tap Manage Extensions in the address bar. Choose beacio → Enable Web Bluetooth and retry.';
    }
    const stage = requested ? 'Advertising failed. ' : 'Service setup failed. ';
    const freshTab = 'Confirm advertising has stopped before trying a new Safari tab.';
    if (!requested && typeof error?.message === 'string' &&
        error.message.toLowerCase().includes('service ' + serviceUuid + ' is already registered')) {
      return 'Service already registered. ' + freshTab;
    }
    if (error?.name === 'InvalidStateError') {
      return stage + 'The website pass check may be pending. Tap Start advertising again shortly.';
    }
    if (error?.name === 'SecurityError' || error?.name === 'NotAllowedError') {
      return stage + 'Check Bluetooth and website permissions before trying again.';
    }
    return stage + 'Check Bluetooth and the website pass. Open beacio, return to this Safari tab and tap Start advertising again.'
      + (requested ? '' : ' Still blocked after a reload? ' + freshTab);
  }

  start.onclick = async () => {
    if (!p?.addService || !p.advertise || !p.stopAdvertising) {
      message.textContent = 'Open in Safari with beacio enabled. Return and reload after setup.';
      return;
    }
    if (opening || ending || p.advertising) return;
    requested = cancelled = failed = false;
    opening = true;
    controls();
    message.textContent = 'Starting…';
    try {
      if (!added) {
        await p.addService({
          uuid: serviceUuid,
          characteristics: [{ uuid: characteristicUuid, properties: ['read'], value: Uint8Array.of(42) }]
        });
        added = true;
      }
      if (cancelled) return;
      if (p.advertising) {
        message.textContent = active;
        return;
      }
      requested = true;
      await p.advertise({ serviceUUIDs: [serviceUuid] });
      if (cancelled) return;
      message.textContent = p.advertising ? 'Advertising. Read the byte from a second device.'
        : 'Advertising was not confirmed. Check beacio before trying again.';
    } catch (error) {
      if (!cancelled) message.textContent = recovery(error);
    } finally {
      opening = false;
      if (cancelled) await stopIfNeeded();
      controls();
    }
  };

  stop.onclick = () => {
    cancelled = true;
    failed = false;
    return stopIfNeeded();
  };
</script>
</html>
```

## Choose the extras that help

Feature-detect the specific method, then handle denial. Background sync, beacon scans, background write programs and peripheral mode need a **website pass** for the top-level HTTPS domain and port. An unregistered website can try them for 30 days from the first request for its pass. For continued access see the [website guide](https://beacio.com/docs#registered-websites). An IP address, localhost or embedded page cannot use them. Keep one stable origin when updating a preview.

- **Background connection.** Check `getRegistrations()` before `requestBackgroundConnection({ deviceId: device.id })`. An origin shares one connection. A previous program can persist. Each background registration ends 30 days after creation, independently of the website pass. Store the connection ID, `createdAt`, target and purpose locally.
- **Stop after reload.** Recheck the list immediately before Stop. A replacement can reuse the connection ID. Check type, ID, `createdAt` and any rule. The list omits device and program details. Only call `registration.unregister()` on your own confirmed registration and verify removal. If anything changed, another tab might be updating it or ownership is uncertain, use background settings in beacio. Keep Stop available even if a preview expires.
- **Reply to a device.** For example, a light could respond to its Bluetooth button with the page closed. Review rules in beacio first. With separate consent, use an Offer tap after enabling notifications for `requestBackgroundConnection({ deviceId, rule })`. The Connect gesture can expire. On `SecurityError`, recheck the device and live characteristics and require a fresh Offer tap. Never retry automatically. Check `registration.rule` for both approval and activity. Verify Stop in beacio independently of the page and its registration.
- **Alerts and beacons.** Ask for notification permission on a deliberate action. Check delivery separately. Use the companion app for registrations and peripheral mode. An extension-only `declareProgram` can run for up to five minutes, often less due to suspension.
- **Write approval** · Start read-only. Confirm actuator writes per device and connection session. Reset consent on disconnect, reload, target change or revocation. Confirm every critical write and approve persistent actions separately. Never automate firmware or bypass vendor authentication.
- Stop sending data and handling commands separately from stopping advertising.

[Background, alerts and peripheral API](https://beacio.com/docs-md/premium.md) · [Examples](https://beacio.com/docs-md/recipes.md) · [Troubleshooting](https://beacio.com/docs-md/troubleshooting/extension-not-detected.md) · [Framework guides](https://beacio.com/docs)
