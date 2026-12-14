<p align="center">
  <a href="https://beacio.com"><img src="https://beacio.com/img/logo.png" alt="beacio" width="84" height="84"></a>
</p>

# @beacio/react

[![npm version](https://img.shields.io/npm/v/@beacio/react.svg)](https://www.npmjs.com/package/@beacio/react)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-blue.svg)](https://www.typescriptlang.org/)

React hooks and components for Web Bluetooth. Safari has no built-in Web Bluetooth. The free **beacio Safari extension** provides `navigator.bluetooth` on iPhone and iPad. Existing Web Bluetooth apps can work with no code changes. The SDK is optional. Keep native support on other platforms and preserve the user's framework, visual design and BLE protocol.

For a plain React app see the [SDK-free example](https://beacio.com/docs-md/quickstart-react.md).

## Installation

```bash
npm install @beacio/react @beacio/core
```

## Quick Start

In a browser component, mount the provider above hooks. Trigger the chooser from a tap. Do not hide Connect if an availability query returns false. Approval can happen on that first tap.

```tsx
import { BeacioProvider, useConnection } from '@beacio/react';

function Band() {
  const { connect, disconnect, device, status, isConnected, error } = useConnection({
    filters: [{ services: ['heart_rate'] }],
  });
  const pending = status === 'requesting' || status === 'connecting';
  return (
    <section>
      {!isConnected && <button type="button" disabled={pending}
        onClick={() => void connect()}>Connect band</button>}
      {device && <button type="button" onClick={disconnect}>Disconnect</button>}
      <p role="status">{error?.suggestion ?? (isConnected ? 'Connected' : status)}</p>
      <a href="https://beacio.com/setup" rel="noreferrer">Safari setup</a>
    </section>
  );
}

export default function App() {
  return <BeacioProvider><Band /></BeacioProvider>;
}
```

The hook's device is a `BeacioDevice`. For notifications use its `subscribeAsync` method or the hooks below. Clean up when the device changes or the component unmounts. No side-effect import is required.

## Hooks

Use hook snippets inside a component under the provider. Run actions from event handlers. Handle a null device or a failed operation before continuing.

### `useBluetooth()`

Main hook for Bluetooth availability and device requests.

```tsx
import { useBluetooth } from '@beacio/react';

const {
  isAvailable,          // Web Bluetooth available?
  isExtensionInstalled, // beacio extension installed?
  requestDevice,        // Request device (must be called from user gesture)
  getDevices,           // Get previously paired devices
  ble,                  // Core beacio instance
  backgroundSync,       // Background sync API
  peripheral,           // Peripheral mode API
  error,
} = useBluetooth();
```

Background sync and peripheral mode need a website pass: see https://beacio.com/docs#registered-websites.

### `useDevice(device, options?)`

Manage a device's connection lifecycle with optional auto-reconnect.

```tsx
import { useDevice } from '@beacio/react';

const {
  connectionState,   // 'disconnected' | 'connecting' | 'connected' | 'disconnecting'
  isConnected,
  isConnecting,
  connect,
  disconnect,
  services,          // Discovered GATT services
  error,
  autoReconnect,     // Current auto-reconnect state
  setAutoReconnect,  // Toggle auto-reconnect
  reconnectAttempt,  // Current reconnect attempt number (0 = not reconnecting)
} = useDevice(device, {
  autoReconnect: true,
  reconnectAttempts: 3,
  reconnectDelay: 1000,
  reconnectBackoffMultiplier: 2,
  onReconnectAttempt: (attempt, delayMs) => {},
  onReconnectSuccess: (attempt) => {},
  onReconnectFailure: (error, attempt, willRetry) => {},
});
```

### `useCharacteristic(device, serviceUUID, characteristicUUID)`

Read, write, and subscribe to a BLE characteristic. All operations delegate to the core SDK.

```tsx
import { useCharacteristic } from '@beacio/react';

const {
  value,              // Latest DataView value
  isNotifying,        // Currently subscribed?
  read,               // () => Promise<DataView | null>
  write,              // (value: BufferSource) => Promise<void>
  writeWithoutResponse,
  subscribe,          // (handler: (value: DataView) => void) => Promise<void>
  unsubscribe,
  error,
} = useCharacteristic(device, 'heart_rate', 'heart_rate_measurement');

// Heart Rate Measurement supports notifications. Use a documented
// readable or writable characteristic for other operations.
const begin = () => subscribe(handleReading); // use as a button handler
```

Use the [packet checks](https://beacio.com/examples-md/heart-rate.md) in `handleReading`. Explicitly confirm actuator writes for the selected device and session and critical writes individually.

### `useNotifications(device, service, characteristic, options?)`

Subscribe to characteristic notifications with a rolling history.

```tsx
import { useNotifications } from '@beacio/react';

const {
  value,          // Latest DataView
  history,        // Array<{ timestamp: Date, value: DataView }>
  isSubscribed,
  subscribe,      // () => Promise<void>
  unsubscribe,
  clear,          // Clear history
  error,
} = useNotifications(device, 'heart_rate', 'heart_rate_measurement', {
  autoSubscribe: true,
  maxHistory: 100,
});
```

The history timestamp marks delivery to the callback. For a timeline that can include delayed values, use the [raw event time and gap example](https://beacio.com/examples-md/heart-rate.md). Keep health data local.

### `useScan()`

Scan for nearby BLE advertisements in the foreground on supporting browsers. Call `start` directly from a tap. Stop on request and when the page is hidden. A provider owns one pending or live scan. Stop also cancels a pending request, though the browser may keep the permission sheet open.

```tsx
import { useEffect } from 'react';
import { useScan } from '@beacio/react';

function Nearby() {
  const { scanState, devices, start, stop, error } = useScan();
  const scanning = scanState === 'scanning';
  const message = error?.code === 'PERMISSION_DENIED'
    ? 'Tap Scan nearby and allow Bluetooth access.'
    : error?.suggestion ?? scanState;
  useEffect(() => {
    const hide = () => { if (document.hidden && scanning) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [scanning, stop]);

  return (
    <section>
      <button type="button" disabled={scanning}
        onClick={() => void start({ acceptAllAdvertisements: true })}>Scan nearby</button>
      <button type="button" disabled={!scanning} onClick={stop}>Stop</button>
      <p role="status">{message} · {devices.length} devices</p>
    </section>
  );
}
```

### `useBackgroundSync()`

Use the [iOS extras](https://beacio.com/docs-md/premium.md) for a background connection, an alert when a value changes or a nearby beacon. Check `isSupported`, verify the website pass and running companion, and request permission for alerts. Inspect `list()` and check for errors first. A connection registration can preserve an older program.

The hook exposes `requestBackgroundConnection`, `registerCharacteristicNotifications` and `registerBeaconScanning`. A failed operation can return null. Check `error`. Save the handle ID, target and purpose locally, then offer Stop with the matching handle's `unregister()`. Check the list again to confirm removal. The page can close while the registration remains active.

## Components

### `<BeacioProvider>`

Required context provider. Optionally accepts a pre-configured `beacio` instance.

```tsx
import { BeacioProvider } from '@beacio/react';

// Auto-creates beacio instance
<BeacioProvider config={{ installPrompt: true, operatorName: 'MyApp' }}>
  <App />
</BeacioProvider>

// Or pass an existing instance (useful for testing)
<BeacioProvider ble={existingBleInstance}>
  <App />
</BeacioProvider>
```

Use a guided install banner only on a public route with a shareable URL. On activation the banner can save or copy the complete URL and pass it to the setup page. For a private path, query or fragment show a plain [setup link](https://beacio.com/setup) with `rel="noreferrer"` and ask the user to return manually.

Config options

| Option | Type | Default | Description |
|---|---|---|---|
| `installPrompt` | `boolean` | `false` | Shows the iOS Safari install prompt when the extension is missing. |
| `operatorName` | `string` | — | Your app's name, shown in the install prompt. |
| `startOnboardingUrl` | `string` | beacio setup flow | The prompt's setup link. |
| `appStoreUrl` | `string` | beacio App Store listing | The prompt's App Store link. |

Passing a different `ble` instance later starts over for that instance: the old instance's scan is
stopped, and `devices`, `isScanning`, `isAvailable`, `isLoading` and `error` (and `useScan()`'s state)
describe only the new one. Calls still in flight on the old instance are dropped when they settle.

### `<DeviceScanner>`

List nearby advertisements. Selecting an advertisement does not grant GATT access. For a connection, use `useConnection` or `requestDevice` from a tap and include the services your app needs.

```tsx
import { DeviceScanner } from '@beacio/react';

<DeviceScanner
  filters={[{ services: ['heart_rate'] }]}
  onDeviceSelected={(device) => setDevice(device)}
  autoConnect={false}
  maxDevices={10}
  scanDuration={30000}
/>
```

### `<InstallationWizard>`

Guides users through beacio extension installation on Safari iOS.

```tsx
import { InstallationWizard } from '@beacio/react';

<InstallationWizard
  onComplete={() => console.log('Extension installed!')}
/>
```

## Error Handling

All hooks return a `BeacioError` with `.code` and `.suggestion` fields:

```tsx
const { error } = useDevice(device);

if (error) {
  console.log(error.code);       // e.g. 'GATT_OPERATION_FAILED'
  console.log(error.suggestion);  // e.g. 'Check that the device is in range'
}
```

## TypeScript

Types are re-exported from `@beacio/core` for convenience:

```tsx
import type { BeacioDevice, BeacioError, RequestDeviceOptions } from '@beacio/react';
import type { ConnectionState, UseDeviceReturn } from '@beacio/react';
```

## Migrating from Vanilla Web Bluetooth

Wrap your app with `<BeacioProvider>` (see Quick Start), then replace direct
`navigator.bluetooth` calls with the hooks. The hooks own the connection and
subscription lifecycle and clean up automatically on unmount, so manual
`gattserverdisconnected` listeners and teardown code can be deleted.

Keep working native Web Bluetooth code when you prefer. With hooks, call `connect` from a tap and react to the connected state. Never chain `device.gatt.connect()` onto a hook's wrapper. Compare the [native example](https://beacio.com/examples-md/heart-rate.md) and [typed component](#quick-start).

### Migration map

| Vanilla Web Bluetooth | @beacio/react |
|---|---|
| `navigator.bluetooth.requestDevice(options)` | `useBluetooth().requestDevice(options)` |
| `navigator.bluetooth.getDevices()` | `useBluetooth().getDevices()` |
| `device.gatt.connect()` / `.disconnect()` | `useDevice(device).connect()` / `.disconnect()` |
| `gattserverdisconnected` listener + manual retry | `useDevice(device)` and `connect()` on the next tap |
| `server.getPrimaryServices()` | `useDevice(device).services` |
| `characteristic.readValue()` | `useCharacteristic(...).read()` |
| `characteristic.writeValue(data)` | `useCharacteristic(...).write(data)` |
| `startNotifications()` + `characteristicvaluechanged` | `useNotifications(...)` or `useCharacteristic(...).subscribe(handler)` |
| `navigator.bluetooth.requestLEScan(options)` | `useScan().start(options)` |

Migration gotchas:

- `requestDevice` must still be called from a user gesture (button click) —
  the hook does not lift that platform requirement.
- Hook state replaces module-level `device` / `server` variables; keep the
  `BeacioDevice` in React state and pass it to the other hooks.
- Errors surface both from the thrown promise and the hook's `error` field
  (a `BeacioError` with `.code` / `.suggestion`).
- Custom service classes wrapping raw characteristics usually collapse into a
  small custom hook composed from `useCharacteristic` / `useNotifications`.

## Browser Support

In Safari on iPhone or iPad, use the beacio extension. Chrome on Android and supported desktop browsers can provide standard Web Bluetooth. Check methods individually, including foreground scanning and [iOS background and peripheral features](https://beacio.com/docs-md/premium.md).

## Publishing (maintainers)

Published to npm as [`@beacio/react`](https://www.npmjs.com/package/@beacio/react)
under the `@beacio` org (granular org read+write token required).
The tarball ships only `dist/`, `README.md`, `CHANGELOG.md`, `AGENTS.md` and
`LICENSE` (see `files` in `package.json`).

```bash
npm run build          # tsdown: ESM + CJS + native type declarations
npm pack --dry-run     # verify tarball contents
npm publish --access public            # production release
npm publish --access public --tag beta # prerelease
```

> The former standalone `docs/MIGRATION.md`, `docs/API.md` and `PUBLISHING.md`
> were folded into this README (archived 2026-07-02 — see git history).

## License

MIT
