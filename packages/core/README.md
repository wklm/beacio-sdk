<p align="center">
  <a href="https://beacio.com"><img src="https://beacio.com/img/logo.png" alt="beacio" width="84" height="84"></a>
</p>

# @beacio/core — Bluetooth LE for web apps

Safari has no built-in Web Bluetooth. The free **beacio Safari extension** provides `navigator.bluetooth` on iPhone and iPad. Existing Web Bluetooth apps can work with no code changes. The SDK is optional. Keep native support on other platforms and preserve the user's framework, visual design and BLE protocol.

[Start with runnable HTML](https://beacio.com/docs-md/quickstart.md) · [iOS background and peripheral features](https://beacio.com/docs-md/premium.md)

## Optional installation

```bash
npm install @beacio/core
```

For TypeScript, add `@types/web-bluetooth` as a dev dependency. This SDK revision types `window.beacioIOS` and `characteristic.id` with `import type {} from '@beacio/core/global'`. Check your installed declarations and feature-detect the methods at runtime.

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

## Selective imports & tree-shaking

```typescript
import { Beacio, BeacioDevice, BeacioError } from '@beacio/core';

import { resolveUUID, getServiceName } from '@beacio/core';

import { detectPlatform } from '@beacio/core';
```

Profiles and React are optional.

## Scanning for devices

### Filter by service UUID

```typescript
import { Beacio } from '@beacio/core';

const ble = new Beacio();
const device = await ble.requestDevice({
  filters: [{ services: ['heart_rate'] }],
});
```

### Filter by name or name prefix

```typescript
// Pick one filter in the button handler.
const device = await ble.requestDevice({
  filters: [{ name: 'MyDevice' }], // or [{ namePrefix: 'My' }]
  optionalServices: ['heart_rate'],
});
```

### Combined filters

```typescript
const device = await ble.requestDevice({
  filters: [
    { services: ['heart_rate'] },
    { name: 'MyDevice', services: ['battery_service'] },
  ],
});
```

### Accept all devices

```typescript
const device = await ble.requestDevice({
  acceptAllDevices: true,
  optionalServices: ['heart_rate', 'battery_service'],
});
```

### Handling chooser errors

```typescript
import { Beacio, BeacioError } from '@beacio/core';

const ble = new Beacio();
try {
  const device = await ble.requestDevice({
    filters: [{ services: ['heart_rate'] }],
  });
} catch (err) {
  if (err instanceof BeacioError) {
    switch (err.code) {
      case 'USER_CANCELLED':
      case 'DEVICE_NOT_FOUND':
      case 'BLUETOOTH_UNAVAILABLE':
      case 'EXTENSION_NOT_INSTALLED':
      case 'EXTENSION_NOT_ENABLED':
        // Each code's meaning: the error code table below.
        break;
    }
    console.log(err.suggestion); // Human-readable recovery hint
  }
}
```


## Connecting & GATT service access

### Connect and read a characteristic

```typescript
await device.connect();
const value = await device.read('battery_service', 'battery_level');
if (value.byteLength === 1 && value.getUint8(0) <= 100) showLevel(value.getUint8(0));
```

### Write a characteristic

Use only a documented writable characteristic and an approved payload. A Battery Level characteristic is for reading. See [Nordic UART](#writes-and-mtu-aware-chunking) for a write example.

### UUID formats

You can use Bluetooth SIG short names or full 128-bit UUIDs interchangeably:

```typescript
// These are equivalent:
await device.read('battery_service', 'battery_level');
await device.read('0000180f-0000-1000-8000-00805f9b34fb', '00002a19-0000-1000-8000-00805f9b34fb');
```

Use `resolveUUID()` to convert names to full UUIDs:

```typescript
import { resolveUUID, getServiceName } from '@beacio/core';

resolveUUID('heart_rate');               // '0000180d-0000-1000-8000-00805f9b34fb'
getServiceName('0000180d-0000-1000-8000-00805f9b34fb'); // 'heart_rate'
```

Pass service and characteristic IDs to `read()`, `write()` or `subscribe()`. The SDK discovers the handles.

## Notifications & subscriptions

Heart Rate Measurement is a notification. Use a device granted the Heart Rate Service. For a complete decoder with length checks, see [live readings](https://beacio.com/examples-md/heart-rate.md). The examples below pass each DataView to your local decoder.

### Callback-based

```typescript
const unsub = device.subscribe('heart_rate', 'heart_rate_measurement', (value) => {
  handleReading(value);
});

// Later: clean up before disconnecting
unsub();
```

`subscribe()` returns a cleanup function immediately. Await `subscribeAsync()` to catch setup failures.

```typescript
const unsub = await device.subscribeAsync('heart_rate', 'heart_rate_measurement', (value) => {
  handleReading(value);
});
```

### Async iterable

```typescript
for await (const value of device.notifications('heart_rate', 'heart_rate_measurement', { maxQueueSize: 32 })) {
  handleReading(value);
  if (shouldStop) break;
}
```

The iterator processes notifications sequentially. Break the loop on mode change, unmount or navigation to stop the stream.

Set `maxQueueSize` to bound pending notifications. On overflow the SDK emits a `'queue-overflow'` device event. With the default `overflowStrategy: 'error'`, the iterator rejects instead of silently dropping values.

```typescript
device.on('queue-overflow', (event) => {
  console.warn('Notification queue overflow', event);
});
```

Size the queue for UI latency. If parsing falls behind, move it outside the loop. See [power management](./POWER_MANAGEMENT.md).

## Connection lifecycle & cleanup

Set a connection limit when using several peripherals.

```typescript
import { Beacio, DEFAULT_BEACIO_OPTIONS } from '@beacio/core';

const ble = new Beacio({ ...DEFAULT_BEACIO_OPTIONS, maxConnections: 2 });
```

When that limit is reached, `connect()` and `connectWithRetry()` throw `CONNECTION_LIMIT_REACHED` with a suggestion to disconnect another device or raise the limit.

### Graceful disconnect

Always clean up subscriptions before disconnecting. `disconnect()` is synchronous and `device.on('disconnected', ...)` receives `'intentional'` or `'unexpected'` so callers can distinguish user-initiated teardown from link loss:

```typescript
const unsub = device.subscribe('heart_rate', 'heart_rate_measurement', callback);

// When done:
unsub();             // 1. Remove subscription
device.disconnect(); // 2. Then disconnect
```

### Handle unexpected disconnections

```typescript
device.on('disconnected', () => {
  console.log('Device disconnected');
  // Fires for both intentional disconnect() calls and unexpected drops
});
```

Use `device.getLastDisconnectReason()` to query the most recent disconnect cause, and `device.getActiveSubscriptions()` to inspect which subscriptions are currently active or waiting for auto-recovery.

For transient drops, offer this bounded retry from a new tap.

```typescript
await device.connectWithRetry({
  maxAttempts: 4,
  delayMs: 500,
  backoffMultiplier: 2,
});
```

## Writes and MTU-aware chunking

**Write approval** · Start read-only. Confirm actuator writes per device and connection session. Reset consent on disconnect, reload, target change or revocation. Confirm every critical write and approve persistent actions separately. Never automate firmware or bypass vendor authentication.

See [consent and packet validation](https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/devices#write-consent) for supported commands. Use the write mode the protocol requires. The default is `'with-response'`. Split data only if the device can reassemble it. Never replay a write without protocol support and user authorization.

The examples below write to the Nordic UART Service (NUS). NUS is a vendor service, so it has no Bluetooth SIG name: pass its full 128-bit UUIDs. (For a ready-made NUS client, see `NordicUARTProfile` in `@beacio/core/profiles`.)

```typescript
// Nordic UART Service: vendor 128-bit UUIDs, not SIG registry names.
const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // host -> device (the write side)

await device.write(NUS_SERVICE, NUS_RX, payload, {
  mode: 'without-response',
  timeoutMs: 500,
});
```

For payloads that may or may not fit in a single ATT write, use `writeAuto()` to pick the smallest correct path based on negotiated limits and MTU:

```typescript
const result = await device.writeAuto(NUS_SERVICE, NUS_RX, payload, {
  mode: 'without-response',
  maxRetries: 0,
});

console.log(result.fragmented, result.chunkCount);
```

For fully manual control, use `writeLarge()` or `writeFragmented()`:

```typescript
const result = await device.writeFragmented(NUS_SERVICE, NUS_RX, payload, {
  maxRetries: 0,
});

console.log(result.bytesWritten, result.retryCount);
```

Partial transfer failures throw `BeacioError` with code `WRITE_INCOMPLETE` and retry metadata when available. Use `device.getWriteLimits()`, `device.getMtu()`, or `device.getEffectiveMtu()` when you need to choose chunk sizes explicitly. Every chunk size, explicit or derived, is capped at 512 bytes, the Web Bluetooth maximum attribute value length.

### `writeInWindows()`

`writeInWindows(target, chunks, options)` issues up to `window` writes without response at once, waits for all, then goes on. Awaiting each write costs a round trip; in windows, beacio takes them together.

```js
import { writeInWindows } from '@beacio/core';

const target = { writeValueWithoutResponse: (v) => device.writeWithoutResponse(NUS_SERVICE, NUS_RX, v) };
const size = 20; // from your peripheral's protocol, or device.getWriteLimits()
const chunks = [];
for (let i = 0; i < payload.byteLength; i += size) chunks.push(payload.subarray(i, i + size));
const result = await writeInWindows(target, chunks, { onProgress: (p) => console.log(p.chunksWritten) });
```

The target can also be a characteristic. Chunks (at most 512 bytes) are copied when taken, so a buffer may be reused. The default `window` is 16 with a beacio extension recent enough to take writes together, else 1 (wait for each write): other browsers refuse a write while one is pending, so pass no larger `window` there.

A rejected write is not retried: once the window settles, it rejects with `WRITE_INCOMPLETE` (the message counts the chunks written in a row; `cause` is the browser's error), or, if none was written, with that error as a `BeacioError` or `DEVICE_DISCONNECTED` after a disconnect (a `BeacioDevice` wrapper passes on its own error). **Only your protocol can decide whether resending is safe: later chunks of the failed window may have arrived too. Never retry blindly.** Aborting `signal` ends the run after the current window unless all was written; `onProgress` runs after each fully resolved window (its throw ends the run; writes made stay made); `result` is `{ chunksWritten, bytesWritten }`.

## Error handling

`requestDevice()` still must run inside a user gesture on Safari iOS. If you call it during page load, inside `setTimeout`, or from a framework lifecycle hook, the SDK surfaces that failure as `PERMISSION_DENIED` and the suggestion points back to a user gesture handler.

The SDK reports most failures as a `BeacioError`, with a typed `code` and a human-readable `suggestion`:

```typescript
import { BeacioError } from '@beacio/core';

try {
  await device.connect();
  const value = await device.read('battery_service', 'battery_level');
} catch (err) {
  if (err instanceof BeacioError) {
    console.log(err.code);       // e.g. 'SERVICE_NOT_FOUND'
    console.log(err.message);    // Technical detail
    console.log(err.suggestion); // User-facing recovery hint
    console.log(err.retryAfterMs); // Suggested retry delay for transient failures
  }
}
```

Not every error is a `BeacioError`, so check `err instanceof BeacioError` first, as above. Raw errors include these; the list is not complete:

- An aborted `connect()` or `connectWithRetry()` rejects with an `AbortError` `DOMException`, as in Web Bluetooth. A connect is aborted when `disconnect()` is called before it completes, or when the underlying `gatt.connect()` rejects with `AbortError`, which is passed through unchanged. Test for it with `isAbortError(err)`.
- A call such as `read()` or `write()` on a service that your `requestDevice()` options did not declare rejects with a `SecurityError` `DOMException`. Its message names the service to add to `optionalServices`.
- A `read()` or `write()` on a connected device rejects with a `TypeError` when the service or characteristic is neither a UUID nor a known Bluetooth SIG name. In `requestDevice()` options, such a name rejects with `INVALID_PARAMETER`.

**Error codes:**

| Code | When |
|------|------|
| `INVALID_PARAMETER` | Invalid argument passed to an SDK method (e.g. negative timeout, malformed UUID in `requestDevice()` options) |
| `BLUETOOTH_UNAVAILABLE` | Bluetooth is off or not supported |
| `EXTENSION_NOT_INSTALLED` | iOS Safari: extension not active |
| `EXTENSION_NOT_ENABLED` | Follow the specific startup, timeout or reload message. For “User has not enabled Web Bluetooth for this origin.” activate the site in Safari. On iPhone, tap Page Menu. On iPad in full-width Safari, tap Manage Extensions in the address bar. Choose beacio → Enable Web Bluetooth and retry. |
| `PERMISSION_DENIED` | User denied Bluetooth permission |
| `CONSENT_REQUIRED` | Device write session lacks approval for this target or action |
| `DEVICE_NOT_FOUND` | No matching devices in range |
| `DEVICE_DISCONNECTED` | Device disconnected during operation |
| `CONNECTION_TIMEOUT` | Connection attempt timed out |
| `SERVICE_NOT_FOUND` | Requested GATT service not on device |
| `CHARACTERISTIC_NOT_FOUND` | Requested characteristic not on device |
| `CHARACTERISTIC_NOT_READABLE` | Characteristic doesn't support read |
| `CHARACTERISTIC_NOT_WRITABLE` | Characteristic doesn't support write |
| `CHARACTERISTIC_NOT_NOTIFIABLE` | Characteristic doesn't support notifications |
| `GATT_OPERATION_FAILED` | Generic GATT operation failure |
| `SCAN_ALREADY_IN_PROGRESS` | Another scan is already running |
| `CONNECTION_LIMIT_REACHED` | The current `beacio` instance has already reached `maxConnections` |
| `USER_CANCELLED` | User dismissed the device picker |
| `TIMEOUT` | Operation timed out |
| `WRITE_INCOMPLETE` | A multi-part or interrupted write transferred only part of the payload |

## API

### `Beacio`

| Member | Description |
|--------|-------------|
| `new Beacio(options?)` | Create SDK instance |
| `requestDevice(options?): Promise<BeacioDevice>` | Scan and select a BLE device |
| `getDevices(): Promise<BeacioDevice[]>` | Return already-granted devices when supported by the browser |
| `getAvailability(): Promise<boolean>` | Availability hint. Keep Connect enabled. |
| `maxConnections: number \| null` | Optional SDK-managed connection pool limit |
| `platform: Platform` | Current platform (`'safari-extension'`, `'native'`, `'unsupported'`) |
| `isSupported: boolean` | Whether Web Bluetooth is available |

### `BeacioDevice`

| Member | Description |
|--------|-------------|
| `id: string` | Unique device identifier |
| `name: string \| null` | Advertised device name |
| `connect(): Promise<void>` | Connect to the device |
| `connectWithRetry(options?): Promise<void>` | Connect with retry/backoff using SDK retry metadata |
| `disconnect(): void` | Disconnect from the device |
| `read(service, characteristic): Promise<DataView>` | Read a characteristic value |
| `write(service, characteristic, value): Promise<void>` | Write a value (`ArrayBuffer` or `Uint8Array`) |
| `writeAuto(service, characteristic, value, options): Promise<WriteAutoResult>` | Auto-select single vs fragmented write based on current limits |
| `writeFragmented(service, characteristic, value, options): Promise<WriteFragmentedResult>` | Chunked write with retry metadata |
| `writeLarge(service, characteristic, value, options): Promise<WriteLargeResult>` | Chunked write helper |
| `subscribe(service, characteristic, callback): () => void` | Subscribe to notifications; returns unsubscribe function |
| `subscribeAsync(service, characteristic, callback): Promise<() => void>` | Await notification setup and get unsubscribe function |
| `notifications(service, characteristic, { maxQueueSize, ... }): AsyncIterable<DataView>` | Async iterable of notification values with explicit queue bound |
| `getWriteLimits(): Promise<WriteLimits>` | Report transport write limits when available |
| `getMtu(): Promise<number \| null>` | Return negotiated MTU when exposed by the platform |
| `getEffectiveMtu(): Promise<number>` | Return a best-effort MTU, defaulting to 23 |
| `getLastDisconnectReason(): DisconnectReason \| null` | Return the most recent disconnect reason |
| `getActiveSubscriptions(): ActiveSubscription[]` | Inspect active or auto-recovering subscriptions |
| `on('disconnected' \| 'queue-overflow' \| 'subscription-lost' \| 'reconnected', listener): () => void` | Listen and return an unsubscribe function |
| `addErrorListener(listener): () => void` | Subscribe to internal async callback errors |

### `BeacioError`

| Member | Description |
|--------|-------------|
| `code: BeacioErrorCode` | Typed error code (see table above) |
| `message: string` | Error detail |
| `suggestion: string` | Human-readable recovery hint |
| `docsUrl?: string` | Public recovery guide when available |
| `isRetriable: boolean` | Connection retry hint. Never replay a write on this signal. |
| `retryAfterMs?: number` | Suggested delay before retrying when known |
| `BeacioError.from(error, fallbackCode)` | Wrap unknown errors |

### Utility functions

| Function | Description |
|----------|-------------|
| `resolveUUID(name, kind?): string` | Convert Bluetooth SIG name to full 128-bit UUID; `kind` (`'service'` \| `'characteristic'`) picks the table for a name in both, e.g. `current_time` |
| `getServiceName(uuid): string \| undefined` | Get human-readable service name from UUID |
| `getCharacteristicName(uuid): string \| undefined` | Get human-readable characteristic name from UUID |
| `detectPlatform(): Platform` | Returns `'safari-extension'`, `'native'`, or `'unsupported'` |
| `isAbortError(err): boolean` | True for an `AbortError` `DOMException`, such as an aborted `connect()` |
| `writeInWindows(target, chunks, options?)` | Writes without response in windows |

## AI agent integration

MCP server for coding agents (Claude Code, Cursor, Copilot):

```
npx --yes --package=@beacio/mcp@2.2.4 beacio-mcp
```

[Agent reference](https://beacio.com/llms-full.txt)
