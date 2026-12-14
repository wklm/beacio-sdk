import type { Mock } from 'vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS_QUERY_MARKER } from '../src/permission-status';
import { restoreNavigator, mockNavigator, importAuto, makeExtensionNavigator } from './__testsupport__/auto-fixture';
import type { TestGrantedDevice, TestBluetoothPermissionResult, TestPassThroughPermissionResult, TestPermissionsQuery, TestBeacioSurface, TestNav } from './__testsupport__/auto-fixture';

afterEach(restoreNavigator);

// §4.1 Permission API Integration — the navigator.permissions.query shim must
// be HONEST (permissions-query-bluetooth-unsupported):
// - patched only when an extension-backed bluetooth API actually exists
// - state is 'prompt' (chooser-based UA can always prompt) — never a synthetic
//   always-'granted'
// - BluetoothPermissionResult.devices is backed by the native grant query
//   (getDevices), filtered by descriptor.deviceId
// - unsupported platforms keep the browser's native behavior (no patch)
describe('auto polyfill permissions shim (§4.1)', () => {
  it('reports state "prompt" — never a synthetic "granted" — when the extension is active', async () => {
    const { nav } = makeExtensionNavigator([]);
    mockNavigator(nav);
    await importAuto();
    const status: TestBluetoothPermissionResult = await nav.permissions.query({ name: 'bluetooth' });
    expect(status.state).toBe('prompt');
    // @ts-expect-error -- 'granted' is never synthesized: a chooser-based UA can always prompt.
    expect(status.state === 'granted').toBe(false);
    expect(status.name).toBe('bluetooth');
  });
  it('exposes BluetoothPermissionResult.devices backed by the native grant query', async () => {
    const { nav } = makeExtensionNavigator([
      { id: 'alias-a', name: 'HRM' },
      { id: 'alias-b', name: 'Thermometer' },
    ]);
    mockNavigator(nav);
    await importAuto();
    const status: TestBluetoothPermissionResult = await nav.permissions.query({ name: 'bluetooth' });
    expect(status.devices.map((device: TestGrantedDevice) => device.id)).toEqual(['alias-a', 'alias-b']);
    expect(Object.isFrozen(status.devices)).toBe(true);
  });
  it('filters devices by descriptor.deviceId', async () => {
    const { nav } = makeExtensionNavigator([
      { id: 'alias-a', name: 'HRM' },
      { id: 'alias-b', name: 'Thermometer' },
    ]);
    mockNavigator(nav);
    await importAuto();
    const matching: TestBluetoothPermissionResult = await nav.permissions.query({ name: 'bluetooth', deviceId: 'alias-b' });
    expect(matching.devices.map((device: TestGrantedDevice) => device.id)).toEqual(['alias-b']);
    const missing: TestBluetoothPermissionResult = await nav.permissions.query({ name: 'bluetooth', deviceId: 'alias-gone' });
    expect(missing.devices).toEqual([]);
  });
  it('delegates non-bluetooth descriptors to the original query', async () => {
    const { nav, originalQuery } = makeExtensionNavigator([]);
    mockNavigator(nav);
    await importAuto();
    const status: TestPassThroughPermissionResult = await nav.permissions.query({ name: 'geolocation' });
    expect(status.state).toBe('granted');
    expect(originalQuery).toHaveBeenCalledWith({ name: 'geolocation' });
    // @ts-expect-error -- another name's answer is the browser's, typed apart from the bluetooth union.
    void ((): Promise<TestBluetoothPermissionResult> => nav.permissions.query({ name: 'geolocation' }));
  });
  it('does NOT patch navigator.permissions on unsupported platforms', async () => {
    const originalQuery = vi.fn(async () => {
      throw new TypeError("'bluetooth' is not a valid PermissionName");
    });
    mockNavigator({ permissions: { query: originalQuery } });
    await importAuto();
    expect((globalThis.navigator as unknown as TestNav).permissions.query).toBe(originalQuery);
    await expect(
      (globalThis.navigator as unknown as TestNav).permissions.query({ name: 'bluetooth' })
    ).rejects.toBeInstanceOf(TypeError);
  });
});

