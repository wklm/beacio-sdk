<p align="center">
  <a href="https://beacio.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="design-assets/brand/banner-dark.svg">
      <img src="design-assets/brand/banner.svg" alt="beacio — Web Bluetooth for iPhone Safari" width="820">
    </picture>
  </a>
</p>

# Build a Bluetooth LE app with beacio

Safari has no built-in Web Bluetooth. The free **beacio Safari extension** provides `navigator.bluetooth` on iPhone and iPad. Existing Web Bluetooth apps can work with no code changes. The SDK is optional. Keep native support on other platforms and preserve the user's framework, visual design and BLE protocol.

[Copy the guide for your agent](https://beacio.com/docs#build-with-an-agent) · [Runnable HTML](https://beacio.com/docs-md/quickstart.md) · [Custom protocols](https://beacio.com/docs-md/recipes.md) · [Agent instructions](AGENTS.md)

For a wearable, a light or a custom controller, choose the behavior first. Stream live values from GATT or observe advertisements without connecting. For [iOS features](https://beacio.com/docs-md/premium.md), consider a connection that continues while locked, a local alert, a bounded sequence of background writes or a phone acting as a GATT peripheral. Feature-test each method. Check the companion and [website pass](https://beacio.com/docs#registered-websites) before relying on an extra.

**Working with a device?** Check the [protocol guide and sample packets](packages/core/src/devices/README.md) for sensors, Nordic UART, blinds, lights, plugs and curtains, or bring your own documented protocol. [Try the curtain simulator](examples/curtain/). You can inspect a service locally without sending readings to an agent. The examples distinguish documented commands and synthetic tests from verified hardware.

## Zero-config with no code changes

1. [Install beacio](https://apps.apple.com/app/id6761301368) and enable the extension in Safari.
2. Allow site access on an HTTPS page and tap the app's action. Return and reload if needed.
3. For a known Heart Rate Service, subscribe to measurements after connecting. Validate each packet. Keep health readings local. [Complete page with recovery and disconnect](https://beacio.com/examples-md/heart-rate.md).

```js
// In a Connect handler. The device must be in heart-rate broadcast mode.
const device = await navigator.bluetooth.requestDevice({
  filters: [{ services: ['heart_rate'] }],
});
const server = await device.gatt.connect();
const service = await server.getPrimaryService('heart_rate');
const char = await service.getCharacteristic('heart_rate_measurement');
char.addEventListener('characteristicvaluechanged', onReading);
await char.startNotifications();
// When finished, remove onReading and call device.gatt.disconnect().
```

While Safari is in the background, iOS pauses the page. beacio keeps the values
it receives, up to a limit per tab, and the page gets them in order, one event
each, when it runs again. If beacio had to drop values, the characteristic fires
a `beacio:overflow` event. If reported, `detail.lostCount` counts values beacio
dropped before the page could receive them, a value dropped to make room for a
newer value of the same characteristic included. `event.timeStamp` is when
beacio received each value, on the page's `performance.now()` clock, so a page
can skip a value that is no longer recent:

```js
char.addEventListener('characteristicvaluechanged', (ev) => {
  if (performance.now() - ev.timeStamp < 1000) handle(ev.target.value); // skip values older than 1 s
});
```

Compare a value's time with `performance.now()` read in the handler, or with
other values' times: after the phone slept, a held value's time can lie before
a reading the page took before it was hidden.

The other events a device causes carry their time the same way:
`advertisementreceived` (when beacio's scan received the advertisement),
`serviceadded`, `servicechanged` and `serviceremoved` (when the device's change
notice reached beacio, the same for every event of one change; after its link
was lost and restored, when beacio began checking the services), and
`gattserverdisconnected` (when the connection ended, even if the page learns of
it only when it runs again; if iOS restarted beacio meanwhile, when beacio
started again). Three ends keep the time their event was created, because the
page itself learns of them at that moment: its own `disconnect()`, a write that
could not be sent (one whose promise had resolved, or one that rejects because
beacio could not pass it on), and its own check of its connections when it is
shown again or its channel to beacio is restored, if that check finds the end
before beacio's event arrives (the page gets whichever comes first). The
`characteristicvaluechanged` that `readValue()` fires also keeps the time it
was created. Events arrive in the order beacio delivers them, not by
`timeStamp`: a service event can read earlier than a value of the same device
that arrived before it.

## LED example

Blink a Bluetooth LED from a web page, and keep it blinking with the phone locked.
[Open the demo](https://wklm.github.io/beacio-sdk/?v=2.2.4.1) on an iPhone with [beacio](https://beacio.com).

Use the example's LED emulator or your own documented protocol. Check the service, characteristic and command bytes for that device. Start read-only. Confirm the selected device and actions once per connection session. Persistent programs need separate consent, a duration limit and a way to stop the registration after reload. Avoid running two timers for the same light. Never use a blinking demo to control a critical device.

Use one tab: this site’s pages share one background connection. If you have an older tab open, close it and check this site’s background settings in beacio before starting again. Look for **Use one tab** under **Good to know** on the new page. After a reload, Stop removes only a background connection that matches the demo's saved lamp record. The LED keeps its last state. If the record is missing or the connection has changed, review the registrations in beacio before stopping anything.

This uses background sync, an iOS extra that needs the beacio app and a website pass for the website that calls it. The demo's background connection works from iOS 26. See https://beacio.com/docs#api-background-sync and https://beacio.com/docs#registered-websites.

A website’s 30 days start with the first request for its website pass. A private preview and a separate production origin have independent periods. Offer registration only for the exact stable production origin. Follow the [registration guide](https://beacio.com/docs#registered-websites) while intake is closed or uncertain. Send only after verifying intake is open and obtaining explicit operator approval. Email confirmation, proof of control and staff review precede activation.

The whole demo, a step-by-step guide and a Bluetooth LED emulator for a Mac or Linux computer are in
[`examples/led-continuity`](examples/led-continuity).

## Offer a rule

The companion can reply to a matching GATT notification while Safari is closed. Platform support for background rules starts with iOS 26 and iPadOS 26. Check that the installed beacio release supports rules. **Synthetic fixture only.** Here a test device sends `01` and expects alternating `01` and `00` replies. A service such as `FFF0` cannot identify a device or establish those commands. Use only a verified protocol and noncritical effects. Confirm every critical write manually.

Check [rule support, website pass and recovery](https://beacio.com/docs-md/premium.md#reply-to-a-gatt-notification) and review existing work in beacio and `getRegistrations()` first. From a Connect tap, grant the services, connect, discover both characteristics and await `trigger.startNotifications()`. Discovery can outlast the gesture. Use a separate **Offer** button showing the target, trigger, persistent effect, limits and Stop instructions. Require consent before offering. The person approves the rule in beacio.

Bind the button and a status output once per ready session. Pass its current `device`, `trigger`, `reply` and an `AbortSignal` in `session`. Abort on disconnect, subscription end or session replacement. Rediscover and resubscribe before binding again.

```js
function bindTestRule(session, offer, output) {
  const { device, trigger, reply, signal } = session;
  const sync = window.beacioIOS?.backgroundSync;
  const ready = () => !signal.aborted && device.gatt?.connected && session.device === device &&
    session.trigger === trigger && session.reply === reply &&
    trigger.service.device === device && reply.service.device === device;
  const review = 'Check the connection and any previous rule in beacio.';
  offer.disabled = !ready() || typeof sync?.requestBackgroundConnection !== 'function';
  if (offer.disabled) {
    output.textContent = review;
    return;
  }
  output.textContent = 'Offer the test fixture rule? Replies can continue with Safari closed. Stop in beacio.';
  signal.addEventListener('abort', () => {
    offer.disabled = true;
    offer.onclick = null;
    output.textContent = review;
  }, { once: true });
  offer.onclick = async () => {
    if (offer.disabled) return;
    offer.disabled = true;
    if (!ready()) {
      output.textContent = review;
      return;
    }
    try {
      session.registration = await sync.requestBackgroundConnection({
        deviceId: device.id,
        rule: {
          when: { characteristic: trigger, dataPrefix: Uint8Array.of(1) },
          send: { characteristic: reply, values: [Uint8Array.of(1), Uint8Array.of(0)] },
          stop: { afterWrites: 2, afterDuration: 30000 },
          name: 'Test fixture',
        },
      });
      if (signal.aborted) return;
      const rule = session.registration.rule;
      if (!rule || !ready()) {
        output.textContent = review;
        return;
      }
      const show = () => {
        output.textContent = 'Offer ' + rule.state + (rule.active ? ' · A rule is active' : ' · Inactive');
      };
      show();
      rule.addEventListener('change', show, { signal });
    } catch (error) {
      if (signal.aborted) return;
      const retry = error.name === 'SecurityError' && ready();
      offer.disabled = !retry;
      output.textContent = retry ? 'Check the target and tap Offer again.' : review;
    }
  };
}
```

On `SecurityError`, recheck the device and both handles and wait for a fresh Offer tap. Never retry automatically. A rule needs the device to itself: an offer for a device where another website's rule or program is registered rejects with `InvalidStateError`. An approved rule can be inactive and a declined replacement can leave an older rule running. Test the actual effect. The two-write and 30-second limits apply per run. A later match can start another run under the same approval.

All tabs on an origin share one background connection. Store the ID, `createdAt`, target and approved purpose locally. A replacement can reuse the ID. Recheck `getRegistrations()` immediately before Stop. Match type, ID, timestamp and rule against the approved session. The list omits the device and program details. If another tab might have changed it or ownership is uncertain, use background settings in beacio. Otherwise call `session.registration.unregister()` and verify removal.

Ending the page session or unregistering can leave the rule approved. Use **Stop** in beacio to pause it independently. Removing the site also removes its other registrations. Confirm the scope first.

### Set-up writes

Some devices need a command to enable button reports after each connection. Check that the installed
release supports `rule.setup`. After subscribing to the trigger, ask permission and send the setup command
from the page. Verify it worked before offering the rule. Show the person which writes the companion will
repeat, then include those same writes in the rule on a fresh Offer tap.

For example, if the **synthetic fixture** requires `A0 01` on its reply characteristic to enable reports,
define the list inside `bindTestRule` and add `setup,` alongside `when` and `send` in the rule above.

```js
const setup = [{ characteristic: reply, value: Uint8Array.of(0xa0, 0x01), response: 'required' }];
```

- Supply 1 to 8 writes in order, each with a characteristic and a fixed value of 1 to 512 bytes within the
  device's write limit. Use `response: 'required'` for a write with response or `'never'` for one without.
  Omit `response` to choose by the characteristic's properties.
- beacio sends them after subscribing each time it starts listening, including after connecting, reconnecting,
  a change of services or an app restart on a connection iOS kept. A device error can cause a retry of the
  entire list, even on the same connection. Every write must be safe to repeat. Exclude commands that toggle
  state, start recording, unlock a device or depend on a time, counter or challenge.
- The person approves the setup writes with the rule. If you add or change `setup`, beacio asks again.
  The previously approved rule can keep running until the person answers.

## Optional enhancements

The SDK is optional. Add it only if you want one of these:

- **Install detection and prompt.** `initBeacio` from `@beacio/core/detect`
  shows an install prompt in Safari on iPhone when the extension is missing.
  Use a guided install banner only on a public route with a shareable URL. On activation the banner can save or copy the complete URL and pass it to the setup page. For a private path, query or fragment show a plain [setup link](https://beacio.com/setup) with `rel="noreferrer"` and ask the user to return manually.

  ```ts
  import { initBeacio } from '@beacio/core/detect';

  // Only prompt when the standard API is missing.
  if (navigator.bluetooth === undefined) {
    initBeacio({ operatorName: 'YourApp' });
  }
  ```

- **Auto-reconnect.** Request the device through the `Beacio` class from
  `@beacio/core` and call `device.connect({ autoReconnect: true })`. After an
  unexpected disconnect it reconnects with backoff and restores the
  subscriptions made with `device.subscribe()`.
- **React bindings.** `@beacio/react` provides `BeacioProvider` and hooks such
  as `useBluetooth`, `useDevice` and `useCharacteristic`.

Install from npm.

```bash
npm install @beacio/core
# For the React bindings, add @beacio/react as well:
npm install @beacio/core @beacio/react
```

For TypeScript, add `@types/web-bluetooth` as a dev dependency. This SDK revision types `window.beacioIOS` and `characteristic.id` with `import type {} from '@beacio/core/global'`. Check your installed declarations and feature-detect the methods at runtime.

## Packages and imports

If older type comments suggest a separate detector package, install `@beacio/core` and import `initBeacio` from `@beacio/core/detect`. Both detection and profiles ship with core.

| Install | Import or launch |
| --- | --- |
| [`@beacio/core`](packages/core) | `Beacio`, `@beacio/core/profiles` and `@beacio/core/detect` |
| [`@beacio/react`](packages/react-sdk) | `BeacioProvider` and hooks with `@beacio/core` |
| [`@beacio/mcp`](packages/mcp) | `beacio-mcp` for stdio, `beacio` for the CLI |
| [`@beacio/skill`](packages/skill) | The named skill and offline references |

## Coding agent setup

Start with [AGENTS.md](AGENTS.md) and the [offline skill](skills/web-bluetooth-device-app/SKILL.md) or send the [quickstart](https://beacio.com/docs-md/quickstart.md) to your own agent. No server is required in your app.

**CLI availability** · Keep your CLI or MCP version (`beacio-mcp` → `beacio`) even if bundled examples use an older one. For a new setup, check `npx --yes --package=@beacio/mcp@2.2.4 beacio --help` and list commands with `npx --yes --package=@beacio/mcp@2.2.4 beacio --json`. Reuse the launcher through `beacio`.

```bash
# Optional local MCP client command
npx --yes --package=@beacio/mcp@2.2.4 beacio-mcp
# Optional local project check
npx --yes --package=@beacio/mcp@2.2.4 beacio check
```

If `beacio --help` lists `--json`, start with [`beacio --json`](packages/mcp/README.md#local-cli). Read a matching example such as `beacio guide peripheral --json` and check for the requested role with `beacio check --intent peripheral --json`. An agent can review finished files with `beacio preview dist --json` without uploading anything.

For clients using the skills CLI, review the [skill](skills/web-bluetooth-device-app/SKILL.md) before installation. This command opts out of that CLI's anonymous telemetry.

```bash
DISABLE_TELEMETRY=1 npx skills add wklm/beacio-sdk --skill web-bluetooth-device-app
```

Claude Code and Codex can also load the same skill as a plugin. Check your client's `plugin --help` and ask before adding a marketplace or changing installed plugins. Pick one setup path.

```bash
# Claude Code
claude plugin install beacio --marketplace wklm/beacio-sdk

# Codex
codex plugin marketplace add wklm/beacio-sdk
codex plugin add beacio@beacio
```

Source versions track the beacio application. Check the published package release before using a new feature. If your version asks for an SDK in an otherwise working site, verify the site directly in Safari.

### Run the tools from this checkout

This repository mirrors the SDK source. Install released packages from npm. Each package keeps its `prepublishOnly` hook, which requires checks available only in the release repository.

To try a feature ahead of the published CLI, build the local tools once. From the repository root with Node.js 26 and npm, run the following commands.

```sh
npm install
npm run build:packages
node packages/mcp/dist/cli/index.js --json
```

For project commands, launch Node with the absolute path to that same file and the app directory as the working directory. Check that each returned `argv` starts with `beacio` and pass the remaining arguments individually to this launcher. No global installation is needed. The [CLI contract](packages/mcp/README.md#local-cli) covers approval and recovery.

To check the SDK itself, run `npm run typecheck:packages` and `npm run test:packages` from the repository root after building. If tests time out on a busy machine, try `VITEST_MAX_WORKERS=2 npm run test:packages`. You can also use the [standalone examples](examples/) without building the SDK.

This checkout resolves build dependencies independently, so local bundle hashes can differ from a release. For `auto.mjs` or `browser-auto.global.js`, use the matching hash from `dist/integrity.json` in the exact `@beacio/core` npm release.

## Reporting an issue

**Problem report** · Use only Docs URL, beacio version, Browser and version, OS and version, Stage, Error code, Next action. Mark missing facts as `unknown`. Preview locally before sharing. Omit private URLs, device names, identifiers, readings, payloads, user input, credentials, logs and exception text. If listed, `beacio report --help --json` shows the options for a local draft. Ask before opening its prefilled link, which sends the draft to GitHub. Ask separately before posting to the [public tracker](https://github.com/wklm/beacio-sdk/issues).

## License

See each package's license.
