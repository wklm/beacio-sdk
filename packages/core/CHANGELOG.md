# Changelog

All notable changes to `@beacio/core` will be documented in this file.

## 2.2.4

- `@beacio/core/devices` adds an optional `createWriteSession` for documented SwitchBot commands.
  The device catalog describes each operation's effect. Plug Mini power changes require fresh
  approval for every write. Missing approval produces a non-retriable `CONSENT_REQUIRED` error.
- Partial writes no longer carry a generic retry hint. Check device state before any new action.
- CDN and install URLs move to `@beacio/core@2.2.4` (see `onboarding-manifest.json`), in lockstep
  with App Store 2.2.4; every published `@beacio/*` package moves together.
- New type-only exports for a site's background rule include `BackgroundRuleInit`, `BackgroundRuleSendInit`,
  `BackgroundRuleSetupInit`, `BackgroundRuleStatus`, `BackgroundRuleStopInit` and `BackgroundRuleWhenInit`
  (`src/background-rule.ts`, `src/background-sync-types.ts`).
- A rule's optional `setup` lists 1 to 8 writes. The beacio app sends them in order each time
  it starts listening on a connection. The writes must be safe to repeat.
- Added `@beacio/core/devices` for optional BLE profile facts, local matching and packet examples.
  The package description now includes the Safari web app use case.
- Fixed types for `Navigator.beacio`, `Window.beacioIOS`, characteristic IDs and peripheral events.
  `BeacioPeripheralWriteRequest.value` is a required `DataView | null` matching the browser.
  Update callers that relied on an optional value, array or buffer. Check `decodeError` before using it.
  Await `stopAdvertising()` explicitly. `destroy()` releases listeners.
- Refresh integrity hashes from `dist/integrity.json`. The source fingerprint and the
  `dist/auto.mjs` and `dist/browser-auto.global.js` hashes changed.
- No 2.2.3 was published to npm: this package goes from 2.2.2 to 2.2.4.

## 2.2.3

- CDN and install URLs move to `@beacio/core@2.2.3` (see `onboarding-manifest.json`), in lockstep
  with App Store 2.2.3; every published `@beacio/*` package moves together.
- No source change to this package since 2.2.2: `dist/auto.mjs` and `dist/browser-auto.global.js`
  are byte-identical, so their SRI digests in `dist/integrity.json` are unchanged.

## 2.2.2 — 2026-11-30

- **Added: Safari on a Mac.** `initBeacio()` and `resolveOnboardingState()` serve Safari on a Mac
  with the iOS Safari flow, minus the iOS-only Home Screen web app and Private Browsing states:
  not-installed, installed-inactive, denied and ready, with the same banner, events, callbacks and
  App Store link (the beacio Mac app is a universal purchase). The Mac app needs macOS 26.0 or
  later on an Apple silicon Mac. A new `@beacio/core/detect` export, `isMacSafari(nav)`, is true
  for Safari on a Mac (a "Macintosh" user agent, no touch points, a `Safari/` token, no Chrome,
  Edge, Opera, Firefox or DuckDuckGo token). iPad detection is unchanged. Before, Mac visitors saw
  nothing: `initBeacio()` returned at once and `resolveOnboardingState()` returned
  `{ kind: 'unsupported' }`. Now they get the install banner; to keep the old behaviour, skip both
  calls when `isMacSafari(navigator)` is true. The script-tag build (`dist/browser-auto.global.js`,
  the unpkg and jsdelivr default) calls `initBeacio()` by itself; to keep the old behaviour on a Mac
  there, load the `@beacio/core/auto` and `@beacio/core/detect` module entries instead and make the
  calls yourself.
- **One wording on every platform.** The install banner and the `presentError` cards no longer
  name iPhone or iOS, say "tap" or spell out the iPhone Settings path: the setup steps now point
  to Safari's extension settings, and buttons are "selected" rather than "tapped", in English and
  German.
- **The return record ends when the extension is active, and no persistent storage**.
  `saveReturnContext()` still saves the page address in this website's `localStorage`
  (`beacio_return`) when the install steps start, but no longer calls
  `navigator.storage.persist()`, which asked the browser to keep the whole website's storage.
  `initBeacio()` removes the record when it finds the extension active on the website, or when the
  extension becomes active later on the same page; until then it stays, and a new install start
  replaces it. New export `forgetReturnContext()` (with `saveReturnContext` / `getReturnContext`)
  removes it, for a page that does not run `initBeacio()`; it never throws.
