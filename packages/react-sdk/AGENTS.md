# @beacio/react — optional Bluetooth hooks

Safari has no built-in Web Bluetooth. The free **beacio Safari extension** provides `navigator.bluetooth` on iPhone and iPad. Existing Web Bluetooth apps can work with no code changes. The SDK is optional. Keep native support on other platforms and preserve the user's framework, visual design and BLE protocol.

To use the hooks install `@beacio/react` and `@beacio/core`. Call `useConnection` inside a `BeacioProvider`. Start from the user's gesture. A false availability result must not prevent the first request. Avoid opening a chooser automatically on page load or inside an effect.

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

The device is a `BeacioDevice` wrapper. Use `device.read` for a readable characteristic such as Battery Level and `device.subscribeAsync` for notifications such as Heart Rate Measurement. On cleanup remove listeners, stop receiving values and disconnect. After reconnect, check grants and restore the correct listener once. Choose standard or custom UUIDs to match the real device.

Use a guided install banner only on a public route with a shareable URL. On activation the banner can save or copy the complete URL and pass it to the setup page. For a private path, query or fragment show a plain [setup link](https://beacio.com/setup) with `rel="noreferrer"` and ask the user to return manually.

## Hook reference

| Hook | Purpose | Key returns |
|---|---|---|
| `useBluetooth()` | Main entry — availability, device requests | `isAvailable`, `isSupported`, `requestDevice`, `getDevices`, `error` |
| `useDevice(device)` | Manage a specific device | `isConnected`, `isConnecting`, `connect`, `disconnect`, `services`, `error` |
| `useScan()` | BLE scanning | `start`, `stop`, `scanState`, `devices` |
| `useProfile(ProfileClass, device)` | Bind a `@beacio/core/profiles` profile to a device | `profile`, `connect`, `error` |
| `useNotifications(device, service, characteristic)` | Characteristic notifications | `subscribe`, `unsubscribe`, `value`, `history`, `error` |
| `useCharacteristic(device, service, characteristic)` | Read/write a single characteristic | `read`, `write`, `value`, `error` |
| `useConnection(options)` | Single-device selection and connection | `device`, `connect`, `disconnect`, `status`, `isConnected`, `error` |
| `useBackgroundSync()` | Background connection, local alerts and beacon scans | `list`, `requestPermission`, `requestBackgroundConnection`, `registerCharacteristicNotifications`, `registerBeaconScanning` |

Check `error` after a failed request. Before adding persistent work, review active registrations. Retain the handle ID and purpose locally and offer Stop with the owned handle's `unregister()`. The history time recorded by `useNotifications` is callback time. For delayed data see [the live example](https://beacio.com/examples-md/heart-rate.md).

## Pre-built components
- `<DeviceScanner />` — device discovery UI
- `<ServiceExplorer />` — browse GATT services/characteristics
- `<InstallationWizard />` — iOS extension install guide

## Device behavior

Leave a working native React app intact. [SDK-free React example](https://beacio.com/docs-md/quickstart-react.md). Check `window.beacioIOS` if the app benefits from [background connections, alerts, timed programs or peripheral mode](https://beacio.com/docs-md/premium.md). Confirm actuator writes per session and device and critical writes individually. Keep device data local.
