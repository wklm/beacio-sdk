/** Core-derived error taxonomy and its MCP error/schema references. */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BeacioError } from '@beacio/core';
import type { BeacioErrorCode } from '@beacio/core';
import { EN_STRINGS } from '@beacio/core/detect';

// ---------------------------------------------------------------------------
// The error taxonomy — DERIVED from @beacio/core, never re-typed here.
//
// Two resources below publish the taxonomy to agents: the `beacio://errors`
// markdown table and the `BeacioErrorCode` union inside `beacio://schema`. Both
// used to be hand-maintained copies of `packages/core`'s taxonomy, and both had
// already rotted — the schema union was missing three codes an agent would
// therefore assume could never occur, and the table is what an agent reads to
// decide which `.code` values it must handle. A doc mirror of a shipped union is
// a mirror like any other: it drifts silently, because nothing executes it.
//
// So the CODES and the SUGGESTIONS now come out of core at runtime:
//   • the code list is the key set of core's shipped copy pack, which is typed
//     `Record<BeacioErrorCode, string>` over the one union — adding a code to
//     core adds it to both resources with no edit here;
//   • the suggestion text is `new BeacioError(code).suggestion`, i.e. literally
//     the string the SDK attaches at runtime, so the documented fix and the
//     delivered fix cannot disagree.
// Both are read through core's PUBLIC entry points (`@beacio/core` and
// `@beacio/core/detect`) — no deep import, and nothing new is pulled into core's
// browser bundle graph.
// ---------------------------------------------------------------------------

/**
 * Every `BeacioErrorCode`, in core's declaration order. `EN_STRINGS.error.titles`
 * is `Record<BeacioErrorCode, string>` over the single union, so its keys ARE the
 * union at runtime.
 */
const BEACIO_ERROR_CODES = Object.keys(EN_STRINGS.error.titles) as Array<BeacioErrorCode>;

/**
 * The one genuinely MCP-authored column: a short "what provoked this" gloss, which
 * core has no machine-readable equivalent of (its per-code prose is the SUGGESTION,
 * i.e. the fix). Typed `Record<BeacioErrorCode, string>` deliberately: a code added
 * to core fails to COMPILE here until its cause is written, so this table cannot go
 * quietly out of date the way the old hand-copied one did.
 */
const ERROR_CAUSES: Record<BeacioErrorCode, string> = {
  INVALID_PARAMETER: 'Invalid argument (bad UUID in requestDevice() options, negative timeout, oversized payload)',
  BLUETOOTH_UNAVAILABLE: 'Browser/device has no Bluetooth support',
  EXTENSION_NOT_INSTALLED: 'iOS Safari without Beacio extension',
  EXTENSION_NOT_ENABLED: 'iOS Safari: extension installed but this origin has no grant',
  PERMISSION_DENIED: 'User denied Bluetooth permission',
  CONSENT_REQUIRED: 'Write session lacks approval for this device, connection or action',
  DEVICE_NOT_FOUND: 'No device matching scan filters',
  DEVICE_DISCONNECTED: 'GATT op on disconnected device',
  CONNECTION_TIMEOUT: "Device didn't respond to connect",
  SERVICE_NOT_FOUND: 'Service UUID not present on device',
  CHARACTERISTIC_NOT_FOUND: 'Characteristic UUID not in service',
  CHARACTERISTIC_NOT_READABLE: 'Read attempted on non-readable char',
  CHARACTERISTIC_NOT_WRITABLE: 'Write attempted on non-writable char',
  CHARACTERISTIC_NOT_NOTIFIABLE: 'Subscribe on non-notifiable char',
  GATT_OPERATION_FAILED: 'Generic GATT error',
  SCAN_ALREADY_IN_PROGRESS: 'Duplicate requestDevice() call',
  CONNECTION_LIMIT_REACHED: 'Beacio.maxConnections reached',
  USER_CANCELLED: 'User dismissed device picker',
  TIMEOUT: 'Operation timed out',
  WRITE_INCOMPLETE: 'A chunked write only partially completed',
};

/**
 * The `beacio://errors` markdown body rows: `| Code | Cause | Retriable | Suggestion |`.
 * Retriable is the panel's root-contributor axis (§2 (e)(i)) and is derived from the
 * SAME `BeacioError.isRetriable` the SDK exposes at runtime — never hand-copied, so a
 * code's retriability here cannot drift from what `connectWithRetry()` actually honours.
 */