- **Removed: the API key and the event reports**. `@beacio/core/detect` no longer
  exports `reportEvent` or `validateApiKey`, and the package makes no background request: the
  events (`/v1/events`) and the key check (`/v1/config`) to `api.beacio.com` are gone with the
  server routes they called. What can reach beacio is a navigation the visitor taps: the install
  button opens the setup page (beacio's by default, or the site's own `startOnboardingUrl` or
  `appStoreUrl`) with `operatorName` and `return` (the page's address) added to the query, or the
  App Store with no added query; the sheet's two help links open the site's `setupUrl`, else the
  install button's destination, with no added query; and the return link
  `link.beacio.com/return?url=<the page's address>`, in the sheet and as
  `resolveOnboardingState().returnLink`. `initBeacio`'s `key`, `BannerOptions.apiKey` and
  `OnboardingConfig.apiKey` are gone, and so is the App Store campaign token (`ct`, `mt`) built
  from the key. Passing `key` to `initBeacio` or `apiKey` to `showInstallBanner` or
  `resolveOnboardingState` is now a type error.
- **Added: `writeInWindows(target, chunks, options)`.** It sends many writes without response in
  windows: up to `window` writes without waiting between them, then it waits for all of them and goes
  on. A page that waits for every write pays one round trip per write; in windows, beacio can take
  them together. The target is anything with the standard `writeValueWithoutResponse` (a
  characteristic, or a one-line wrapper around a `BeacioDevice`). The default `window` is 16 with a
  beacio extension recent enough to take writes together, and 1 everywhere else. A rejected write is
  not retried: the call rejects with `WRITE_INCOMPLETE`, whose message says how many chunks were
  written. Only your protocol can decide whether sending again is safe: the peripheral may already
  have received some of the data. Each chunk's bytes are copied when the helper takes it, so a source
  may reuse one buffer. Options: `window`, `signal`, `onProgress`; the result is
  `{ chunksWritten, bytesWritten }`.
- **Auto-reconnect resumes when the page is visible again**. The reconnect loop behind
  `device.connect({ autoReconnect })` and the `@beacio/core/auto` supervisor ends a backoff wait
  as soon as the page becomes visible and tries at once; if that attempt fails, the backoff starts
  over at `initialDelayMs`. An attempt that ran while the page was hidden, whether it started hidden
  or visible, and fails after the page became visible is followed by one at once, the same way. Before, a wait that was running
  when iOS Safari suspended the page went on after the user was back, for up to `maxDelayMs`.
  While the page stays hidden, attempts keep their schedule, and `disconnect()` still stops the
  loop at once. There is no new option: `autoReconnect` stays off unless the page passes it.
- **Auto-reconnect stops on a refused reconnect**. When a reconnect attempt is rejected with
  `PERMISSION_DENIED` (Web Bluetooth's `SecurityError`), auto-reconnect makes no further attempt instead of
  backing off forever. On beacio this is the refusal a page gets after the user tapped Stop in the beacio app:
  the website's connection stays ended until the page connects again from a user gesture. `BeacioDevice` reports
  it through `addErrorListener` (operation `'device.auto-reconnect'`), where it reports running out of attempts;
  `@beacio/core/auto` leaves the device disconnected, as Web Bluetooth does. A `connect()` from a click or tap
  handler reconnects as before; the page becoming visible again does not restart the loop.
- **Removed: the testing mocks from the package root.** `@beacio/core` no longer exports
  `MockBluetooth`, `MockBleDevice`, `MockGATTServer`, `MockService`, `MockCharacteristic`,
  `MockDescriptor`, `createMockBluetooth`, `installMockBluetooth`, `BLE_UUIDS`, `mockDevices` or the
  six `Mock*Options` / `Mock*Config` types. Import them from `@beacio/core/testing`, where
  `mockDevices` is named `devices`.
- **Removed: unused helper exports.** `@beacio/core` no longer exports `readUint16BE`,
  `readInt16LE`, `readUint32LE`, `readFloat32LE`, `readUtf8`, `readBytes`, `percent` or
  `withRetry`, and `@beacio/core/detect` no longer exports `DE_STRINGS`. `readUint8`,
  `readUint16LE`, `clampPercent` and `EN_STRINGS` stay. Read other widths with the `DataView`
  getters (`dv.getUint16(0, false)` and so on), decode text with `TextDecoder`, and use
  `device.connectWithRetry()` to connect with retries. A `lang: 'de'` banner still shows the
  built-in German strings.
- **Removed: the experimental device profile.** Its `./experimental/profiles/*` subpath is gone
  from the exports map, with every name it exported. It was marked experimental, with no stability
  guarantee. Build a profile with `defineProfile`, or use the stable `@beacio/core/profiles/*`.
- **`disconnect()` aborts a pending connect**. A `device.connect()` or
  `device.connectWithRetry()` that has not settled when `device.disconnect()` runs now rejects at
  once with an `AbortError` `DOMException`, as in Web Bluetooth, not a `BeacioError`. Before, it
  could resolve after the `disconnect()` and leave the device connected. `device.connected` stays
  `false` until a later `connect()` succeeds, and while the raw `gatt.connect()` is still in
  flight, `disconnect()` also calls `gatt.disconnect()` on that GATT server. `connectWithRetry()`
  ends its backoff wait at once and starts no further attempt. The aborted connect delivers no
  `'reconnected'` event after the `disconnect()`; a later `connect()` that succeeds delivers one
  as before.
- **A raw `AbortError` passes through.** When the underlying `gatt.connect()` rejects with
  `AbortError` (for example after the page's own `device.raw.gatt.disconnect()`), `connect()`
  rethrows that `DOMException` unchanged instead of a retriable `BeacioError`
  `GATT_OPERATION_FAILED`, and `connectWithRetry()` does not retry it.
- **New export `isAbortError(err)`**: true for an `AbortError` `DOMException`, also one from
  another realm (it reads the `[object DOMException]` tag and `name`, not `instanceof`).
- **Runtime floor.** `connectWithRetry()` calls
  `AbortSignal.prototype.throwIfAborted()` before each attempt, which needs Chrome 100,
  Safari 15.4, Firefox 97 or Node 17.3.
- **A `'disconnected'` event in a narrow window.** On iOS Safari with the beacio extension, a
  `disconnect()` that runs after the raw `gatt.connect()` resolved, but before the pending
  `connect()` adopted that link, closes the link. The extension reports that close, so the device
  emits a `'disconnected'` event for it, with reason `'intentional'` (at most one). The
  `connect()` still rejects with `AbortError`.
- **Docs name raw errors that are not a `BeacioError`.** The `connect()`, `connectWithRetry()`
  and `disconnect()` docs name the `AbortError` above. The README's error handling section no
  longer says that all SDK errors are `BeacioError`s; it lists raw errors and says that the list
  is not complete. Besides the `AbortError`, it names two existing ones:
  - the `SecurityError` `DOMException` of a call such as `read()` or `write()` on a service that
    `requestDevice()` did not declare; its message names the service to add to
    `optionalServices`;
  - the `TypeError` of a `read()` or `write()` on a connected device whose service or
    characteristic is neither a UUID nor a known Bluetooth SIG name. The `INVALID_PARAMETER` row
    of the error-code table now scopes a malformed UUID to `requestDevice()` options, where such
    a name rejects with that code.

The entries below were written on 2026-10-31, when the version number moved. The entries above
were written after them: where the two differ, the entries above describe the released 2.2.2.

- CDN / install pins move to `@beacio/core@2.2.2` (see `onboarding-manifest.json`), in lockstep with
  App Store 2.2.2; every published `@beacio/*` package moves together. There is no 2.2.1 npm
  release. `dist/auto.mjs` and `dist/browser-auto.global.js` change, so their SRI digests in
  `dist/integrity.json` are new.
- **The Bluetooth permission query defers to the extension**. The 2.2.2 extension
  answers `navigator.permissions.query({ name: 'bluetooth' })` itself, and the `@beacio/core/auto`
  shim stands down when it finds the extension's marker on `navigator.permissions`. Beside
  extensions 1.2.0–2.2.0 the shim still answers, and its status is now a real `EventTarget` (a
  `PermissionStatus` where the page has that interface): `addEventListener()` no longer throws,
  `onchange` is an event-handler attribute, and the state is `'denied'` with no devices when the
  frame's permissions policy blocks Bluetooth. The shim dispatches no `change` event; query again to
  read the current grants.
- **`resolveUUID(nameOrUUID, kind?)`**. The optional `'service' | 'characteristic'`
  argument searches that registry table first, for a name that is in both (`current_time` is
  service 0x1805 and characteristic 0x2A2B). `BeacioDevice` reads, writes and notifications and
  `defineProfile` pass the kind, so `device.read('current_time', 'current_time')` now reaches
  characteristic 0x2A2B. Without `kind` the lookup order is unchanged.
- **Write chunks are capped at 512 bytes**, the Web Bluetooth maximum attribute value
  length. A stride above 512, derived from the reported write limit or MTU or passed as `chunkSize`
  or `mtu`, made every `writeLarge` / `writeFragmented` chunk fail with `InvalidModificationError`
  and sent an over-cap `writeAuto` payload as a single write.
- **"Reload this page" recovery**. When the 2.2.2 extension can enable Bluetooth on a
  page only by reloading it (the page loaded before the extension started), a request waiting on
  that activation rejects with the `NotFoundError` "Reload this page and try again.". It classifies
  as `EXTENSION_NOT_ENABLED`, and `presentError()` shows a "Reload this page" card with no retry
  button instead of the site-grant copy. `ErrorStrings` gains `reloadRequired` (EN and DE).
- **Grant copy names the Page Menu**. The install sheet's steps, its `denied` state
  and the `EXTENSION_NOT_ENABLED` error copy route the site grant through "the Page Menu button at
  the left end of the address bar → beacio → Allow on Every Website" (was "aA → Manage
  Extensions") and no longer ask for a reload afterwards. The Bluetooth step reads "If iOS asks to
  let beacio use Bluetooth, tap Allow — it asks only once.", and the copy says "every website", not
  "this site". EN and DE; `SETUP_STEPS`, `EN_STRINGS` and `DE_STRINGS` change with it. Replaced
  before the release by "One wording on every platform" above: the released copy points to
  Safari's extension settings, names no Page Menu route, and reads "If you're asked to let beacio
  use Bluetooth, choose Allow — you're asked only once."
- **WCAG AA contrast in the sheet, bar, ready toast and error card**.
  The default `accentColor` is `#006edb` (white text on
  the old `#007aff` measured 4.02:1), and the error card's retry button uses it too. Light-mode
  secondary text is `#636366` and the ready toast is `#14793a`. Pressed buttons darken or swap
  colours instead of fading. In dark mode the accent-coloured text links use `#0a84ff` when no
  `accentColor` is set (`null` counts as unset), or `color-mix(in srgb, <accent> 40%, #fff)` with an
  integrator accent; filled controls keep the raw accent.
- **Return link and clipboard**. `Return to {operator}` is an accent-coloured text
  link instead of white text on green. The sheet copies the plain page URL (it copied
  `https://link.beacio.com/return?url=…`, which does not reopen the page when pasted into Safari)
  and shows "Link also copied" only after the write succeeds. `saveReturnContext()` copies the page
  URL as well and now returns `Promise<boolean>`, `true` when the copy succeeded; the stored context
  and `getReturnContext().returnLink` are unchanged.
- **Sheet layout**. The sheet's CSS reset no longer overrides its own class
  rules, so the install button keeps its padding and the return and "still stuck" links are
  27–30 px tap targets. A themed sheet shows the privacy text once, as the visible line, instead of
  also in a collapsed section. CSS comments are no longer shipped inside the sheet's and error
  card's `<style>` text.
- **`@beacio/core/testing`**. `MockBleDevice.name` is typed `string | null` and
  reads `null` for an unnamed device on the property, its `BluetoothDevice` view and advertisement
  events, matching `BeacioDevice.name`. Name filters use presence checks: `{ name: '' }` matches
  only a device named `''`, and `{ namePrefix: '' }` throws a `TypeError` from `requestDevice()`,
  `requestLEScan()` and `matchesFilter()`. `requestLEScan()` copies its filters, so changing the
  options object afterwards does not change the running scan.
- **Install-sheet privacy text**. `privacyBody` no longer says that no browsing data,
  device data or personal information is ever collected or transmitted, and the `privacySummary`
  heading no longer says "Privacy: No data collected" ("Datenschutz: Keine Datenerfassung"). The
  beacio app and extension send crash reports unless the user turns them off in the app's
  Settings, and `initBeacio` with a `key` sent an event name, the page's hostname, the user agent
  and a timestamp to `api.beacio.com` (the key and that report are now removed: see "Removed: the
  API key and the event reports" above). The heading now reads "Privacy: Bluetooth
  data stays on your device" ("Datenschutz: Bluetooth-Daten bleiben auf deinem Gerät") and the
  body "beacio processes all Bluetooth data locally on your device. Details: beacio.com/privacy"
  (EN and DE); `EN_STRINGS` and `DE_STRINGS` change with them.

Releases 2.2.0 and earlier: [CHANGELOG-2.2.0-and-earlier.md](CHANGELOG-2.2.0-and-earlier.md).
