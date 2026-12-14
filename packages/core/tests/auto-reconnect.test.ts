import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// REQ-SDK-13 — Foreground auto-reconnect + subscription recovery on the RAW
// polyfilled `navigator.bluetooth` path.
//
// beacio's free foreground auto-reconnect engine lives on the BeacioDevice
// wrapper (device.ts handleDisconnect/startAutoReconnect + notification-manager
// recoverSubscriptions). Real drop-in apps — a vanilla-JS site
// (a classic-script app's main.js) — consume the BARE global:
//   navigator.bluetooth.requestDevice(options)
//   device.addEventListener('gattserverdisconnected', onDisconnected)  // → location.reload()
// so NONE of that engine runs: requestDevice returns the extension's raw
// BluetoothDevice and a transient drop forces a full page reload.
//
// This suite drives the POLYFILL path (NOT the BeacioDevice path, per AC#4 +
// feedback_regressions_need_failing_tests) and asserts the currently-absent
// behavior: on the beacio runtime, a device handed back by the polyfilled
// requestDevice must auto-reconnect on an UNEXPECTED gattserverdisconnected,
// re-arm the characteristics that had startNotifications active, and stay a
// no-op for an INTENTIONAL gatt.disconnect() and off the beacio runtime
// (native / unsupported).
//
// It is RED on today's tree: auto.ts installs the W3C facade by binding the
// extension's requestDevice directly (no supervisor), so no reconnect/backoff/
// re-subscription happens on this path.

const originalNavigator = globalThis.navigator;

function mockNavigator(value: object | undefined) {
  Object.defineProperty(globalThis, 'navigator', {
    value,
    writable: true,
    configurable: true,
  });
}

async function importAuto(): Promise<void> {
  vi.resetModules();
  await import('../src/auto');
}

/** Flush a few microtask turns so awaited connect()/recover() chains settle. */
async function flushMicrotasks(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    writable: true,
    configurable: true,
  });
  vi.useRealTimers();
});

/**
 * A mock GATT characteristic whose start/stopNotifications are vi.fn()s so we
 * can assert re-subscription, plus the W3C EventTarget surface the notification
 * recovery path attaches its listener to.
 */
function makeMockCharacteristic() {
  const characteristic = {
    uuid: '0000180d-0000-1000-8000-00805f9b34fb',
    value: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    readValue: vi.fn(async () => characteristic.value),
    startNotifications: vi.fn(async () => characteristic),
    stopNotifications: vi.fn(async () => undefined),
    writeValueWithResponse: vi.fn(async () => undefined),
    writeValueWithoutResponse: vi.fn(async () => undefined),
  };
  return characteristic;
}

/** The mock characteristic shape returned by makeMockCharacteristic. */
type TestCharacteristic = ReturnType<typeof makeMockCharacteristic>;

/** Test-local mirror of Chromium's BluetoothRemoteGATTService (uuid + getCharacteristic). */
interface TestService {
  uuid: string;
  getCharacteristic: Mock<(uuid: string) => Promise<TestCharacteristic>>;
}

/**
 * Test-local mirror of Chromium's BluetoothRemoteGATTServer (connected,
 * connect, disconnect, getPrimaryService(s)) — see
 * third_party/blink/renderer/modules/bluetooth/bluetooth_remote_gatt_server.idl.
 *
 * `connectAndDiscover` is NOT a Chromium Web Bluetooth concept: it is the
 * beacio extension's GATT fast-path (REQ-SDK-13). When the extension exposes it,
 * the polyfill supervisor prefers it over connect()+getPrimaryServices(); the
 * tests deliberately assert its presence/absence, so it stays an optional,
 * clearly-typed extra here.
 */
interface TestGattServer {
  connected: boolean;
  connect: Mock<() => Promise<TestGattServer>>;
  disconnect: Mock<() => void>;
  getPrimaryService: Mock<(uuid: string) => Promise<TestService>>;
  getPrimaryServices: Mock<() => Promise<Array<TestService>>>;
  connectAndDiscover?: Mock<() => Promise<Array<TestService>>>;
}

/**
 * Test-local mirror of Chromium's BluetoothDevice surface the tests consume
 * (bluetooth_device.idl: id, name, gatt, addEventListener/removeEventListener).
 */
interface TestDevice {
  id: string;
  name: string;
  gatt: TestGattServer;
  addEventListener: Mock<(type: string, listener: (ev?: Event) => void) => void>;
  removeEventListener: Mock;
  watchAdvertisements: Mock;
}

/** The polyfilled `navigator.bluetooth` surface the drop-in app consumes. */
interface TestBluetooth {
  requestDevice: (options?: unknown) => Promise<TestDevice>;
}

