import { getEventListeners } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDeviceLink } from '../src/device-link';
import { isAbortError } from '../src/errors';
import { deferred, flushPromises } from './__testsupport__/device-fixture';

afterEach(() => {
  vi.useRealTimers();
});

// These rows drive DeviceLink directly. BeacioDevice keeps its link in a TypeScript `private` field, and no
// BeacioDevice row casts to reach it, so none counts the abort listeners on an epoch's signal. Each row below
// pins one mechanism of device-link.ts whose deletion left green every BeacioDevice row of the U2 mutation
// runs; its comment names that mutation (U2 fix-note, impl-r3).

/** The 'abort' listeners registered on `signal` now (node:events getEventListeners). */
const abortListeners = (signal: AbortSignal) => getEventListeners(signal, 'abort').length;

/** A raw GATT server whose connect() stays pending until the row calls `succeed()` or `fail()`. */
function rawGatt() {
  const pending = deferred<BluetoothRemoteGATTServer>();
  const double = {
    connected: false,
    connect: vi.fn(() => pending.promise),
    disconnect: vi.fn(() => { double.connected = false; }),
  };
  const gatt = double as unknown as BluetoothRemoteGATTServer;
  return {
    double,
    gatt,
    succeed: () => { double.connected = true; pending.resolve(gatt); },
    fail: (error: unknown) => { pending.reject(error); },
  };
}

const settled = (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => error);

describe('DeviceLink', () => {
  // Mutation N-a: child() without the child signal's listener that removes `forward` from the epoch's signal.
  it('L1: a child aborted first leaves no listener on the epoch signal, and end() aborts a live child', () => {
    const link = createDeviceLink();
    const { signal } = link.begin();
    const first = link.child();
    const withChild = abortListeners(signal);
    first.abort();
    const afterChildAbort = abortListeners(signal);
    const second = link.child();
    link.end();
    expect({ withChild, afterChildAbort, secondAborted: second.signal.aborted })
      .toEqual({ withChild: 1, afterChildAbort: 0, secondAborted: true });
  });

  // Mutation N-b: guard() without the `.finally` that removes its listener from the epoch's signal.
  it('L2: guard() leaves no listener on the epoch signal once its work resolves or rejects', async () => {
    const link = createDeviceLink();
    const ticket = link.begin();
    const ok = deferred<string>();
    const bad = deferred<string>();
    const guarded = [ticket.guard(ok.promise), ticket.guard(bad.promise).catch((error: unknown) => error instanceof Error ? error.message : String(error))];
    const whilePending = abortListeners(ticket.signal);
    ok.resolve('value');
    bad.reject(new Error('offline'));
    const outcomes = await Promise.all(guarded);
    await flushPromises();
    expect({ whilePending, afterSettle: abortListeners(ticket.signal), outcomes })
      .toEqual({ whilePending: 2, afterSettle: 0, outcomes: ['value', 'offline'] });
  });

  // Mutation M-j: Ticket.connect() without its leading check(). BeacioDevice.connect() calls begin() and
  // connect() with no await between them, so no BeacioDevice row reaches this path.
  it('L3: a ticket whose epoch ended before connect() rejects with AbortError and makes no raw connect', async () => {
    const link = createDeviceLink();
    const ticket = link.begin();
    link.end();
    const raw = rawGatt();
    const error = await settled(ticket.connect(raw.gatt));
    expect({ abort: isAbortError(error), rawConnects: raw.double.connect.mock.calls.length })
      .toEqual({ abort: true, rawConnects: 0 });
  });

  // Mutation N-q: Ticket.drop() without `epoch.server = null`.
  it('L4: drop() after a failed connect clears an adopted server that is no longer connected', async () => {
    const link = createDeviceLink();
    const a = rawGatt();
    const adopted = link.begin().connect(a.gatt);
    a.succeed();
    await adopted;
    const adoptedServer = link.server === a.gatt;
    a.double.connected = false;
    const b = rawGatt();
    const ticket = link.begin();
    const failed = settled(ticket.connect(b.gatt));
    b.fail(new Error('offline'));
    const error = await failed;
    expect({ adoptedServer, error: (error as Error).message, dropped: ticket.drop(), server: link.server })
      .toEqual({ adoptedServer: true, error: 'offline', dropped: true, server: null });
  });

  // Mutation N-r: end() aborts the epoch's controller with no reason.
  it('L5: end() aborts the epoch signal with the AbortError its tickets throw, and retry() rejects with it', async () => {
    vi.useFakeTimers();
    const link = createDeviceLink();
    const ticket = link.begin();
    const attempt = vi.fn(async () => { throw new Error('offline'); });
    const retried = settled(link.retry(attempt, { maxAttempts: 3, delayMs: 10, backoffMultiplier: 1 }));
    await flushPromises();
    const timersInWait = vi.getTimerCount();
    link.end();
    const thrown = (() => {
      try {
        ticket.check();
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    const retryError = await retried;
    expect({
      timersInWait, abort: isAbortError(thrown), reasonIsIt: ticket.signal.reason === thrown,
      retryIsIt: retryError === thrown, attempts: attempt.mock.calls.length, timers: vi.getTimerCount(),
    }).toEqual({ timersInWait: 1, abort: true, reasonIsIt: true, retryIsIt: true, attempts: 1, timers: 0 });
  });

  // Mutation N-h: closeQuietly() without its try/catch.
  it('L6: end() with a connect in flight on a raw that has no disconnect() does not throw', async () => {
    const link = createDeviceLink();
    const ticket = link.begin();
    const pending = deferred<BluetoothRemoteGATTServer>();
    const gatt = { connected: false, connect: () => pending.promise } as unknown as BluetoothRemoteGATTServer;
    const connect = settled(ticket.connect(gatt));
    let endError: unknown;
    try {
      link.end();
    } catch (error) {
      endError = error;
    }
    expect({ endError, abort: isAbortError(await connect) }).toEqual({ endError: undefined, abort: true });
  });
});
