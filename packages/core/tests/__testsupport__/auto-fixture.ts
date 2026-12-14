import type { Mock } from 'vitest';
import { vi } from 'vitest';
import type { PermissionAnswer } from '../../src/permission-status';

const originalNavigator = globalThis.navigator;
// ---------------------------------------------------------------------------
// Test-local surfaces — typed mirrors of the Web Bluetooth IDL the polyfill
// installs (§4.1 BluetoothPermissionResult; §4 `Bluetooth : EventTarget` with
// the §6.6.6 mixin handler attributes) plus the vendor navigator.beacio
// extension API. Everything the tests touch is declared here so the fixtures
// below stay free of `any`/`object` member access.
/** A remembered device grant (BluetoothPermissionResult.devices element). */
export type TestGrantedDevice = { id: string; name?: string };
/**
 * §4.1 BluetoothPermissionResult as the SDK's shim answers it: the status's PermissionAnswer, so
 * 'granted' and a 'denied' answer with devices do not typecheck.
 */
export type TestBluetoothPermissionResult = PermissionAnswer<TestGrantedDevice> & {
  readonly name: 'bluetooth';
};
/** Another name's answer, which the shim passes through from the browser: typed apart, so the
 *  bluetooth union never widens to the browser's 'granted'. */
export type TestPassThroughPermissionResult = { readonly state: PermissionState; readonly name?: string };
/**
 * navigator.permissions.query as a page calls it: 'bluetooth' is the shim's answer, every other name
 * the browser's. A bare call signature, not vi.Mock: once the shim installs, the slot holds a plain
 * async function.
 */
export interface TestPermissionsQuery {
  (descriptor: { name: 'bluetooth'; deviceId?: string }): Promise<TestBluetoothPermissionResult>;
  (descriptor: { name: string }): Promise<TestPassThroughPermissionResult>;
}
/** navigator.permissions with the patched bluetooth-aware query. */
type TestPermissions = {
  query: TestPermissionsQuery;
};
/** §6.6.6 EventHandler attribute value (a nullable handler function). */
type TestBluetoothHandler = ((this: unknown, ev: Event) => void) | null;
/** The W3C `Bluetooth` facade the polyfill installs as navigator.bluetooth. */
export interface TestBluetoothSurface {
  requestDevice: Mock<(options?: object) => Promise<unknown>>;
  getAvailability: Mock<() => Promise<boolean>>;
  getDevices: Mock<() => Promise<Array<unknown>>>;
  addEventListener: EventTarget['addEventListener'];
  removeEventListener: EventTarget['removeEventListener'];
  dispatchEvent: (ev: Event) => boolean;
  referringDevice: null;
  onavailabilitychanged: TestBluetoothHandler;
  onadvertisementreceived: TestBluetoothHandler;
  ongattserverdisconnected: TestBluetoothHandler;
  oncharacteristicvaluechanged: TestBluetoothHandler;
  onserviceadded: TestBluetoothHandler;
  onservicechanged: TestBluetoothHandler;
  onserviceremoved: TestBluetoothHandler;
  peripheral?: object;
  debug?: boolean;
  __beacio?: boolean;
}
/** The vendor extension API injected as navigator.beacio. */
export interface TestBeacioSurface {
  __beacio: boolean;
  requestDevice?: Mock;
  getAvailability: Mock;
  getDevices?: Mock;
  peripheral?: object;
  debug?: boolean;
}
/** A navigator carrying the polyfill facade and/or the vendor extension API. */
export type TestNav = {
  bluetooth: TestBluetoothSurface;
  beacio: TestBeacioSurface;
  permissions: TestPermissions;
  [key: string]: unknown;
};
/** window view for the secure-context gate / BluetoothUUID-global assertions. */
export type TestWindowView = {
  __forcedSecureContext?: boolean;
  BluetoothUUID?: object;
  [key: string]: unknown;
};
/** The BluetoothUUID global the polyfill exposes on window (§7.1 resolver). */
export type TestBluetoothUUIDGlobal = {
  canonicalUUID: (uuid: number) => string;
};
export function mockNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', {
    value,
    writable: true,
    configurable: true,
  });
}
export async function importAuto(): Promise<void> {
  vi.resetModules();
  await import('../../src/auto');
}
export function restoreNavigator(): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    writable: true,
    configurable: true,
  });
}
export function makeExtensionNavigator(grantedDevices: Array<TestGrantedDevice>) {
  const originalQuery = vi.fn(async (descriptor: { name?: string }) => {
    if (descriptor?.name === 'bluetooth') {
      throw new TypeError("'bluetooth' is not a valid PermissionName");
    }
    return { state: 'granted', name: descriptor?.name };
  });
  const nav = {
    beacio: {
      __beacio: true,
      requestDevice: vi.fn(),
      getAvailability: vi.fn(),
      getDevices: vi.fn(async () => grantedDevices),
    },
    // The browser's own query until the shim wraps it, which tests then call.
    permissions: { query: originalQuery as unknown as TestPermissionsQuery },
  } as TestNav;
  return { nav, originalQuery };
}
