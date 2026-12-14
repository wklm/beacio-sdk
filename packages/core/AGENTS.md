# @beacio/core — optional SDK

Safari has no built-in Web Bluetooth. The free **beacio Safari extension** provides `navigator.bluetooth` on iPhone and iPad. Existing Web Bluetooth apps can work with no code changes. The SDK is optional. Keep native support on other platforms and preserve the user's framework, visual design and BLE protocol.

Use the `Beacio` class for a `BeacioDevice` wrapper. The methods on the wrapper differ from those on a native `BluetoothDevice`. Read the [quickstart](https://beacio.com/docs-md/quickstart.md) first for ordinary Web Bluetooth or custom protocol work.

For TypeScript, add `@types/web-bluetooth` as a dev dependency. This SDK revision types `window.beacioIOS` and `characteristic.id` with `import type {} from '@beacio/core/global'`. Check your installed declarations and feature-detect the methods at runtime.

The optional [device catalog](https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/devices) includes local identification, reference packets, source licences and codecs. Use `@beacio/core/devices` in releases that export this subpath. No profile is required for custom GATT.

## Safari iOS setup checklist

1. [Install beacio](https://beacio.com/setup). Open Settings → Apps → Safari → Extensions → beacio. Turn on Allow Extension, then under Permissions choose Other Websites → Allow. If granting access from Safari instead, choose Allow on Every Website. Open the HTTPS site directly in Safari.
2. In your app, start device selection on a tap. Ask for the services you need and reconnect from a fresh gesture when necessary.
3. If you choose the SDK, use `Beacio` from `@beacio/core`. The detect and profiles imports are subpaths of this package. The optional `@beacio/core/auto` entry initializes setup guidance. Use it only on a public URL safe to share.

```typescript
import { Beacio } from '@beacio/core';

const ble = new Beacio();
async function readBatteryOnTap() {
  const device = await ble.requestDevice({
    acceptAllDevices: true, optionalServices: ['battery_service'],
  });
  try {
    await device.connect();
    const value = await device.read('battery_service', 'battery_level');
    if (value.byteLength !== 1 || value.getUint8(0) > 100) throw new Error('Invalid battery value');
    return value.getUint8(0);
  } finally {
    device.disconnect();
  }
}
```

Call the function from a button handler and display its result or the error. For plain HTML, see the [working battery page](https://beacio.com/examples-md/battery.md).

## Key API surface
- `new Beacio(options?)` — creates SDK instance, detects platform
- `ble.requestDevice(options?)` — opens device picker, returns `BeacioDevice`
- `ble.getAvailability()` — availability hint. Keep the first tap available.
- `device.connect()` / `device.disconnect()` — GATT connection lifecycle
- `device.read(service, characteristic)` — read a characteristic value
- `device.write(service, characteristic, value)` — write with response
- `device.writeWithoutResponse(service, characteristic, value)` — write without response
- `writeInWindows(target, chunks, options?)` — many writes without response, in windows (see Common tasks)
- `device.subscribe(service, characteristic, callback)` — returns unsubscribe function
- `device.notifications(service, characteristic, { maxQueueSize: 32 })` — async iterable of DataView values
- `device.on('disconnected', fn)` / `device.off('disconnected', fn)` — disconnect events
- `resolveUUID(name, kind?)` — converts human-readable names to full UUIDs; pass `'service'` or `'characteristic'` as `kind` for a name in both tables (`current_time`)
- `BeacioError` — typed error with `.code` (e.g. `BLUETOOTH_UNAVAILABLE`, `DEVICE_DISCONNECTED`, `DEVICE_NOT_FOUND`, `USER_CANCELLED`, `EXTENSION_NOT_ENABLED`, `GATT_OPERATION_FAILED`, `TIMEOUT` — the full table is in `README.md`) and a human/agent-readable `.suggestion`

## DO
- Use custom UUIDs or known service and characteristic names (`'heart_rate'`, `'battery_level'`) — `resolveUUID` handles conversion
- Call `device.connect()` before any read/write/subscribe
- Check `BeacioError.code` for programmatic error handling
- Store the unsubscribe function returned by `device.subscribe()` and call it on cleanup
- Try `@beacio/core/profiles` when it matches the documented protocol. Custom codecs and UUIDs work too.

## DO NOT
- Never guess writes, automate firmware or bypass vendor authentication. Confirm actuator writes for the device and session and critical writes individually.
- Do not catch errors silently — surface `BeacioError.code` and `.suggestion` to the user
- Do not call `device.read()` / `device.write()` before `device.connect()` — throws `DEVICE_DISCONNECTED`
- Do not access `device.raw` unless you need the underlying `BluetoothDevice` for an unsupported operation

For Safari device grants and iframe delegation, see the [SDK integration instructions](https://github.com/wklm/beacio-sdk/blob/main/packages/AGENTS.md#safari-on-iphone).

## Common Mistakes

### User Gesture Required (Safari iOS)
`requestDevice()` MUST be called from a user gesture (click/tap handler). Call directly from the tap. A missing gesture can cause a SecurityError.

```typescript
// CORRECT — user gesture required on Safari iOS
button.addEventListener('click', async () => {
  const device = await ble.requestDevice({ filters: [{ services: ['heart_rate'] }] });
});

// WRONG — page load lacks a user gesture
window.addEventListener('load', async () => {
  const device = await ble.requestDevice({ filters: [{ services: ['heart_rate'] }] }); // SecurityError
});
```

### UUID Format

These two calls are equivalent. Use documented vendor UUIDs for custom services and characteristics, including protocols outside the built-in profiles. Grant the service in `requestDevice` first.
```typescript
// CORRECT — human-readable name, SDK resolves automatically
await device.read('battery_service', 'battery_level')

// Equivalent full UUIDs
await device.read('0000180f-0000-1000-8000-00805f9b34fb', '00002a19-0000-1000-8000-00805f9b34fb')
```

### Connection Before Operations
```typescript
// CORRECT — connect first
await device.connect()
const data = await device.read('battery_service', 'battery_level')

// WRONG — read without connecting
const data = await device.read('battery_service', 'battery_level') // throws DEVICE_DISCONNECTED
```

### Error Handling
```typescript
// CORRECT — check error code, use suggestion
try {
  await device.read('battery_service', 'battery_level')
} catch (e) {
  if (e instanceof BeacioError) {
    console.error(e.code, e.suggestion) // machine-readable + actionable
  }
}

// WRONG — swallow errors
try {
  await device.read('battery_service', 'battery_level')
} catch (e) {
  console.log(e)
}
```

## Common tasks

### Subscribe to notifications
```typescript
const unsub = device.subscribe('heart_rate', 'heart_rate_measurement', (value) => {
  handleReading(value); // Validate flags and length before decoding.
});
// Later: unsub();
```

### Async iteration over notifications
```typescript
for await (const value of device.notifications('heart_rate', 'heart_rate_measurement', { maxQueueSize: 32 })) {
  handleReading(value);
}
```

### Send many writes without response
`writeInWindows(target, chunks, options)` sends many writes without response in windows: it issues up to `window` writes without waiting between them, waits for all of them, then goes on. A page that waits for every write pays one round trip per write; in windows, beacio can take them together.

```js
import { writeInWindows } from '@beacio/core';

const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
const target = { writeValueWithoutResponse: (v) => device.writeWithoutResponse(NUS_SERVICE, NUS_RX, v) };
const size = 20; // from your peripheral's protocol, or device.getWriteLimits()
const chunks = [];
for (let i = 0; i < payload.byteLength; i += size) chunks.push(payload.subarray(i, i + size));
const result = await writeInWindows(target, chunks, { onProgress: (p) => console.log(p.chunksWritten) });
```

The target is anything with the standard `writeValueWithoutResponse`: a characteristic, or the one-line wrapper above for a `BeacioDevice`. You supply the chunks; their size comes from your peripheral's protocol or `device.getWriteLimits()`, at most 512 bytes each. The helper copies each chunk's bytes when it takes it, so you may reuse one buffer for every chunk. The default `window` is 16 with a beacio extension recent enough to take writes together, and 1 everywhere else, which waits for each write: other browsers refuse a write while another is pending. An explicit `window` is used as given, so do not pass a window above 1 for other browsers.

After a rejection the helper waits for the rest of the window. If some chunks were written, it throws `WRITE_INCOMPLETE` with the browser error as its `cause`. The count covers consecutive writes from the start. Later chunks may also have arrived. If none were written, it forwards the device error as a `BeacioError` or reports `DEVICE_DISCONNECTED` after a disconnect.

Treat `WRITE_INCOMPLETE` as **unsafe to retry**. A second call starts at the first chunk. Check the actual device state and protocol before asking for approval for a new write. This also applies to older SDKs that reported `isRetriable: true`.

An abort of `signal` stops the run after the current window and rejects with `signal.reason`; if every chunk was already written, the call resolves. `onProgress` is called after each window whose writes all resolved, the last one too; not after a window with a rejected write, or one an abort or a disconnect cut short before all its writes were issued. If it throws, the run stops and rejects with that error, and the writes already made stay made. The result is `{ chunksWritten, bytesWritten }`.

### Handle disconnection
```typescript
device.on('disconnected', () => {
  console.log('Device disconnected');
});
```

### Error handling
```typescript
try {
  await device.read('battery_service', 'battery_level');
} catch (e) {
  if (e instanceof BeacioError) {
    switch (e.code) {
      case 'DEVICE_DISCONNECTED': /* reconnect */ break;
      case 'GATT_OPERATION_FAILED': /* retry or surface */ break;
    }
  }
}
```