/**
 * Build a mock extension-shaped navigator (`navigator.beacio.__beacio === true`
 * → detectPlatform() 'safari-extension') whose requestDevice returns a mock
 * BluetoothDevice with:
 *  - addEventListener('gattserverdisconnected', …) so a supervisor can hook it,
 *  - a gatt with connect()/disconnect()/connected vi.fn()s,
 *  - a service → characteristic chain for startNotifications re-arming,
 *  - optionally a `connectAndDiscover` fast-path on the gatt server (AC#3).
 */
function makeExtensionNavigatorWithDevice(opts?: { withConnectAndDiscover?: boolean }) {
  const characteristic = makeMockCharacteristic();

  const service: TestService = {
    uuid: characteristic.uuid,
    getCharacteristic: vi.fn(async () => characteristic),
  };

  const server: TestGattServer = {
    connected: false,
    connect: vi.fn(async () => {
      server.connected = true;
      return server;
    }),
    disconnect: vi.fn(() => {
      server.connected = false;
    }),
    getPrimaryService: vi.fn(async () => service),
    getPrimaryServices: vi.fn(async () => [service]),
  };
  if (opts?.withConnectAndDiscover) {
    server.connectAndDiscover = vi.fn(async () => {
      server.connected = true;
      return [service];
    });
  }

  // Capture the gattserverdisconnected listeners the supervisor attaches so the
  // test can fire the event the way the extension's injected device would.
  const disconnectListeners: Array<(ev?: Event) => void> = [];
  const device: TestDevice = {
    id: 'acme-speaker-1',
    name: 'ACME SPEAKER 12345',
    gatt: server,
    addEventListener: vi.fn((type: string, listener: (ev?: Event) => void) => {
      if (type === 'gattserverdisconnected') {disconnectListeners.push(listener);}
    }),
    removeEventListener: vi.fn(),
    watchAdvertisements: vi.fn(async () => undefined),
  };

  const requestDevice = vi.fn(async () => device);
  const originalQuery = vi.fn(async (descriptor: { name?: string }) => {
    if (descriptor?.name === 'bluetooth') {throw new TypeError("'bluetooth' is not a valid PermissionName");}
    return { state: 'granted', name: descriptor?.name };
  });

  const nav = {
    beacio: {
      __beacio: true,
      requestDevice,
      getAvailability: vi.fn(async () => true),
      getDevices: vi.fn(async () => []),
    },
    permissions: { query: originalQuery },
  };

  const fireDisconnect = () => {
    server.connected = false;
    for (const listener of [...disconnectListeners]) {listener({ type: 'gattserverdisconnected' } as Event);}
  };

  return { nav, device, server, service, characteristic, requestDevice, fireDisconnect };
}

