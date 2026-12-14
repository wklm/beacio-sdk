# Changelog

All notable changes to `@beacio/react` will be documented in this file.

## 2.2.4

- Lockstep with App Store 2.2.4; every published `@beacio/*` package moves together.
  `peerDependencies["@beacio/core"]` moves to `^2.2.4`.
- `useScan().start()` and `DeviceScanner` without filters preserve the browser's default scan options.
  The owning hook receives scan denials. Direct provider callers still get `null`.
- Starting another scan stops the previous consumer and marks it stopped. Stop, restart and
  unmount also cancel pending scans. A stale callback cannot restart an unmounted scanner.
- No 2.2.3 was published to npm: this package goes from 2.2.2 to 2.2.4.

## 2.2.3

- Lockstep with App Store 2.2.3; every published `@beacio/*` package moves together.
  `peerDependencies["@beacio/core"]` moves to `^2.2.3`.
- No source or API change since 2.2.2.

## 2.2.2 — 2026-11-30

- **`InstallationWizard` keeps the return record through `@beacio/core`**. The wizard
  saves and reads `beacio_return` with core's `saveReturnContext()` / `getReturnContext()` instead
  of its own copy of the key, so the record now also holds the return link, the page never asks
  for persistent storage, and the record is removed once the extension is active: by the wizard
  itself (core's `forgetReturnContext()`, when its check finds the extension active or the
  extension's ready event arrives), so also with `installPrompt` off, and by `initBeacio()` on the
  `installPrompt: true` path. The return link and the setup navigation are unchanged.
- **No API key, no event reports**. `BeacioConfig.apiKey` is removed: passing it is a
  type error. The provider no longer reports a `ble_request` event when `requestDevice()` runs.
  The iOS Safari install prompt is now switched on by `installPrompt: true` (default off) and calls
  `initBeacio()` without a key; `operatorName`, `startOnboardingUrl` and `appStoreUrl` work as before.
- **A cancelled connect is not an error**. Since `@beacio/core`'s `disconnect()` rejects
  a pending `connect()` with an `AbortError` `DOMException`, the hooks treat that rejection as a
  cancel. Before, they showed it as `GATT_OPERATION_FAILED`.
  - `useDevice().connect()`: no `error`; the state follows `device.connected`. When the hook's
    `disconnect()` or a device change came first, that `AbortError` sets no state, so a `connect()`
    made after the `disconnect()` keeps its own `'connecting'`, and the new device keeps its state.
  - `useDevice().connect()`'s service discovery: a failure after the hook's `disconnect()` or a
    device change sets no `error`.
  - The auto-reconnect attempt: no `error`, no `onReconnectFailure`, and it schedules no further
    attempt. `reconnectAttempt` goes back to `0`, unless the hook scheduled or cleared a reconnect
    in the meantime. This also holds for a `device.disconnect()` made outside the hook.
  - `useProfile().connect()`: no `error`. `useConnection()`, which reads `useDevice()`'s `error`,
    shows none either.
- Needs `@beacio/core` 2.2.2 or later, which exports `isAbortError`.

The entries below were written on 2026-10-31, when the version number moved. The entries above
were written after them: where the two differ, the entries above describe the released 2.2.2.

- Lockstep with App Store 2.2.2; every published `@beacio/*` package moves together.
  `peerDependencies["@beacio/core"]` moves to `^2.2.2`. There is no 2.2.1 npm release.
- **Stable callbacks.** `BeacioProvider`'s `requestDevice`, `getDevices`, `requestLEScan` and
  `stopScan`, `useBluetooth()`'s `requestDevice` and `getDevices`, `useScan()`'s `start` and
  `useConnection()`'s `connect` keep their identity across calls, and `useConnection()` reads its
  picker options at call time, so inline `filters` do not re-key `connect`. An effect keyed on one of
  them no longer re-runs in a loop: repeated `getDevices()` round trips, a new scan after one that did
  not start, or the picker reopening after a cancel. Two `start()` or `connect()` calls in one tick
  start one scan or open one picker.
- **Switching the `ble` instance.** Passing a different `ble` to `BeacioProvider` starts over for
  that instance: the old instance's scan is stopped, and `devices`, `isScanning`, `isAvailable`,
  `isLoading`, `error` and `useScan()`'s state describe only the new one. Calls still in flight on the
  old instance are dropped when they settle.
- **`<DeviceScanner>`**: after a scan stops, Start Scan (and Clear, when there are results) is
  offered again; before, a stopped scanner showed no controls. Stopping, restarting or unmounting
  cancels the `scanDuration` timer, so it no longer stops a later scan early. "Searching for
  devices..." is announced through a `role="status"` region. The header status ("● Scanning",
  "Found N device(s)"), the pre-scan "No devices found" line and the error icon are removed.
