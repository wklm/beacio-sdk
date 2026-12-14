import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withAutoReconnect } from '../src/auto-reconnect';
import { BeacioDevice } from '../src/device';
import type { AutoReconnectOptions } from '../src/types';
import { deferred, flushPromises } from './__testsupport__/device-fixture';

// E-7 (design-v3 row E-7, E2d): after the page is visible again, the opt-in reconnect loop
// reconnects a device whose link dropped and re-arms the notifications that were active. Both entry
// points run the one loop, runReconnect in src/reconnect-options.ts: BeacioDevice.connect({ autoReconnect })
// (opt-in, off by default) and the raw @beacio/core/auto supervisor (REQ-SDK-13). iOS Safari freezes a
// hidden page, timers included, so a backoff wait running when the page froze would go on after the
// user is back. The rows drive jsdom's document.visibilityState and dispatch 'visibilitychange'.

const SERVICE = '0000180d-0000-1000-8000-00805f9b34fb';
const CHARACTERISTIC = '00002a37-0000-1000-8000-00805f9b34fb';

let visibility: DocumentVisibilityState = 'visible';
/** Each row's disconnect: afterEach ends every loop a row left running, so none hears a later row's page. */
const stops: Array<() => void> = [];

/** The page becomes `next`, as Safari reports it: the state first, then the event. */
function page(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** The 'visibilitychange' listeners added to the document and not removed since the row began. */
function visibilityListeners(): number {
  const count = (calls: ReadonlyArray<ReadonlyArray<unknown>>) => calls.filter(([type]) => type === 'visibilitychange').length;
  return count(vi.mocked(document.addEventListener).mock.calls) - count(vi.mocked(document.removeEventListener).mock.calls);
}

beforeEach(() => {
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  vi.spyOn(document, 'addEventListener');
  vi.spyOn(document, 'removeEventListener');
  vi.useFakeTimers();
});

afterEach(async () => {
  for (const stop of stops.splice(0)) {stop();}
  await flushPromises(20);
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(window, 'beacioAutoReconnect');
});

/**
 * A device connected through `mode` with one active notification. `null` options leave the loop off:
 * the wrapper connects without `autoReconnect`, the raw path runs with `enabled: false`.
 */
async function harness(mode: 'raw' | 'wrapper', options: AutoReconnectOptions | null) {
  const characteristic = {
    uuid: CHARACTERISTIC,
    value: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    startNotifications: vi.fn(async () => characteristic),
    stopNotifications: vi.fn(async () => undefined),
  };
  const service = { uuid: SERVICE, getCharacteristic: vi.fn(async () => characteristic) };
  const server = {
    connected: false,
    connect: vi.fn(async () => { server.connected = true; return server; }),
    disconnect: vi.fn(() => { server.connected = false; }),
    getPrimaryService: vi.fn(async () => service),
    getPrimaryServices: vi.fn(async () => [service]),
  };
  const raw = Object.assign(new EventTarget(), { id: 'e7', name: 'e7', gatt: server });
  let disconnect: () => void;
  let connected: () => boolean;
  if (mode === 'wrapper') {
    const device = new BeacioDevice(raw as unknown as BluetoothDevice);
    await (options ? device.connect({ autoReconnect: options }) : device.connect());
    device.subscribe(SERVICE, CHARACTERISTIC, () => {});
    disconnect = () => device.disconnect();
    connected = () => device.connected;
  } else {
    Reflect.set(window, 'beacioAutoReconnect', options ?? { enabled: false });
    const api = { requestDevice: vi.fn(async () => raw as unknown as BluetoothDevice) };
    const device = await (withAutoReconnect(api) as typeof api).requestDevice();
    const gatt = await device.gatt!.connect();
    const ch = await (await gatt.getPrimaryService(SERVICE)).getCharacteristic(CHARACTERISTIC);
    await ch.startNotifications();
    disconnect = () => device.gatt!.disconnect();
    connected = () => server.connected;
  }
  stops.push(disconnect);
  await flushPromises(20);
  expect(characteristic.startNotifications).toHaveBeenCalledTimes(1);
  return {
    server,
    disconnect,
    /** The device is out of reach: every attempt fails. */
    away: () => server.connect.mockRejectedValue(new Error('offline')),
    /** The device is back: attempts succeed. */
    back: () => server.connect.mockImplementation(async () => { server.connected = true; return server; }),
    /** The link drops on its own and the page hears `gattserverdisconnected`. */
    drop: () => { server.connected = false; raw.dispatchEvent(new Event('gattserverdisconnected')); },
    /** What the row compares: raw connects, link, notification starts, timers and visibility listeners left. */
    snapshot: async () => {
      await vi.advanceTimersByTimeAsync(0);
      await flushPromises(20);
      return {
        connects: server.connect.mock.calls.length,
        connected: connected(),
        starts: characteristic.startNotifications.mock.calls.length,
        timers: vi.getTimerCount(),
        visibilityListeners: visibilityListeners(),
      };
    },
  };
}

describe.each(['raw', 'wrapper'] as const)('%s: reconnect after the page is visible again (E-7)', (mode) => {
  it('reconnects and re-arms the notification after a drop reported once the page is visible', async () => {
    const h = await harness(mode, { initialDelayMs: 250 });
    page('hidden');
    page('visible');
    h.drop();
    await vi.advanceTimersByTimeAsync(250);
    expect(await h.snapshot()).toEqual({ connects: 2, connected: true, starts: 2, timers: 0, visibilityListeners: 0 });
  });

  it('ends a backoff wait when the page becomes visible: one attempt at once, notification re-armed', async () => {
    const h = await harness(mode, { initialDelayMs: 1000, maxDelayMs: 30_000 });
    page('hidden');
    h.away();
    h.drop();
    // Attempts at +1 s, +3 s and +7 s fail; the next wait is 8 s. The page froze 3 s into it.
    await vi.advanceTimersByTimeAsync(7000 + 3000);
    expect(h.server.connect).toHaveBeenCalledTimes(4);
    h.back();
    page('visible');
    expect(await h.snapshot()).toEqual({ connects: 5, connected: true, starts: 2, timers: 0, visibilityListeners: 0 });
  });

  it('follows an attempt that started hidden and failed after the page became visible with one more at once', async () => {
    const h = await harness(mode, { initialDelayMs: 1000, maxDelayMs: 30_000 });
    page('hidden');
    const inFlight = deferred<typeof h.server>();
    h.server.connect.mockImplementationOnce(() => inFlight.promise);
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    page('visible');
    inFlight.reject(new Error('link lost while the page was suspended'));
    expect(await h.snapshot()).toEqual({ connects: 3, connected: true, starts: 2, timers: 0, visibilityListeners: 0 });
  });

  // Review of E-7: an attempt that starts while the page is visible can span the suspension too (the user locks
  // the phone while it runs). Its failure after the return is followed by one at once, not by the next backoff.
  it('follows an attempt that started visible, ran while the page was hidden and failed after it became visible with one more at once', async () => {
    const h = await harness(mode, { initialDelayMs: 1000, maxDelayMs: 30_000 });
    const inFlight = deferred<typeof h.server>();
    h.server.connect.mockImplementationOnce(() => inFlight.promise);
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    page('hidden');
    page('visible');
    inFlight.reject(new Error('link lost while the page was suspended'));
    expect(await h.snapshot()).toEqual({ connects: 3, connected: true, starts: 2, timers: 0, visibilityListeners: 0 });
  });

  it('waits the backoff after an attempt that failed while the page was hidden again', async () => {
    const h = await harness(mode, { initialDelayMs: 1000, maxDelayMs: 30_000 });
    const inFlight = deferred<typeof h.server>();
    h.server.connect.mockImplementationOnce(() => inFlight.promise);
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    page('hidden');
    page('visible');
    page('hidden');
    inFlight.reject(new Error('offline'));
    await vi.advanceTimersByTimeAsync(0);
    await flushPromises(20);
    await vi.advanceTimersByTimeAsync(1999);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await h.snapshot()).toEqual({ connects: 3, connected: true, starts: 2, timers: 0, visibilityListeners: 0 });
  });

  it('starts the backoff over at initialDelayMs when the attempt made on return fails', async () => {
    const h = await harness(mode, { initialDelayMs: 1000, maxDelayMs: 30_000 });
    page('hidden');
    h.away();
    h.drop();
    await vi.advanceTimersByTimeAsync(7000 + 3000);
    page('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(h.server.connect).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(999);
    expect(h.server.connect).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.server.connect).toHaveBeenCalledTimes(6);
  });

  it('keeps attempting on schedule while the page stays hidden (a hidden desktop tab keeps reconnecting)', async () => {
    const h = await harness(mode, { initialDelayMs: 1000 });
    page('hidden');
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await h.snapshot()).toEqual({ connects: 2, connected: true, starts: 2, timers: 0, visibilityListeners: 0 });
  });

  it('starts no attempt on return once disconnect() ended the loop', async () => {
    const h = await harness(mode, { initialDelayMs: 1000 });
    page('hidden');
    h.away();
    h.drop();
    await vi.advanceTimersByTimeAsync(1500);
    h.disconnect();
    h.back();
    page('visible');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await h.snapshot()).toEqual({ connects: 2, connected: false, starts: 1, timers: 0, visibilityListeners: 0 });
  });

  it('reconnects nothing with the loop off, on return or later', async () => {
    const h = await harness(mode, null);
    page('hidden');
    h.drop();
    page('visible');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await h.snapshot()).toEqual({ connects: 1, connected: false, starts: 1, timers: 0, visibilityListeners: 0 });
  });
});