// Dormant beacio origin: on a page whose origin is NOT yet activated the
// extension's page bootstrap already occupies navigator.bluetooth while
// navigator.beacio (and its __beacio sentinel) is still absent — so
// detectPlatform() answers 'native' and applyPolyfill takes the native
// early-return above. An SDK imported BEFORE activation (the common case: a
// <script> in <head>, activation happening later on a user gesture) must still
// receive the §4.1 permissions shim once the extension announces itself with
// `beacio:extension:ready`, when the extension does not answer the query itself.
// makeDormantNavigator is the fielded 1.2.0–2.2.0 facade, which has no shim of its own:
// 'installs the §4.1 shim when the extension activates after the SDK loaded' is that
// extension-2.2.0 cell. navigator.bluetooth itself stays untouched on this
// path — the bootstrap facade owns it ([SameObject], CONTRACT-FREEZE U-SKEW-01).
describe('auto polyfill dormant-origin permissions shim', () => {
  type TestQuery = TestPermissionsQuery;
  interface TestBootstrapFacade {
    requestDevice: Mock;
    getAvailability: Mock;
    getDevices: Mock;
  }
  type TestDormantNav = {
    bluetooth: TestBootstrapFacade;
    beacio?: TestBeacioSurface;
    permissions: { query: TestQuery };
  };
  // navigator.bluetooth is the page-bootstrap facade of extensions 1.2.0–2.2.0:
  // __beacioBootstrap === true, NEITHER __beacio NOR __beacioCDNStub (the shape
  // pinned by src/extension/pinned-cdn-skew-cell.test.ts, and what makes the
  // detector answer 'native' on a dormant origin). The brand is own and
  // non-enumerable, as page-bootstrap.ts defines it; navigator.permissions carries
  // no shim marker.
  function makeDormantNavigator() {
    const requestDevice = vi.fn();
    const getAvailability = vi.fn(async () => false);
    const getDevices = vi.fn(async () => []);
    const facade: TestBootstrapFacade = { requestDevice, getAvailability, getDevices };
    Object.defineProperty(facade, '__beacioBootstrap', { value: true });
    const originalQuery = vi.fn(async (descriptor: { name?: string }) => {
      if (descriptor?.name === 'bluetooth') {
        throw new TypeError("'bluetooth' is not a valid PermissionName");
      }
      return { state: 'granted', name: descriptor?.name };
    });
    const nav = { bluetooth: facade, permissions: { query: originalQuery } } as unknown as TestDormantNav;
    return { nav, facade, requestDevice, originalQuery };
  }
  // The extension finishes its handshake in injected-full.ts order: mount
  // navigator.beacio, stamp __beacio, THEN dispatch the ready event.
  function activate(nav: TestDormantNav, grantedDevices: Array<TestGrantedDevice>): void {
    nav.beacio = {
      __beacio: true,
      requestDevice: vi.fn(),
      getAvailability: vi.fn(async () => true),
      getDevices: vi.fn(async () => grantedDevices),
    };
    window.dispatchEvent(new Event('beacio:extension:ready'));
  }
  // The new extension's page bootstrap answers the query itself: its wrapper on
  // navigator.permissions, and the marker it defines there for the SDK to read.
  function markExtensionShim(nav: { permissions: { query: TestQuery } }): TestQuery {
    const wrapper: TestQuery = vi.fn(async (): Promise<TestBluetoothPermissionResult> => ({ state: 'prompt', name: 'bluetooth', devices: [] }));
    nav.permissions.query = wrapper;
    Object.defineProperty(nav.permissions, PERMISSIONS_QUERY_MARKER, { value: true });
    return wrapper;
  }
  it('installs the §4.1 shim when the extension activates after the SDK loaded', async () => {
    const { nav, originalQuery } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    // Dormant: nothing patched yet — the page still holds the browser's query.
    expect(nav.permissions.query).toBe(originalQuery);
    activate(nav, [{ id: 'alias-a', name: 'HRM' }]);
    const status = await nav.permissions.query({ name: 'bluetooth' });
    // Honest shim: 'prompt', never a synthetic 'granted'.
    expect(status.state).toBe('prompt');
    expect(status.name).toBe('bluetooth');
    expect(status.devices.map((device: TestGrantedDevice) => device.id)).toEqual(['alias-a']);
    expect(Object.isFrozen(status.devices)).toBe(true);
    // Every other permission name still reaches the browser's own query.
    const geolocation = await nav.permissions.query({ name: 'geolocation' });
    expect(geolocation.state).toBe('granted');
    expect(originalQuery).toHaveBeenCalledWith({ name: 'geolocation' });
  });
  // The status is a real EventTarget (an object that only inherits from one fails
  // the WebIDL brand check), and a §11.1 policy block reads 'denied', not 'prompt'.
  it('answers with a real EventTarget whose addEventListener does not throw', async () => {
    const { nav } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    activate(nav, []);
    const status = (await nav.permissions.query({ name: 'bluetooth' })) as unknown as EventTarget;
    const listener = vi.fn();
    expect(() => status.addEventListener('change', listener)).not.toThrow();
    status.dispatchEvent(new Event('change'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it("answers 'denied' with no devices when the frame's permissions policy blocks bluetooth", async () => {
    const { nav } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    // The live instance runs the page's own §11.1 check and rejects getDevices() on a block.
    nav.beacio = {
      __beacio: true,
      getAvailability: vi.fn(async () => false),
      getDevices: vi.fn(async () => {
        throw new DOMException('Access to the feature "bluetooth" is disallowed by permissions policy.', 'SecurityError');
      }),
    };
    window.dispatchEvent(new Event('beacio:extension:ready'));
    const status = await nav.permissions.query({ name: 'bluetooth' });
    expect(status.state).toBe('denied');
    expect(status.devices).toEqual([]);
    if (status.state === 'denied') {
      // @ts-expect-error -- a frame whose §11.1 policy blocks bluetooth holds no devices.
      expect(status.devices[0]).toBeUndefined();
    }
  });
  it('lands on PermissionStatus.prototype where the page has it, shadowing its brand-checked getters', async () => {
    // jsdom has no PermissionStatus: a stand-in whose getters throw like WebIDL's do off-brand.
    class PermissionStatusStandIn extends EventTarget {
      get state(): never { throw new TypeError('Illegal invocation'); }
      get onchange(): never { throw new TypeError('Illegal invocation'); }
    }
    vi.stubGlobal('PermissionStatus', PermissionStatusStandIn);
    try {
      const { nav } = makeDormantNavigator();
      mockNavigator(nav);
      await importAuto();
      activate(nav, []);
      const status = await nav.permissions.query({ name: 'bluetooth' });
      expect(status).toBeInstanceOf(PermissionStatusStandIn);
      expect(status.state).toBe('prompt');
      expect((status as unknown as { onchange: unknown }).onchange).toBeNull();
      expect(() => (status as unknown as EventTarget).addEventListener('change', () => {})).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  // A sample of what an extension 1.2.0–2.2.0 getDevices() can raise besides its §11.1
  // SecurityError; it rehydrates any native error code as a DOMException of that name.
  it.each([
    ['a destroyed instance', () => new DOMException('Bluetooth instance has been destroyed', 'InvalidStateError')],
    ['a transport failure', () => new DOMException('The native host is unreachable', 'NetworkError')],
    ['a timed-out request', () => new DOMException('The request timed out', 'TimeoutError')],
    ['a plain Error', () => new Error('Unknown error')],
  ])("keeps 'prompt' when getDevices() rejects with %s, which is no policy verdict", async (_reason, error) => {
    const { nav } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    nav.beacio = {
      __beacio: true,
      getAvailability: vi.fn(async () => false),
      getDevices: vi.fn(async () => {
        throw error();
      }),
    };
    window.dispatchEvent(new Event('beacio:extension:ready'));
    const status = await nav.permissions.query({ name: 'bluetooth' });
    expect(status.state).toBe('prompt');
    expect(status.devices).toEqual([]);
  });
  // An EventHandler IDL attribute (HTML §8.1.8.1), as the extension's own status has: the
  // callback runs as a 'change' listener on the status, and null removes it.
  it('makes onchange an event handler attribute of the status', async () => {
    const { nav } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    activate(nav, []);
    const status = (await nav.permissions.query({ name: 'bluetooth' })) as unknown as PermissionStatus;
    const onchange = vi.fn();
    status.onchange = onchange;
    const event = new Event('change');
    status.dispatchEvent(event);
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(onchange.mock.calls[0]?.[0]).toBe(event);
    expect(onchange.mock.contexts[0]).toBe(status);
    expect(status.onchange).toBe(onchange);
    status.onchange = null;
    status.dispatchEvent(new Event('change'));
    expect(onchange).toHaveBeenCalledTimes(1);
  });
  it('leaves navigator.bluetooth strictly untouched across the ready signal', async () => {
    const { nav, facade, requestDevice } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    activate(nav, []);
    // The bootstrap facade is retained — no proxy mounted over it, no method
    // identity rebound. Only navigator.permissions may change on this path.
    expect(nav.bluetooth).toBe(facade);
    expect(nav.bluetooth.requestDevice).toBe(requestDevice);
  });
  it('patches once — a second ready signal does not chain a second wrapper', async () => {
    const { nav, originalQuery } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    activate(nav, []);
    // Captured AFTER the first dispatch: patchPermissionsAPI is NOT internally
    // idempotent (it binds the live query and overwrites the slot), so the
    // {once:true} listener is the single-wrap guarantee under test.
    const patched = nav.permissions.query;
    expect(patched).not.toBe(originalQuery);
    window.dispatchEvent(new Event('beacio:extension:ready'));
    expect(nav.permissions.query).toBe(patched);
  });
  it('stays inert while no ready signal fires (genuine native no-op)', async () => {
    const { nav, facade, originalQuery } = makeDormantNavigator();
    mockNavigator(nav);
    await importAuto();
    // Same shape as genuine Chrome/Edge, where the event never fires: the
    // {once:true} listener is inert and native behavior is preserved verbatim.
    expect(nav.permissions.query).toBe(originalQuery);
    expect(nav.bluetooth).toBe(facade);
    await expect(nav.permissions.query({ name: 'bluetooth' })).rejects.toBeInstanceOf(TypeError);
  });
  // One answer per page. Each SDK patch site leaves the extension's wrapper in place.
  describe("where the extension's own shim answers the query", () => {
    it('stands down on the dormant-origin ready signal', async () => {
      const { nav } = makeDormantNavigator();
      const wrapper = markExtensionShim(nav);
      mockNavigator(nav);
      await importAuto();
      activate(nav, [{ id: 'alias-a', name: 'HRM' }]);
      expect(nav.permissions.query).toBe(wrapper);
    });
    it('stands down when the extension is already active at import', async () => {
      const { nav } = makeDormantNavigator();
      const wrapper = markExtensionShim(nav);
      nav.beacio = {
        __beacio: true,
        requestDevice: vi.fn(),
        getAvailability: vi.fn(async () => true),
        getDevices: vi.fn(async () => [{ id: 'alias-a', name: 'HRM' }]),
      };
      mockNavigator(nav);
      await importAuto();
      expect(nav.permissions.query).toBe(wrapper);
    });
    it('stands down on the ready signal when the bootstrap claimed the slot after import (strict-CSP rung)', async () => {
      const { nav, facade } = makeDormantNavigator();
      // Import with the bluetooth slot FREE: the SDK installs its own unsupported stub.
      delete (nav as { bluetooth?: unknown }).bluetooth;
      mockNavigator(nav);
      await importAuto();
      expect((nav.bluetooth as unknown as { __beacioCDNStub?: unknown }).__beacioCDNStub).toBe(true);
      // The late bootstrap claims the slot from that stub and wraps the query.
      Object.defineProperty(nav, 'bluetooth', { value: facade, configurable: true });
      const wrapper = markExtensionShim(nav);
      activate(nav, []);
      expect(nav.permissions.query).toBe(wrapper);
      expect(nav.bluetooth).toBe(facade);
    });
  });
  // page.js defines navigator.bluetooth as an accessor on Navigator.prototype
  // (src/extension/page/standard-api.ts), so the page's navigator has NO own `bluetooth`; the
  // brand is own and non-enumerable on the view the getter returns (page/standard-view.ts), and
  // page.js has already wrapped navigator.permissions.query with its marker (page-full.ts). The
  // SDK reads the slot through the getter, so it must neither shadow it with an own stub nor
  // wrap the query a second time.
  describe("where page.js's accessor on Navigator.prototype owns the slot (A1)", () => {
    function makeA1Navigator() {
      const { facade: view, originalQuery } = makeDormantNavigator();
      const proto = {
        get bluetooth(): TestBootstrapFacade {
          return view;
        },
      };
      const getter = (Object.getOwnPropertyDescriptor(proto, 'bluetooth') as PropertyDescriptor).get;
      const nav = Object.create(proto) as TestDormantNav;
      nav.permissions = { query: originalQuery as unknown as TestQuery };
      const wrapper = markExtensionShim(nav);
      return { nav, proto, view, getter, wrapper };
    }
    function expectSlotUntouched(a1: ReturnType<typeof makeA1Navigator>): void {
      expect(Object.getOwnPropertyDescriptor(a1.nav, 'bluetooth')).toBeUndefined();
      expect((Object.getOwnPropertyDescriptor(a1.proto, 'bluetooth') as PropertyDescriptor).get).toBe(a1.getter);
      expect(a1.nav.bluetooth).toBe(a1.view);
      expect((a1.nav.bluetooth as unknown as { __beacioBootstrap?: unknown }).__beacioBootstrap).toBe(true);
      expect(a1.nav.permissions.query).toBe(a1.wrapper);
    }
    it('stays out of the getter-owned slot while dormant and across the ready signal', async () => {
      const a1 = makeA1Navigator();
      mockNavigator(a1.nav);
      await importAuto();
      expectSlotUntouched(a1);
      activate(a1.nav, [{ id: 'alias-a', name: 'HRM' }]);
      expectSlotUntouched(a1);
    });
    it('stays out of the getter-owned slot when the extension is already active at import', async () => {
      const a1 = makeA1Navigator();
      a1.nav.beacio = {
        __beacio: true,
        requestDevice: vi.fn(),
        getAvailability: vi.fn(async () => true),
        getDevices: vi.fn(async () => []),
      };
      mockNavigator(a1.nav);
      await importAuto();
      expectSlotUntouched(a1);
    });
  });
});
