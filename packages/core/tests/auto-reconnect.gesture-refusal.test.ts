import { afterEach, describe, expect, it, vi } from 'vitest';
import { BeacioDevice } from '../src/device';
import { BeacioError, refusesReconnect } from '../src/errors';
import { withAutoReconnect } from '../src/auto-reconnect';
import { parseReconnectOptions, runReconnect } from '../src/reconnect-options';

// Decided 2026-11-12: after the user's Stop in the beacio app, the extension refuses a reconnect that
// carries no user gesture with Web Bluetooth's SecurityError (requestDevice's gesture refusal), which the SDK classes
// as PERMISSION_DENIED. No retry can lift it, so auto-reconnect stops on it instead of backing off forever. The
// page's own connect() from a tap (its Connect button) works as normal. BeacioDevice reports the stop where it
// reports giving up after its last attempt: `addErrorListener`, operation 'device.auto-reconnect'.

const SENTENCE =
  "Failed to execute 'requestDevice' on 'Bluetooth': Must be handling a user gesture to show a permission request.";
const refusal = () => new DOMException(SENTENCE, 'SecurityError');

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'beacioAutoReconnect');
  vi.restoreAllMocks();
});

async function harness(mode: 'raw' | 'wrapper') {
  const server = {
    connected: false,
    connect: vi.fn(async () => { server.connected = true; return server; }),
    disconnect: vi.fn(() => { server.connected = false; }),
  };
  const raw = Object.assign(new EventTarget(), { id: 'test', name: 'test', gatt: server });
  const api = { requestDevice: vi.fn(async () => raw as unknown as BluetoothDevice) };
  Reflect.set(window, 'beacioAutoReconnect', {});
  let device: BeacioDevice | BluetoothDevice;
  if (mode === 'wrapper') {
    const wrapper = new BeacioDevice(raw as unknown as BluetoothDevice);
    await wrapper.connect({ autoReconnect: true });
    device = wrapper;
  } else {
    device = await (withAutoReconnect(api) as typeof api).requestDevice();
    await device.gatt!.connect();
  }
  return {
    server,
    device,
    drop: () => { server.connected = false; raw.dispatchEvent(new Event('gattserverdisconnected')); },
    connect: () => device instanceof BeacioDevice ? device.connect() : device.gatt!.connect(),
  };
}

