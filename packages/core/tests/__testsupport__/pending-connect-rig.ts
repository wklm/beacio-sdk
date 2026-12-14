import { vi } from 'vitest';
import { BeacioDevice } from '../../src/device';
import { BeacioError, isAbortError } from '../../src/errors';
import { deferred } from './device-fixture';

type DeviceHooks = ConstructorParameters<typeof BeacioDevice>[1];

/**
 * A BeacioDevice on a raw device whose `gatt` is also the server its `connect()` resolves with, as in Web
 * Bluetooth. `connect` and `disconnect` are `vi.fn`s over a `connected` flag. With `polyfillLike`, a
 * `disconnect()` of a connected server dispatches `gattserverdisconnected` on the raw device synchronously,
 * from inside the call, as the injected polyfill does.
 */
export function rig(options: { polyfillLike?: boolean; hooks?: DeviceHooks } = {}) {
  const server = {
    connected: false,
    connect: vi.fn(async () => { server.connected = true; return server; }),
    disconnect: vi.fn(() => {
      const wasConnected = server.connected;
      server.connected = false;
      if (wasConnected && options.polyfillLike) {raw.dispatchEvent(new Event('gattserverdisconnected'));}
    }),
  };
  const raw = Object.assign(new EventTarget(), { id: 'pending-connect', name: 'pending-connect', gatt: server });
  const device = new BeacioDevice(raw as unknown as BluetoothDevice, options.hooks);

  /** The next raw `connect()` stays pending until the row calls `succeed()` or `fail()`. */
  const hold = () => {
    const pending = deferred<typeof server>();
    server.connect.mockImplementationOnce(() => pending.promise);
    return {
      succeed: () => { server.connected = true; pending.resolve(server); },
      fail: (error: unknown) => { pending.reject(error); },
    };
  };
  /** The link drops on its own: the flag goes down and the raw device fires `gattserverdisconnected`. */
  const drop = () => { server.connected = false; raw.dispatchEvent(new Event('gattserverdisconnected')); };

  return { server, raw, device, hold, drop };
}

/** How a promise ended: 'resolved', 'AbortError' for a DOMException named AbortError, 'BeacioError <code>',
 *  or another error's name. */
export function outcomeOf(settled: { value: unknown } | { error: unknown }): string {
  if ('value' in settled) {return 'resolved';}
  const { error } = settled;
  if (isAbortError(error)) {return 'AbortError';}
  if (error instanceof BeacioError) {return `BeacioError ${error.code}`;}
  return error instanceof Error ? error.name : String(error);
}

/** Watch a promise without awaiting it: `state()` is 'pending' until it settles, then its `outcomeOf`. */
export function track(promise: Promise<unknown>) {
  let outcome = 'pending';
  let error: unknown;
  void promise.then(
    (value) => { outcome = outcomeOf({ value }); },
    (error_: unknown) => { error = error_; outcome = outcomeOf({ error: error_ }); },
  );
  return { state: () => outcome, error: () => error };
}