export function errorTableRows(): string {
  return BEACIO_ERROR_CODES.map((code) => {
    const err = new BeacioError(code);
    return `| ${code} | ${ERROR_CAUSES[code]} | ${err.isRetriable ? 'yes' : 'no'} | ${err.suggestion} |`;
  }).join('\n');
}

/** The `beacio://schema` `BeacioErrorCode` union members, one per line. */
function errorCodeUnionMembers(): string {
  return BEACIO_ERROR_CODES.map((code) => `  | '${code}'`).join('\n');
}

export function registerErrorReferences(server: McpServer): void {

  // Resource 5: Error Code Reference
  server.resource(
    'beacio://errors',
    'beacio://errors',
    { description: 'BeacioError code reference with causes and suggestions', mimeType: 'text/markdown' },
    async () => ({
      contents: [
        {
          uri: 'beacio://errors',
          mimeType: 'text/markdown',
          text: `# BeacioError Code Reference

Not every error from \`@beacio/core\` is a \`BeacioError\`, so check \`err instanceof BeacioError\` first. Raw errors include these; the list is not complete. An aborted \`connect()\` or \`connectWithRetry()\` rejects with a \`DOMException\` named \`AbortError\` (Web Bluetooth parity). A connect is aborted when \`disconnect()\` is called before it completes, or when the underlying \`gatt.connect()\` rejects with \`AbortError\`, which is passed through unchanged. Test for it with \`isAbortError(err)\`. A call such as \`read()\` or \`write()\` on a service that the \`requestDevice()\` options did not declare rejects with a \`DOMException\` named \`SecurityError\`, whose message names the service to add to \`optionalServices\`. A \`read()\` or \`write()\` on a connected device rejects with a \`TypeError\` when the service or characteristic is neither a UUID nor a known Bluetooth SIG name. In \`requestDevice()\` options, such a name rejects with \`INVALID_PARAMETER\`.
Each \`BeacioError\` has a \`.code\` (string), an \`.isRetriable\` (boolean), and a \`.suggestion\` (human-readable fix).
\`Retriable: yes\` means \`device.connectWithRetry()\` will re-attempt on that code; \`no\` means the connection helper stops. Never replay a write based on this hint. If a partial write occurred, check the device state and protocol before requesting fresh approval.

| Code | Cause | Retriable | Suggestion |
|------|-------|-----------|------------|
${errorTableRows()}

## Error handling pattern
\`\`\`typescript
import { BeacioError } from '@beacio/core'
import type { BeacioDevice as ConnectedDevice } from '@beacio/core'

// Use from a button on an already connected device with battery_service granted.
async function batteryStatus(device: ConnectedDevice) {
  try {
    const value = await device.read('battery_service', 'battery_level')
    return value.byteLength === 1 && value.getUint8(0) <= 100
      ? value.getUint8(0) + '%' : 'Invalid reading'
  } catch (error) {
    if (error instanceof BeacioError) return error.suggestion
    if (error instanceof DOMException && error.name === 'SecurityError') {
      return 'Request access to battery_service from a new tap'
    }
    return 'Check Bluetooth and reconnect from a tap'
  }
}
\`\`\`
`,
        },
      ],
    })
  );

  // Resource 6: TypeScript Schema
  server.resource(
    'beacio://schema',
    'beacio://schema',
    { description: 'Selected TypeScript declarations for core, profiles, React and detection', mimeType: 'text/typescript' },
    async () => ({
      contents: [
        {
          uri: 'beacio://schema',
          mimeType: 'text/typescript',
          text: `// @beacio/core — Public API Types
// Selected declarations. Use the installed packages for all overloads.
// Install @types/web-bluetooth. The global import enables optional iOS types only.
import type {} from '@beacio/core/global'
import type { BeacioOptions, Platform, BluetoothLEScanFilter } from '@beacio/core'
import type { BeacioConfig } from '@beacio/react'
import type * as React from 'react'

export class Beacio {
  constructor(options?: BeacioOptions)
  readonly platform: Platform
  readonly isSupported: boolean
  requestDevice(options?: RequestDeviceOptions): Promise<BeacioDevice>
  getAvailability(): Promise<boolean>
}

export class BeacioDevice {
  readonly id: string
  readonly name: string | null
  readonly connected: boolean
  readonly raw: BluetoothDevice

  connect(): Promise<void>
  disconnect(): void
  read(service: string, characteristic: string): Promise<DataView>
  write(service: string, characteristic: string, value: BufferSource): Promise<void>
  writeWithoutResponse(service: string, characteristic: string, value: BufferSource): Promise<void>
  subscribe(service: string, characteristic: string, callback: (dv: DataView) => void): () => void
  subscribeAsync(service: string, characteristic: string, callback: (dv: DataView) => void): Promise<() => void>
  notifications(service: string, characteristic: string): AsyncIterable<DataView>
  on(event: 'disconnected', fn: () => void): () => void
  off(event: 'disconnected', fn: () => void): void
}

export class BeacioError extends Error {
  readonly code: BeacioErrorCode
  readonly suggestion: string
  readonly docsUrl?: string
  static from(error: unknown, fallbackCode?: BeacioErrorCode): BeacioError
}

// Rendered from the SHIPPED union at read time — an agent that reads a truncated
// union assumes the missing codes cannot occur, so this can never be a hand copy.
export type BeacioErrorCode =
${errorCodeUnionMembers()}

export function resolveUUID(nameOrUUID: string | number, kind?: 'service' | 'characteristic'): string
export function getServiceName(uuid: string): string | undefined
export function getCharacteristicName(uuid: string): string | undefined

export interface RequestDeviceOptions {
  filters?: BluetoothLEScanFilter[]
  exclusionFilters?: BluetoothLEScanFilter[]
  optionalManufacturerData?: number[]
  optionalServices?: string[]
  acceptAllDevices?: boolean
}

// @beacio/core/profiles — Public API Types

export abstract class BaseProfile {
  constructor(device: BeacioDevice)
  connect(): Promise<void>
  stop(): void
  dispose(): void
}

export class HeartRateProfile extends BaseProfile {
  onHeartRate(cb: (data: HeartRateData) => void): () => void
  readSensorLocation(): Promise<number>
  resetEnergyExpended(): Promise<void>
}

export class BatteryProfile extends BaseProfile {
  readLevel(): Promise<number>
  onLevelChange(cb: (level: number) => void): () => void
}

export class DeviceInfoProfile extends BaseProfile {
  readAll(): Promise<DeviceInfo>
  readModelNumber(): Promise<string>
  // Web Bluetooth blocks serial number reads (0x2A25). readAll() omits this field.
  readSerialNumber(): Promise<string>
  readFirmwareRevision(): Promise<string>
  readHardwareRevision(): Promise<string>
  readSoftwareRevision(): Promise<string>
  readManufacturerName(): Promise<string>
  readSystemId(): Promise<DataView>
}

// The types defineProfile uses. WriteMode, WriteOptions and WriteLimits are exported from
// @beacio/core. The rest are copied from the @beacio/core source but not exported, so write
// the config inline and let defineProfile infer C.
// capabilities is an ordered tuple: 'read' first, or 'write' / 'writeWithoutResponse' first.
// defineProfile throws if 'read' is listed without parse(), or a write capability without serialize().
// Annotate serialize's parameter, e.g. \`serialize: (value: number) => new Uint8Array([value])\`.
// Unannotated, it is inferred as never, and writeChar then accepts no value.
// writeChar writes with response if capabilities lists 'write', else without; options.mode overrides that.
export type WriteMode = 'with-response' | 'without-response'
export interface WriteOptions { mode?: WriteMode; timeoutMs?: number }
export interface WriteLimits { withResponse: number | null; withoutResponse: number | null; mtu: number | null }
type Capability = 'read' | 'write' | 'writeWithoutResponse' | 'notify'
type CharacteristicReadConfig<T> = { capabilities: readonly ['read'] | readonly ['read', ...Capability[]]; parse: (dv: DataView) => T }
type CharacteristicWriteConfig<W> = { capabilities: readonly ['write'] | readonly ['writeWithoutResponse'] | readonly ['write', ...Capability[]] | readonly ['writeWithoutResponse', ...Capability[]]; serialize: (value: W) => BufferSource }
type CharacteristicReadWriteConfig<T, W> = {
  capabilities: readonly ['read', 'write'] | readonly ['read', 'writeWithoutResponse'] | readonly ['write', 'read'] | readonly ['writeWithoutResponse', 'read']
    | readonly ['read', 'write', ...Capability[]] | readonly ['read', 'writeWithoutResponse', ...Capability[]] | readonly ['write', 'read', ...Capability[]] | readonly ['writeWithoutResponse', 'read', ...Capability[]]
  parse: (dv: DataView) => T
  serialize: (value: W) => BufferSource
}
type CharacteristicDefinition<TRead = never, TWrite = never> = { uuid: string } & (CharacteristicReadConfig<TRead> | CharacteristicWriteConfig<TWrite> | CharacteristicReadWriteConfig<TRead, TWrite>)
interface ProfileConfig<C extends Record<string, CharacteristicDefinition<unknown, never>>> { name: string; service: string; characteristics: C }
// Keys of C by capability, and the value types parse() returns and serialize() takes.
type CapabilityOf<T extends CharacteristicDefinition<unknown, never>> = T['capabilities'][number]
type ReadableKeys<C extends Record<string, CharacteristicDefinition<unknown, never>>> = { [K in keyof C]: 'read' extends CapabilityOf<C[K]> ? K : never }[keyof C] & string
type WritableKeys<C extends Record<string, CharacteristicDefinition<unknown, never>>> = { [K in keyof C]: 'write' extends CapabilityOf<C[K]> ? K : 'writeWithoutResponse' extends CapabilityOf<C[K]> ? K : never }[keyof C] & string
type NotifiableKeys<C extends Record<string, CharacteristicDefinition<unknown, never>>> = { [K in keyof C]: 'notify' extends CapabilityOf<C[K]> ? K : never }[keyof C] & string
type ReadValue<T> = T extends { parse: (dv: DataView) => infer TResult } ? TResult : never
type WriteValue<T> = T extends { serialize: (value: infer TValue) => BufferSource } ? TValue : never
interface DefinedProfile<C extends Record<string, CharacteristicDefinition<unknown, never>>> {
  new (device: BeacioDevice): BaseProfile & {
    readChar<K extends ReadableKeys<C>>(name: K): Promise<ReadValue<C[K]>>
    subscribeChar<K extends Extract<ReadableKeys<C>, NotifiableKeys<C>>>(name: K, cb: (value: ReadValue<C[K]>) => void): () => void
    writeChar<K extends WritableKeys<C>>(name: K, value: WriteValue<C[K]>, options?: WriteOptions): Promise<void>
    getCharacteristicCapabilities<K extends keyof C & string>(name: K): ReadonlyArray<Capability>
    getCharacteristicUUID<K extends keyof C & string>(name: K): string
    getServiceUUID(): string
    getWriteLimits(): Promise<WriteLimits>
    getMtu(): Promise<number | null>
  }
  readonly profileName: string
  readonly serviceUUID: string
  readonly characteristics: { [K in keyof C]: Omit<C[K], 'uuid'> & { uuid: string } }
}
export function defineProfile<C extends Record<string, CharacteristicDefinition<unknown, never>>>(config: ProfileConfig<C>): DefinedProfile<C>

export interface HeartRateData { bpm: number; contact: boolean | null; energyExpended: number | null; rrIntervals: number[] }
export interface DeviceInfo { modelNumber?: string; serialNumber?: string; firmwareRevision?: string; hardwareRevision?: string; softwareRevision?: string; manufacturerName?: string; systemId?: DataView }

// @beacio/react — Public API Types

export function BeacioProvider(props: { children: React.ReactNode; config?: BeacioConfig; ble?: Beacio }): React.JSX.Element
// See beacio://docs/api for the arguments and results. These aliases follow the installed SDK.
export { useBeacio, useBluetooth, useDevice, useProfile, useScan, useNotifications,
  useCharacteristic, useConnection, useBackgroundSync } from '@beacio/react'

// @beacio/core/detect — Public API Types

export function initBeacio(options: { operatorName?: string; lang?: string; banner?: { mode?: 'sheet' | 'banner'; appStoreUrl?: string; startOnboardingUrl?: string; dismissDays?: number } | false; onReady?: () => void; onInstalledInactive?: () => void; onNotInstalled?: () => void }): Promise<void>
export function isExtensionInstalled(): Promise<boolean>
`,
        },
      ],
    })
  );
}
