import { afterEach, describe, expect, it, vi } from 'vitest';
import { restoreNavigator, mockNavigator, importAuto, makeExtensionNavigator } from './__testsupport__/auto-fixture';
import type { TestBluetoothSurface, TestNav } from './__testsupport__/auto-fixture';

afterEach(restoreNavigator);

// §6.6.6 IDL event handlers — the W3C navigator.bluetooth proxy must expose
// ALL mixin onX attributes (Bluetooth includes BluetoothDeviceEventHandlers,
// CharacteristicEventHandlers and ServiceEventHandlers), and assigning them
// must not throw (the old set trap returned false → strict-mode TypeError).
describe('auto polyfill W3C surface — §6.6.6 mixin handler attributes', () => {
  const MIXIN_HANDLERS = [
    'onavailabilitychanged',
    'onadvertisementreceived',
    'ongattserverdisconnected',
    'oncharacteristicvaluechanged',
    'onserviceadded',
    'onservicechanged',
    'onserviceremoved',
  ] as const;
  async function makeBluetoothProxy(): Promise<TestBluetoothSurface> {
    const { nav } = makeExtensionNavigator([]);
    mockNavigator(nav);
    await importAuto();
    return (globalThis.navigator as unknown as TestNav).bluetooth;
  }
  it('exposes and round-trips every mixin onX attribute with function identity', async () => {
    const bluetooth = await makeBluetoothProxy();
    for (const prop of MIXIN_HANDLERS) {
      expect(prop in bluetooth).toBe(true);
      const handler = vi.fn();
      expect(() => {
        bluetooth[prop] = handler;
      }).not.toThrow();
      // Handler-attribute getters return the exact assigned function — the
      // proxy must not bind() event handlers.
      expect(bluetooth[prop]).toBe(handler);
    }
    expect(Object.keys(bluetooth)).toEqual(expect.arrayContaining([...MIXIN_HANDLERS]));
  });
  it('still hides non-W3C members and keeps page writes off the vendor surface', async () => {
    const bluetooth = await makeBluetoothProxy();
    expect(bluetooth.peripheral).toBeUndefined();
    expect('peripheral' in bluetooth).toBe(false);
    // Real platform objects accept expando writes (plain-object semantics) —
    // the old proxy silently swallowed them, which ordinary objects never do.
    // What matters is that the write NEVER reaches the live vendor API.
    expect(() => {
      bluetooth.peripheral = { hijacked: true };
    }).not.toThrow();
    expect((globalThis.navigator as unknown as TestNav).beacio.peripheral).toBeUndefined();
  });
  it('exposes referringDevice as a constant-null readonly attribute (§4)', async () => {
    const bluetooth = await makeBluetoothProxy();
    expect('referringDevice' in bluetooth).toBe(true);
    expect(bluetooth.referringDevice).toBeNull();
    expect(Object.keys(bluetooth)).toEqual(expect.arrayContaining(['referringDevice']));
  });
});

// [SameObject] (navigator-bluetooth-getter-new-proxy-per-access): "[SameObject]
// readonly attribute Bluetooth bluetooth" — the same Bluetooth object must be
// returned for the Navigator's lifetime, with stable method identities.
describe('auto polyfill navigator.bluetooth [SameObject] (§10)', () => {
  it('returns the identical facade on every access with stable method identity', async () => {
    const { nav } = makeExtensionNavigator([]);
    mockNavigator(nav);
    await importAuto();
    const first = (globalThis.navigator as unknown as TestNav).bluetooth;
    const second = (globalThis.navigator as unknown as TestNav).bluetooth;
    expect(first).toBe(second);
    expect(first.requestDevice).toBe(second.requestDevice);
    expect(first.getAvailability).toBe(second.getAvailability);
    expect(first.getDevices).toBe(second.getDevices);
  });
});