- **`<ServiceExplorer>`**: the raw connection-state word, the "Found N service(s)" line and the error
  icon are removed; the expand chevron is an SVG.
- **`<InstallationWizard>`**: the default `accentColor` is `#006edb` (white text at WCAG AA; was
  `#007aff`) and secondary text is `#636366`. "Return to …" is an accent-coloured text link instead
  of white text on green. The setup button copies the page URL (it copied a `beacio://return?url=…`
  link that Safari's address bar does not open), and "Link also copied" appears only after the copy
  succeeds. The star-rating row and the "How does this work?" disclosure are removed, and a themed
  wizard shows the privacy text once. The setup steps are read from `@beacio/core/detect`; in the
  released 2.2.2 they point to Safari's extension settings. The fallback icon is a Bluetooth mark.
- **`styles.css`**: colours meet WCAG AA (primary `#006edb`, danger `#d70015`, muted text
  `#636366`); the connecting button is no longer white on orange, and the device status is no longer
  green text. Devices render as one grouped list with a visible keyboard focus ring. Under
  `prefers-reduced-motion: reduce`, beacio's own animations and transitions stop, scoped to its
  `[data-beacio-*]` elements. The `--beacio-color-connected`, `--beacio-color-connecting`,
  `--beacio-color-disconnected` and `--beacio-color-idle` tokens and the `[data-beacio-status*]`
  rules, which no component renders, are removed.
- `getCharacteristicDisplayName('current_time')` returns "Current Time" instead of the raw name
  (the name is also a service's).
- **`<InstallationWizard>` privacy text**. The default privacy text and the privacy
  heading come from `EN_STRINGS` in `@beacio/core/detect` instead of a copy in this package, so
  the wizard shows the install sheet's English text: the heading "Privacy: Bluetooth data stays on
  your device" (it was "Privacy: No data collected") and the body "beacio processes all Bluetooth
  data locally on your device. Details: beacio.com/privacy". The old default body said nothing is
  ever collected or transmitted. A non-empty `privacyBody` prop still replaces the body text.

## 2.2.0 — 2026-09-19

- Lockstep with App Store 2.2.0; every published `@beacio/*` package moves together.
- **No source or API change.** Hooks and components are identical to 2.1.1.

## 2.1.1 — 2026-08-25

- Lockstep bump only. 2.1.1 is an **app-side release** (MetricKit crash-diagnostics forwarding and
  appex crash flushing in the Swift layer); every published `@beacio/*` package moves in
  lockstep with the App Store version.
- **No source or API change.** Hooks and components are identical to 2.1.0.

## 2.1.0 — 2026-08-25

- Version aligned with App Store / Safari extension **2.1.0** — every `@beacio/*` package now versions in lockstep with the app release.
- `peerDependencies["@beacio/core"]` moves to `^2.1.0`.
- No breaking change to the hook/component API relative to 1.2.0.

## 1.2.0 — 2026-07-28

- First stable release aligned with `@beacio/core@1.2.0` (`peerDependencies` now `^1.2.0`).
- No breaking changes to the hook/component API relative to 1.0.0; internal maintenance and packaging alignment only.

## 2.0.0-beta.2 — 2026-06-03

- Pre-release docs and packaging polish for the `2.0.0-beta` line.
- Clarified installation and Safari iOS setup so React consumers add `@beacio/core/auto` explicitly instead of relying on implicit install-time messaging.
- Expanded guidance for user-gesture-safe `requestDevice()` calls and cleanup of live notification subscriptions in React component lifecycles.
- Prepared lightweight CI bundle-size tracking shared with the package workspace to catch accidental distribution growth early.