describe('runReconnect stops on a PERMISSION_DENIED attempt', () => {
  it('answers refused with the error, after one attempt, and leaves no timer', async () => {
    vi.useFakeTimers();
    const error = refusal();
    const connect = vi.fn(async () => { throw error; });
    const run = runReconnect(parseReconnectOptions({ initialDelayMs: 1 }), new AbortController().signal, connect, refusesReconnect);
    await vi.advanceTimersByTimeAsync(1);
    await expect(run).resolves.toEqual({ kind: 'refused', error });
    expect(connect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reads a DOMException by its name, not its message', async () => {
    vi.useFakeTimers();
    const connect = vi.fn()
      .mockRejectedValueOnce(new DOMException('permission denied', 'InvalidStateError'))
      .mockResolvedValueOnce(undefined);
    const run = runReconnect(
      parseReconnectOptions({ initialDelayMs: 1, maxDelayMs: 1 }), new AbortController().signal, connect, refusesReconnect);
    await vi.advanceTimersByTimeAsync(2);
    await expect(run).resolves.toEqual({ kind: 'recovered' });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('still backs off on any other failure', async () => {
    vi.useFakeTimers();
    const connect = vi.fn().mockRejectedValueOnce(new DOMException('gone', 'NetworkError')).mockResolvedValueOnce(undefined);
    const run = runReconnect(parseReconnectOptions({ initialDelayMs: 1, maxDelayMs: 1 }), new AbortController().signal, connect, refusesReconnect);
    await vi.advanceTimersByTimeAsync(2);
    await expect(run).resolves.toEqual({ kind: 'recovered' });
    expect(connect).toHaveBeenCalledTimes(2);
  });
});

describe.each(['raw', 'wrapper'] as const)('%s auto-reconnect after the gesture refusal', (mode) => {
  it('makes no further attempt, and a later connect() from the page succeeds', async () => {
    vi.useFakeTimers();
    const h = await harness(mode);
    h.server.connect.mockRejectedValue(refusal());
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    const attempts = h.server.connect.mock.calls.length;
    expect(attempts).toBe(2);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.server.connect).toHaveBeenCalledTimes(attempts);
    expect(vi.getTimerCount()).toBe(0);

    h.server.connect.mockImplementation(async () => { h.server.connected = true; return h.server; });
    await h.connect();
    expect(h.server.connected).toBe(true);
  });
});

// Review round 4: the stop is decided by the error's code (a BeacioError's own, a DOMException's name), never by
// words in its message. A NetworkError that mentions "permission" (a permissions-policy or a localized refusal) is
// still a failure to retry; a PERMISSION_DENIED whose message has no such word still stops.
describe.each(['raw', 'wrapper'] as const)('%s auto-reconnect decides the stop by the code', (mode) => {
  it('keeps retrying a NetworkError whose message mentions permission', async () => {
    vi.useFakeTimers();
    const h = await harness(mode);
    h.server.connect.mockRejectedValue(new DOMException('Permissions policy: bluetooth permission denied', 'NetworkError'));
    h.drop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.server.connect.mock.calls.length).toBeGreaterThan(3);
  });

  // Review round 5: a DOMException is read by its name alone. (A BeacioDevice reconnect rejects with the BeacioError
  // the SDK's own taxonomy makes of it, read by that code: this row is the raw supervisor's and runReconnect's.)
  if (mode === 'raw') {
    it('keeps retrying an InvalidStateError whose message mentions permission', async () => {
      vi.useFakeTimers();
      const h = await harness(mode);
      h.server.connect.mockRejectedValue(new DOMException('no permission yet', 'InvalidStateError'));
      h.drop();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(h.server.connect.mock.calls.length).toBeGreaterThan(3);
    });
  }

  it('stops on a SecurityError whose message names no permission', async () => {
    vi.useFakeTimers();
    const h = await harness(mode);
    h.server.connect.mockRejectedValue(new DOMException('Refused.', 'SecurityError'));
    h.drop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
  });
});

// The merge with the visibility change (the loop resumes when the page is visible again): a refusal still ends the loop, and the
// page's return does not restart it. Only the page's own connect() does.
describe.each(['raw', 'wrapper'] as const)('%s auto-reconnect: the page\'s return after a refusal', (mode) => {
  let visibility: DocumentVisibilityState = 'visible';
  const page = (next: DocumentVisibilityState) => {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  afterEach(() => { Reflect.deleteProperty(document, 'visibilityState'); });

  it('starts no attempt when the page becomes visible after a refused attempt', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    vi.useFakeTimers();
    const h = await harness(mode);
    h.server.connect.mockRejectedValue(refusal());
    page('hidden');
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);

    page('visible');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
  });

  it('ends on a refusal that lands after the page returned, with no retry at once', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    vi.useFakeTimers();
    const h = await harness(mode);
    let reject: (error: unknown) => void = () => {};
    h.server.connect.mockImplementationOnce(() => new Promise((_, no) => { reject = no; }));
    h.server.connect.mockRejectedValue(refusal());
    page('hidden');
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);

    page('visible');
    reject(refusal());
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
  });
});

describe('BeacioDevice reports the stop through its error listener', () => {
  it('emits one PERMISSION_DENIED for device.auto-reconnect', async () => {
    vi.useFakeTimers();
    const h = await harness('wrapper');
    const errors = vi.fn();
    (h.device as BeacioDevice).addErrorListener(errors);
    h.server.connect.mockRejectedValue(refusal());
    h.drop();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(errors).toHaveBeenCalledOnce();
    const [error, context] = errors.mock.calls[0];
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(context).toEqual({ operation: 'device.auto-reconnect' });
  });
});