// ES essential invariants (facade-proxy-violates-essential-invariants): the
// injected vendor object carries NON-CONFIGURABLE own props (debug, __beacio).
// Platform-object introspection of the W3C facade must never throw because of
// them, and they must stay invisible on the standard surface.
describe('auto polyfill facade — introspection never throws (ES invariants)', () => {
  async function makeFacadeOverInjectedShape(): Promise<TestBluetoothSurface> {
    const api: Record<string, unknown> = {
      requestDevice: vi.fn(),
      getAvailability: vi.fn(async () => true),
      getDevices: vi.fn(async () => []),
    };
    // Mirror page.js's vendor-publish.ts: debug accessor + __beacio marker.
    Object.defineProperty(api, 'debug', {
      get: () => false,
      set: () => {},
      enumerable: true,
      configurable: false,
    });
    Object.defineProperty(api, '__beacio', {
      value: true,
      writable: false,
      enumerable: false,
      configurable: false,
    });
    mockNavigator({ beacio: api });
    await importAuto();
    return (globalThis.navigator as unknown as TestNav).bluetooth;
  }
  it('Object.keys / spread / for...in / hasOwn / JSON.stringify never throw', async () => {
    const bluetooth = await makeFacadeOverInjectedShape();
    expect(() => Object.keys(bluetooth)).not.toThrow();
    expect(() => ({ ...bluetooth })).not.toThrow();
    expect(() => {
      for (const _key in bluetooth) { /* enumeration must not throw */ }
    }).not.toThrow();
    expect(() => Object.getOwnPropertyNames(bluetooth)).not.toThrow();
    expect(() => Object.hasOwn(bluetooth, '__beacio')).not.toThrow();
    expect(() => JSON.stringify(bluetooth)).not.toThrow();
    expect(() => '__beacio' in bluetooth).not.toThrow();
    expect(() => 'debug' in bluetooth).not.toThrow();
  });
  it('keeps vendor members off the standard surface and stays an EventTarget', async () => {
    const bluetooth = await makeFacadeOverInjectedShape();
    expect(Object.keys(bluetooth)).not.toEqual(expect.arrayContaining(['debug']));
    expect('debug' in bluetooth).toBe(false);
    expect('__beacio' in bluetooth).toBe(false);
    expect(bluetooth.debug).toBeUndefined();
    expect(bluetooth.__beacio).toBeUndefined();
    expect(bluetooth instanceof EventTarget).toBe(true);
  });
});

// §4 IDL "attribute EventHandler onavailabilitychanged"
// (proxy-receiver-breaks-handler-attribute-readback): assignment through the
// facade must read back the exact function when the live API backs the
// attribute with accessor + private storage (as the injected class does).
describe('auto polyfill handler-attribute readback (§4 IDL)', () => {
  it('round-trips accessor-backed onavailabilitychanged through the facade', async () => {
    const api: Record<string, unknown> = {
      __beacio: true,
      requestDevice: vi.fn(),
      getAvailability: vi.fn(),
      getDevices: vi.fn(async () => []),
      _onavailabilitychanged: null,
    };
    Object.defineProperty(api, 'onavailabilitychanged', {
      get() { return this._onavailabilitychanged; },
      set(handler) { this._onavailabilitychanged = handler; },
      enumerable: true,
      configurable: true,
    });
    mockNavigator({ beacio: api, permissions: { query: vi.fn() } });
    await importAuto();
    const bluetooth = (globalThis.navigator as unknown as TestNav).bluetooth;
    const handler = vi.fn();
    bluetooth.onavailabilitychanged = handler;
    expect(bluetooth.onavailabilitychanged).toBe(handler);
    // The accessor ran against the live instance — not a parallel slot.
    expect(api._onavailabilitychanged).toBe(handler);
  });
});

// §4 IDL `interface Bluetooth : EventTarget` (unsupported-platform-stub-
// shape-nonconformant): the no-extension fallback must match the Bluetooth
// IDL shape and reject with proper DOMExceptions — never plain Errors.
describe('auto polyfill unsupported stub — Bluetooth IDL shape', () => {
  it('mounts a complete EventTarget-derived stub with the §4 member set', async () => {
    mockNavigator({});
    await importAuto();
    const bluetooth = (globalThis.navigator as unknown as TestNav).bluetooth;
    // [SameObject]
    expect(bluetooth).toBe((globalThis.navigator as unknown as TestNav).bluetooth);
    expect(bluetooth instanceof EventTarget).toBe(true);
    expect(typeof bluetooth.addEventListener).toBe('function');
    expect(typeof bluetooth.removeEventListener).toBe('function');
    expect(typeof bluetooth.dispatchEvent).toBe('function');
    expect(typeof bluetooth.requestDevice).toBe('function');
    await expect(bluetooth.getAvailability()).resolves.toBe(false);
    await expect(bluetooth.getDevices()).resolves.toEqual([]);
    expect(bluetooth.referringDevice).toBeNull();
  });
  it('exposes working onX EventHandler attributes on the stub', async () => {
    mockNavigator({});
    await importAuto();
    const bluetooth = (globalThis.navigator as unknown as TestNav).bluetooth;
    expect(bluetooth.onavailabilitychanged).toBeNull();
    const handler = vi.fn();
    bluetooth.onavailabilitychanged = handler;
    expect(bluetooth.onavailabilitychanged).toBe(handler);
    bluetooth.dispatchEvent(new Event('availabilitychanged'));
    expect(handler).toHaveBeenCalled();
  });
  it('requestDevice rejects with a NotFoundError DOMException (not a plain Error)', async () => {
    mockNavigator({});
    await importAuto();
    const bluetooth = (globalThis.navigator as unknown as TestNav).bluetooth;
    const error = await bluetooth
      .requestDevice({ acceptAllDevices: true })
      .catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('NotFoundError');
  });
});