describe('REQ-SDK-13 — raw polyfill foreground auto-reconnect + subscription recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('re-runs gatt.connect() with backoff and re-arms active startNotifications on an UNEXPECTED drop (no app code change)', async () => {
    const { nav, server, characteristic, requestDevice } = makeExtensionNavigatorWithDevice();
    mockNavigator(nav);
    await importAuto();

    // The drop-in app consumes the BARE polyfilled global — no Beacio wrapper.
    const device = await (globalThis.navigator as unknown as { bluetooth: TestBluetooth }).bluetooth.requestDevice({
      filters: [{ namePrefix: 'ACME SPEAKER' }],
    });
    expect(requestDevice).toHaveBeenCalledTimes(1);

    // Initial foreground connect + an active notification subscription, exactly
    // as an integrator's live-telemetry path (a temperature notification) does.
    const gattServer = await device.gatt.connect();
    const svc = await gattServer.getPrimaryService(characteristic.uuid);
    const ch = await svc.getCharacteristic(characteristic.uuid);
    await ch.startNotifications();
    expect(characteristic.startNotifications).toHaveBeenCalledTimes(1);

    const connectCallsBeforeDrop = server.connect.mock.calls.length;

    // Transient drop (device powered off / out of range). The extension's
    // injected device fires gattserverdisconnected; NO disconnect() was called.
    server.connected = false;
    for (const [type, listener] of device.addEventListener.mock.calls as Array<[string, (ev?: Event) => void]>) {
      if (type === 'gattserverdisconnected') {listener({ type: 'gattserverdisconnected' } as Event);}
    }

    // Drive the documented default backoff (1s initial) and let the chain settle.
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();

    // (1) The supervisor retried the connection on the SAME gatt server.
    expect(server.connect.mock.calls.length).toBeGreaterThan(connectCallsBeforeDrop);
    // (2) The previously-active subscription was recovered (re-subscribed) with
    //     no app code change — startNotifications fired again after reconnect.
    expect(characteristic.startNotifications.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('does NOT auto-reconnect after an INTENTIONAL gatt.disconnect() (matches device.ts intentional/unexpected classification)', async () => {
    const { nav, server } = makeExtensionNavigatorWithDevice();
    mockNavigator(nav);
    await importAuto();

    const device = await (globalThis.navigator as unknown as { bluetooth: TestBluetooth }).bluetooth.requestDevice({ acceptAllDevices: true });
    await device.gatt.connect();

    // App calls disconnect() itself → the next gattserverdisconnected is the
    // expected echo of that intentional teardown.
    device.gatt.disconnect();
    const connectCallsAfterIntentional = server.connect.mock.calls.length;

    for (const [type, listener] of device.addEventListener.mock.calls as Array<[string, (ev?: Event) => void]>) {
      if (type === 'gattserverdisconnected') {listener({ type: 'gattserverdisconnected' } as Event);}
    }
    await vi.advanceTimersByTimeAsync(5000);
    await flushMicrotasks();

    // No auto gatt.connect() after an intentional disconnect.
    expect(server.connect.mock.calls.length).toBe(connectCallsAfterIntentional);
  });

  it('uses the connectAndDiscover fast-path when the gatt server exposes it (AC#3), and falls back to plain connect otherwise', async () => {
    // Fast-path present.
    const withFastPath = makeExtensionNavigatorWithDevice({ withConnectAndDiscover: true });
    mockNavigator(withFastPath.nav);
    await importAuto();

    const fastDevice = await (globalThis.navigator as unknown as { bluetooth: TestBluetooth }).bluetooth.requestDevice({ acceptAllDevices: true });
    const fastServer = await fastDevice.gatt.connect();
    const fastSvc = await fastServer.getPrimaryService(withFastPath.characteristic.uuid);
    const fastCh = await fastSvc.getCharacteristic(withFastPath.characteristic.uuid);
    await fastCh.startNotifications();

    withFastPath.fireDisconnect();
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();

    expect(withFastPath.server.connectAndDiscover).toHaveBeenCalled();
    expect(withFastPath.characteristic.startNotifications.mock.calls.length).toBeGreaterThanOrEqual(2);

    // Fallback: no connectAndDiscover → plain connect, no error.
    vi.resetModules();
    const noFastPath = makeExtensionNavigatorWithDevice({ withConnectAndDiscover: false });
    mockNavigator(noFastPath.nav);
    await import('../src/auto');

    const plainDevice = await (globalThis.navigator as unknown as { bluetooth: TestBluetooth }).bluetooth.requestDevice({ acceptAllDevices: true });
    const plainServer = await plainDevice.gatt.connect();
    const plainSvc = await plainServer.getPrimaryService(noFastPath.characteristic.uuid);
    const plainCh = await plainSvc.getCharacteristic(noFastPath.characteristic.uuid);
    await plainCh.startNotifications();
    const connectsBefore = noFastPath.server.connect.mock.calls.length;

    noFastPath.fireDisconnect();
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();

    expect(noFastPath.server.connectAndDiscover).toBeUndefined();
    expect(noFastPath.server.connect.mock.calls.length).toBeGreaterThan(connectsBefore);
  });
});

// AC#5 — the feature is a NO-OP off the beacio runtime: a native-shaped
// navigator (Chrome/Edge/Android) and the unsupported stub must keep
// requestDevice untouched and attach no reconnect supervisor.
describe('REQ-SDK-13 — no-op off the beacio runtime (AC#5)', () => {
  it('leaves a native (Chrome) navigator.bluetooth.requestDevice strictly untouched', async () => {
    const requestDevice = vi.fn(async () => ({ id: 'x', gatt: { connect: vi.fn(), connected: false } }));
    const bluetooth = {
      requestDevice,
      getAvailability: vi.fn(async () => true),
      getDevices: vi.fn(async () => []),
    };
    const nav = { bluetooth, permissions: { query: vi.fn() } } as { bluetooth: object; permissions: { query: Mock } };
    mockNavigator(nav);
    await importAuto();

    // Native path is a no-op: same object, same requestDevice identity, no wrap.
    expect((globalThis.navigator as unknown as { bluetooth: { requestDevice: unknown } }).bluetooth).toBe(bluetooth);
    expect((globalThis.navigator as unknown as { bluetooth: { requestDevice: unknown } }).bluetooth.requestDevice).toBe(requestDevice);
  });

  it('does not attach a reconnect supervisor on the unsupported stub path', async () => {
    mockNavigator({});
    await importAuto();

    const bluetooth = (globalThis.navigator as unknown as {
      bluetooth: { requestDevice: (options?: unknown) => Promise<unknown> };
    }).bluetooth;
    // The unsupported stub rejects requestDevice with NotFoundError; it must not
    // resolve a supervised device. (No beacio runtime → nothing to supervise.)
    const error = await bluetooth.requestDevice({ acceptAllDevices: true }).catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('NotFoundError');
  });
});
