/**
 * MCP Resources for Beacio
 *
 * Exposes static documentation, profiles, UUIDs, and error references
 * as MCP resources that agents can read.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerErrorReferences } from './error-reference.js';
import { CHANGELOG_TEXT } from './changelog.js';
import { runInstallPlan } from '../tools/install-plan.js';
import { deviceIndex } from '../tools/device-library.js';
import { registerSkillResources } from './skill.js';

function quickstart(): string {
  const plan = runInstallPlan({});
  const links = plan.capabilities.map(({ goal, method, source_url }) => `- [${goal}](${source_url}) · ${method}`);
  return [
    '# BLE web apps in Safari',
    ...plan.steps,
    ...links,
    'Use beacio_install_plan with the matching intent for an example. This page discovers a device and inspects a documented service locally.',
    '```html',
    plan.actions.files_to_edit[0].insert,
    '```',
  ].join('\n\n');
}

export function registerResources(server: McpServer): void {
  // Resource 1: Quick Start Guide
  server.resource(
    'beacio://docs/quickstart',
    'beacio://docs/quickstart',
    { description: 'BLE quickstart for Safari, background features and peripheral mode', mimeType: 'text/markdown' },
    async () => ({
      contents: [
        {
          uri: 'beacio://docs/quickstart',
          mimeType: 'text/markdown',
          text: quickstart(),
        },
      ],
    })
  );

  // Resource 2: Full API Reference
  server.resource(
    'beacio://docs/api',
    'beacio://docs/api',
    { description: 'Selected APIs for @beacio/core, @beacio/core/profiles, and @beacio/react', mimeType: 'text/markdown' },
    async () => ({
      contents: [
        {
          uri: 'beacio://docs/api',
          mimeType: 'text/markdown',
          text: `# Beacio API Reference

## @beacio/core

For TypeScript, add \`@types/web-bluetooth\` as a dev dependency. This SDK revision types \`window.beacioIOS\` and \`characteristic.id\` with \`import type {} from '@beacio/core/global'\`. Check your installed declarations and feature-detect the methods at runtime.

The reference below lists call signatures. For runnable code see \`beacio://docs/quickstart\`, \`beacio://profiles\` and \`beacio://errors\`.

### Beacio
\`\`\`text
const ble = new Beacio() // for overrides, spread DEFAULT_BEACIO_OPTIONS first
ble.platform       // resolved platform: 'safari-extension', 'native' or 'unsupported'
ble.isSupported    // boolean
await ble.requestDevice(options?: RequestDeviceOptions): Promise<BeacioDevice>
await ble.getAvailability(): Promise<boolean>
\`\`\`

### BeacioDevice
\`\`\`text
device.id: string
device.name: string | null
device.connected: boolean
device.raw: BluetoothDevice

await device.connect(): Promise<void>
device.disconnect(): void
await device.read(service, characteristic): Promise<DataView>
await device.write(service, characteristic, value: BufferSource): Promise<void>
await device.writeWithoutResponse(service, characteristic, value: BufferSource): Promise<void>
await writeInWindows(target: { writeValueWithoutResponse }, chunks: Iterable<BufferSource>, { window?, signal?, onProgress? }?): Promise<{ chunksWritten, bytesWritten }> // from '@beacio/core'; no retry: WRITE_INCOMPLETE counts the chunks written; only your protocol can say if resending is safe
device.subscribe(service, characteristic, callback: (dv: DataView) => void): () => void
await device.subscribeAsync(service, characteristic, callback: (dv: DataView) => void): Promise<() => void>
device.notifications(service, characteristic): AsyncIterable<DataView>
device.on('disconnected', fn): () => void
device.off('disconnected', fn): void
\`\`\`

### BeacioError
\`\`\`text
error.code: BeacioErrorCode
error.suggestion: string
BeacioError.from(error, fallbackCode?): BeacioError
\`\`\`

### UUID Utilities
\`\`\`text
resolveUUID(nameOrUUID: string | number, kind?: 'service' | 'characteristic'): string
getServiceName(uuid: string): string | undefined
getCharacteristicName(uuid: string): string | undefined
\`\`\`

## @beacio/core/profiles

### HeartRateProfile — service: heart_rate (0x180D)
- \`onHeartRate(cb: (data: HeartRateData) => void): () => void\`
- \`readSensorLocation(): Promise<number>\`
- \`resetEnergyExpended(): Promise<void>\`
- \`stop(): void\`

### BatteryProfile — service: battery_service (0x180F)
- \`readLevel(): Promise<number>\`
- \`onLevelChange(cb: (level: number) => void): () => void\`
- \`stop(): void\`

### DeviceInfoProfile — service: device_information (0x180A)

Web Bluetooth blocks serial number reads (0x2A25). Use the model or manufacturer when available. Never require a serial number to connect.

- \`readAll(): Promise<DeviceInfo>\`
- \`readModelNumber(): Promise<string>\`
- \`readSerialNumber(): Promise<string>\`
- \`readFirmwareRevision(): Promise<string>\`
- \`readHardwareRevision(): Promise<string>\`
- \`readSoftwareRevision(): Promise<string>\`
- \`readManufacturerName(): Promise<string>\`
- \`readSystemId(): Promise<DataView>\`
- \`stop(): void\`

### defineProfile(config) — create custom typed profiles

This is a type sketch. Use the complete import and temperature example in \`beacio://profiles\` to start.
\`\`\`typescript
const P = defineProfile({
  name: string, service: string,
  // Give each characteristic one of these capabilities tuples (beacio://schema has
  // the full types, including WriteOptions). 'read' needs parse(); 'write' /
  // 'writeWithoutResponse' need serialize(). defineProfile throws otherwise.
  // Annotate serialize's parameter, e.g. \`serialize: (value: number) => new Uint8Array([value])\`.
  // Unannotated, it is inferred as never, and writeChar then accepts no value.
  characteristics: { [key]: { uuid: string } & (
    | { capabilities: readonly ['read'] | readonly ['read', 'notify'], parse: (dv: DataView) => T }
    | { capabilities: readonly ['write'] | readonly ['writeWithoutResponse'], serialize: (value: W) => BufferSource }
    | { capabilities: readonly ['read', 'write' | 'writeWithoutResponse'] | readonly ['read', 'write' | 'writeWithoutResponse', 'notify'],
        parse: (dv: DataView) => T, serialize: (value: W) => BufferSource }
  ) }
})
const p = new P(device)
await p.connect(): Promise<void>                                          // first: readChar / writeChar reject until connected; subscribeChar notifies only once connected
await p.readChar(name): Promise<T>                                        // needs 'read'
p.subscribeChar(name, cb: (value: T) => void): () => void                 // needs 'read' and 'notify'
await p.writeChar(name, value: W, options?: WriteOptions): Promise<void>  // needs 'write' or 'writeWithoutResponse'
p.stop()
\`\`\`

## @beacio/react
Mount \`<BeacioProvider>\` above hooks. Trigger device selection and scanning from a tap.
- \`useBeacio()\` — provider context
- \`useBluetooth()\` — isAvailable, requestDevice, getDevices, error
- \`useConnection(options)\` — connect, disconnect, status, device (a BeacioDevice wrapper)
- \`useDevice(device)\` — connect, disconnect, isConnected, services
- \`useNotifications(device, service, characteristic, options?)\` — subscribe, unsubscribe, value, history (time of delivery)
- \`useCharacteristic(device, service, characteristic)\` — read, write, subscribe, unsubscribe
- \`useScan()\` — start, stop, scanState, devices (foreground advertisements)
- \`useProfile(ProfileClass, device)\` — profile, connect, error
- \`useBackgroundSync()\` — list, requestPermission, requestBackgroundConnection, registerCharacteristicNotifications, registerBeaconScanning.
  At render, get \`const { core } = useBeacio()\`. Before Stop, await \`core.backgroundSync.getRegistrations()\` so a failed lookup throws. The hook's \`list()\` can return an empty array on error. Match the type, ID and local target. A shared connection can keep its ID after replacement. Check its \`createdAt\` and any rule. If uncertain, open background settings in beacio. Otherwise await the freshly listed handle's \`unregister()\` and verify removal with another successful lookup. Check separately approved rules in beacio.
- \`<DeviceScanner />\`, \`<ServiceExplorer />\`, \`<InstallationWizard />\`
`,
        },
      ],
    })
  );

  // Resource 3: Built-in Profile Catalog
  server.resource(
    'beacio://profiles',
    'beacio://profiles',
    { description: 'Built-in BLE profile catalog with UUIDs and methods', mimeType: 'text/markdown' },
    async () => ({
      contents: [
        {
          uri: 'beacio://profiles',
          mimeType: 'text/markdown',
          text: `# Built-in BLE Profiles

## HeartRateProfile
- **Package**: \`@beacio/core/profiles\`
- **Service**: \`heart_rate\` (0x180D)
- **Characteristics**:
  - \`heart_rate_measurement\` (0x2A37) — Notify: BPM, contact, energy, RR intervals
  - \`body_sensor_location\` (0x2A38) — Read: sensor location enum
  - \`heart_rate_control_point\` (0x2A39) — Write: reset energy expended
- **Methods**: \`onHeartRate(cb)\`, \`readSensorLocation()\`, \`resetEnergyExpended()\`, \`stop()\`
- **Data type**: \`HeartRateData { bpm, contact, energyExpended, rrIntervals }\`

## BatteryProfile
- **Package**: \`@beacio/core/profiles\`
- **Service**: \`battery_service\` (0x180F)
- **Characteristics**:
  - \`battery_level\` (0x2A19) — Read/Notify: 0-100%
- **Methods**: \`readLevel()\`, \`onLevelChange(cb)\`, \`stop()\`

## DeviceInfoProfile

Web Bluetooth blocks serial number reads (0x2A25). Use the model or manufacturer when available. Never require a serial number to connect.

- **Package**: \`@beacio/core/profiles\`
- **Service**: \`device_information\` (0x180A)
- **Characteristics**:
  - \`model_number_string\` (0x2A24), \`serial_number_string\` (0x2A25)
  - \`firmware_revision_string\` (0x2A26), \`hardware_revision_string\` (0x2A27)
  - \`software_revision_string\` (0x2A28), \`manufacturer_name_string\` (0x2A29)
  - \`system_id\` (0x2A23)
- **Methods**: \`readAll()\`, \`readModelNumber()\`, \`readSerialNumber()\`, etc.
- **Data type**: \`DeviceInfo { modelNumber?, serialNumber?, firmwareRevision?, ... }\`

## Device apps
Use beacio_example with profile switchbot-curtain or switchbot-curtain-3 for a single calibrated curtain. Try the local simulator. Check the physical model, supported firmware and target before enabling movement. Verify the final position separately. Use profile custom to inspect a different service locally. The optional @beacio/core/devices module contains deviceProfiles, identifyDevice and pure codecs in versions that export it.

${deviceIndex()}

## Custom profiles
Use \`defineProfile()\` to create typed profiles for any BLE service:
\`\`\`typescript
import { defineProfile } from '@beacio/core/profiles'
const MyProfile = defineProfile({
  name: 'My Sensor',
  service: '181a',
  characteristics: {
    temp: { uuid: '2a6e', capabilities: ['read'], parse: (dv) => {
      if (dv.byteLength !== 2) throw new RangeError('Expected two temperature bytes')
      return dv.getInt16(0, true) / 100
    } },
  },
})
\`\`\`
`,
        },
      ],
    })
  );

  // Resource 4: Bluetooth SIG UUID Lookup
  server.resource(
    'beacio://uuids',
    'beacio://uuids',
    { description: 'Common Bluetooth SIG service and characteristic UUID lookup table', mimeType: 'text/markdown' },
    async () => ({
      contents: [
        {
          uri: 'beacio://uuids',
          mimeType: 'text/markdown',
          text: `# Bluetooth SIG UUID Reference

Use the operation supported by the characteristic. Try \`await device.read('battery_service', 'battery_level')\` for Battery Level or \`device.subscribe('heart_rate', 'heart_rate_measurement', onReading)\` for Heart Rate Measurement.
Short UUIDs like \`180d\` are also accepted and resolved to the full 128-bit form.

## Services (16-bit)

| Name | UUID | Hex |
|------|------|-----|
| generic_access | 00001800-0000-1000-8000-00805f9b34fb | 0x1800 |
| generic_attribute | 00001801-0000-1000-8000-00805f9b34fb | 0x1801 |
| device_information | 0000180a-0000-1000-8000-00805f9b34fb | 0x180A |
| heart_rate | 0000180d-0000-1000-8000-00805f9b34fb | 0x180D |
| battery_service | 0000180f-0000-1000-8000-00805f9b34fb | 0x180F |
| health_thermometer | 00001809-0000-1000-8000-00805f9b34fb | 0x1809 |
| glucose | 00001808-0000-1000-8000-00805f9b34fb | 0x1808 |
| blood_pressure | 00001810-0000-1000-8000-00805f9b34fb | 0x1810 |
| running_speed_and_cadence | 00001814-0000-1000-8000-00805f9b34fb | 0x1814 |
| cycling_speed_and_cadence | 00001816-0000-1000-8000-00805f9b34fb | 0x1816 |
| cycling_power | 00001818-0000-1000-8000-00805f9b34fb | 0x1818 |
| location_and_navigation | 00001819-0000-1000-8000-00805f9b34fb | 0x1819 |
| environmental_sensing | 0000181a-0000-1000-8000-00805f9b34fb | 0x181A |
| body_composition | 0000181b-0000-1000-8000-00805f9b34fb | 0x181B |
| weight_scale | 0000181d-0000-1000-8000-00805f9b34fb | 0x181D |
| fitness_machine | 00001826-0000-1000-8000-00805f9b34fb | 0x1826 |
| pulse_oximeter | 00001822-0000-1000-8000-00805f9b34fb | 0x1822 |
| continuous_glucose_monitoring | 0000181f-0000-1000-8000-00805f9b34fb | 0x181F |

Names resolve from the vendored WebBluetoothCG GATT assigned-numbers registry
(\`registries/gatt_assigned_services.txt\`). Services without a registry name
(e.g. Insulin Delivery 0x183A, Media Control 0x1848) must be addressed by hex
shorthand or full 128-bit UUID.

## Characteristics (16-bit)

Web Bluetooth blocks serial number reads (0x2A25). Use the model or manufacturer when available. Never require a serial number to connect.


| Name | UUID | Hex |
|------|------|-----|
| gap.device_name | 00002a00-0000-1000-8000-00805f9b34fb | 0x2A00 |
| gap.appearance | 00002a01-0000-1000-8000-00805f9b34fb | 0x2A01 |
| battery_level | 00002a19-0000-1000-8000-00805f9b34fb | 0x2A19 |
| system_id | 00002a23-0000-1000-8000-00805f9b34fb | 0x2A23 |
| model_number_string | 00002a24-0000-1000-8000-00805f9b34fb | 0x2A24 |
| serial_number_string | 00002a25-0000-1000-8000-00805f9b34fb | 0x2A25 |
| firmware_revision_string | 00002a26-0000-1000-8000-00805f9b34fb | 0x2A26 |
| hardware_revision_string | 00002a27-0000-1000-8000-00805f9b34fb | 0x2A27 |
| software_revision_string | 00002a28-0000-1000-8000-00805f9b34fb | 0x2A28 |
| manufacturer_name_string | 00002a29-0000-1000-8000-00805f9b34fb | 0x2A29 |
| heart_rate_measurement | 00002a37-0000-1000-8000-00805f9b34fb | 0x2A37 |
| body_sensor_location | 00002a38-0000-1000-8000-00805f9b34fb | 0x2A38 |
| heart_rate_control_point | 00002a39-0000-1000-8000-00805f9b34fb | 0x2A39 |

## UUID Format
The base Bluetooth SIG UUID is: \`XXXXXXXX-0000-1000-8000-00805f9b34fb\`
- 4-hex shorthand: \`180d\` -> \`0000180d-0000-1000-8000-00805f9b34fb\`
- 8-hex shorthand: \`0000180d\` -> \`0000180d-0000-1000-8000-00805f9b34fb\`
- Full 128-bit: used as-is
`,
        },
      ],
    })
  );

  registerErrorReferences(server);
  registerSkillResources(server);

  // Resource 7: Changelog
  server.resource(
    'beacio://changelog',
    'beacio://changelog',
    { description: 'Beacio version history', mimeType: 'text/markdown' },
    async () => ({
      contents: [
        {
          uri: 'beacio://changelog',
          mimeType: 'text/markdown',
          text: CHANGELOG_TEXT,
        },
      ],
    })
  );
}
