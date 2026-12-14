# Find a BLE interface and test its packets

Build for the device and protocol you have. A web app can use `navigator.bluetooth` directly. On iPhone or iPad, the [beacio Safari extension](https://beacio.com/setup) supplies it on HTTPS. See the [standalone HTML examples](https://beacio.com/docs-md/quickstart.md) for a central and a peripheral.

**No package needed.** The tables below give the identifiers and sample packets. [The catalog](catalog.ts) contains the example bytes, per-operation confirmation, source links and known limitations. The optional `@beacio/core/devices` entry provides those facts as `deviceProfiles` plus local matching and pure packet codecs. These run locally. Only an explicit call to [`session.send`](#write-consent) writes to an existing Bluetooth connection. Use a package version that exports `./devices`.

## Identify without guessing

1. From a tap, open the chooser immediately. Use advertised service filters when reliable, or `acceptAllDevices: true` with known `optionalServices` and no filters. Names alone grant no access. Never infer control commands from a device name.
2. Keep the granted service and its characteristics together. A device can expose unrelated profiles. A device class such as a heart rate sensor says little about a specific model.
3. For SwitchBot, a shared service cannot distinguish a curtain from a light. Use a model the user has confirmed or an observed service-data type byte. Never infer authorization from a match. Verify properties and firmware support before sending even a status request.

Here is an optional read-only check for the shared service. Call it from a tap. It intentionally reports ambiguity when no model was selected. A new connection starts a new consent session.

```typescript
import { identifyDevice, SWITCHBOT_GATT } from '@beacio/core/devices';
import type { CurtainModel } from '@beacio/core/devices';

export async function inspectCurtain(model?: CurtainModel) {
  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [SWITCHBOT_GATT.service],
  });
  if (!device.gatt) throw new Error('No GATT server available');
  const server = await device.gatt.connect();
  try {
    const service = await server.getPrimaryService(SWITCHBOT_GATT.service);
    const characteristics = await service.getCharacteristics();
    return identifyDevice({
      model,
      gatt: [{ service: service.uuid, characteristics: characteristics.map(c => c.uuid) }],
    });
  } finally {
    server.disconnect();
  }
}
```

Return `kind` and `nextStep` to the operator. Each entry in `matches` includes the profile ID, version, confidence, model if known, evidence and missing checks. A complete match means the observed interface resembles the documentation. It cannot prove identity, ownership, firmware compatibility, or safe operation.

- **Unknown or ambiguous** — Keep the app's custom protocol path. Ask for the model or UUIDs needed to continue. Give additional services through a fresh chooser action. Check the [Web Bluetooth blocklist](https://github.com/WebBluetoothCG/registries/blob/master/gatt_blocklist.txt). Do not attempt excluded operations.
- **Authentication required** — Pass `authentication: 'required'` and follow the vendor's authorized flow. A model family alone cannot establish that its interface is open.
- **Other transport** — Pass the known transport, such as `'zigbee'`, `'commissioning-only'` or `'advertisement-only'`. A beacon or BLE commissioning flow can exist without GATT application controls.
- **Privacy** — Treat names and packets as untrusted. Keep observations local. Never put addresses, raw advertisements, health readings or device history into URLs, prompts or diagnostics by default.

## SwitchBot command and notification pair

Grant service `cba20d00-224d-11e6-9fb8-0002a5d5c51b`. Check the actual properties. Subscribe to `cba20003-224d-11e6-9fb8-0002a5d5c51b` before sending a request to `cba20002-224d-11e6-9fb8-0002a5d5c51b`. The vendor's curtain screenshots and the [reference integration](https://github.com/sblibs/pySwitchbot/blob/bc0a5325e8f192ea6b2547d5c3bf70d1d327a803/switchbot/devices/device.py) confirm these directions.

If service data is available, pass `serviceData: [{ service: 'fd3d', firstByte }]`. Only the low seven bits of the first data byte identify the type. Original Curtain firmware before 4.6 can use `000d`. From 4.6 the device may omit the 128-bit service in advertising. Keep the grant in `optionalServices`.

| Profile ID | Type bytes (hex) | Example request (hex) | Meaning |
| --- | --- | --- | --- |
| `switchbot-curtain` | 63 or 43 | `570f450105ff32` | Move the chain to 50% closed. |
| `switchbot-curtain-3` | 7b or 5b | `570f4501050032` | Move to 50% at high speed. Replace the speed byte 00 with 01 for low speed. |
| `switchbot-blind-tilt` | 78 or 58 | `570f4501010132` | Open at tilt 50 using the individual format. Firmware determines the format. |
| `switchbot-color-bulb` | 75 or 55 | `570f4801` | Read light state. |
| `switchbot-plug-mini` | US 67 or 47, JP 6a or 4a | `570f5101` | Read power state. Select `switchbot-plug-mini-us` or `switchbot-plug-mini-jp` explicitly. |

**Curtain walkthrough.** Serialize all requests. Replies do not carry a request ID.

1. Read info with `5702`. Decode the notification with `decodeCurtainReply('info', value)`. Check calibration, direction, fault, motion and chain length. The firmware byte is raw. The documentation gives no verified firmware allowlist. Resolve a mismatch or an authentication challenge before continuing.
2. Query status with `570f468101`. The reply `01000001314e0000` describes one stationary curtain at 49% closed, battery 78%. A delayed action or movement means the result is pending.
3. With authorization for that target and every affected curtain, use `encodeCurtainPosition(model, percentClosed)`. Positions are integers, from 0 open to 100 closed. A response like `016400` acknowledges the action with the first curtain still at 100%. It cannot establish the final position.
4. Read status again within a bounded interval. Check motion, delay, chain length and actual positions. Show a mismatch or timeout clearly. After a lost reply, reconnect and resubscribe before checking state. Never replay a movement automatically. Status 03 means busy, 06 low power and 0e disconnected. A protocol or mode refusal requires matching documentation.

For the other three products use `encodeSwitchBotCommand` and `decodeSwitchBotReply`. A blind can use different formats even within one model. Choose one supported command. Leave writes disabled if the correct format is unknown.

## Write consent

Start read-only. The CLI and MCP server generate code and provide guidance. Your app verifies the device, asks the user and performs any write. The optional `createWriteSession` helper checks documented SwitchBot commands on an **already connected** Web Bluetooth device. For the SDK wrapper pass `device.raw`. Use your own GATT protocol and consent controls for other devices.

- `read` covers measurements and exact status queries. Even a query sent to a command characteristic must match the selected profile. The Nordic UART example describes incoming bytes only. Your application defines its framing and commands.
- `actuate` with `connection-session` requires approval for the specific target and actions. For example, call `session.grant(['position'])` after confirming the direction, range and every affected curtain. A grant replaces previous approvals.
- `actuate-critical` always requires `per-write`. Identify what the plug powers first. Confirm **each** Plug Mini power change, including both on and off. A grant is consumed before dispatch even if the request fails. Never automate a critical action or firmware update. Require separate approval and a working stop control for any persistent program.

For a verified US or JP Plug Mini, subscribe to replies first and use the same command characteristic throughout. Create this control once per connection. Call `setPower` from the user's action and serialize requests. The app supplies a verified load description and asks for approval immediately before granting it.

```typescript
import { createWriteSession, encodeSwitchBotCommand } from '@beacio/core/devices';

export function plugControls(
  device: BluetoothDevice,
  tx: BluetoothRemoteGATTCharacteristic,
  model: 'switchbot-plug-mini-us' | 'switchbot-plug-mini-jp',
  load: string,
) {
  const session = createWriteSession({ device, profile: 'switchbot-plug-mini' });
  return {
    revoke: session.revoke,
    async setPower(on: boolean) {
      const bytes = encodeSwitchBotCommand({ model, action: 'power', on });
      if (!load.trim() || !window.confirm(`Turn ${load} ${on ? 'on' : 'off'} now?`)) return;
      session.grant(['power']);
      await session.send('power', bytes, tx);
    },
  };
}
```

Check the actual state with a fresh status query after the response. A successful write proves only that the transport accepted the packet. Never retry a movement or power change automatically.

Call `revoke()` on withdrawal and before switching targets. It clears approvals for future requests. A disconnect or changed write target ends that session. Create a fresh one after reconnecting. Approvals stay in memory and clear on navigation or reload. The helper cannot verify a physical model or obtain user consent for you. A missing grant, unknown command profile or changed target yields a non-retriable `BeacioError` with `code` equal to `CONSENT_REQUIRED`, a `suggestion` and a `docsUrl`.

## Standard services and Nordic UART

Use `decodeDeviceReading(kind, value)` on the indicated characteristic. A `DataView` or `Uint8Array` can include an offset. Invalid lengths and out-of-range values fail before reporting a reading. Environmental sensors may expose only one of the two supported characteristics. Check which is actually present.

| Profile ID | Service | Characteristic | Example notification or read (hex) |
| --- | --- | --- | --- |
| `heart-rate` | 180d | 2a37 notify | `0048` gives 72 bpm. `012c01` gives 300. A live broadcast cannot reconstruct sleep records. |
| `battery` | 180f | 2a19 read | `57` gives 87%. |
| `cycling-speed-and-cadence` | 1816 | 2a5b notify | `0301000000000402000008` gives one wheel and two crank revolutions. Event clocks roll over every 64 seconds. |
| `environmental-sensing` | 181a | 2a6e or 2a6f read | Use kind `temperature` for `2efb` (−12.34 °C) or `humidity` for `8813` (50%). Unknown values return null. |
| `nordic-uart` | 6e400001… | 6e400003… notify | `000aff` is a chunk of three bytes. The device application defines message boundaries and any commands. |

For Nordic UART append `-b5a3-f393-e0a9-e50e24dcca9e` to each eight-digit prefix. RX `6e400002…` carries application writes. Check firmware and authentication requirements before sending. For full profiles see [the existing helpers](../profiles/).

## Evidence

Checked on 12 December 2026. All profiles are based on documentation and synthetic tests. None of these records asserts a phone test or a verified firmware range. [Source revisions and license status](sources.ts) accompany the [per-profile records](catalog.ts). The examples are independent transactions. Never use example data as live device evidence.
