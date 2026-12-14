import { afterEach, describe, expect, it, vi } from 'vitest';
import { BeacioDevice } from '../src/device';
import { BeacioError } from '../src/errors';
import { withAutoReconnect } from '../src/auto-reconnect';
import { parseReconnectOptions } from '../src/reconnect-options';
import type { AutoReconnectOptions } from '../src/types';

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'beacioAutoReconnect');
  vi.restoreAllMocks();
});

// A refused configuration fails the row ('throw', the default) or is recorded ('record'): the wrapper's
// rejection, or 'unsupervised' when withAutoReconnect hands back the raw API. After a recorded wrapper
// refusal, a plain connect gives the drop a link to break. While capacity.full is set, the wrapper's
// beforeConnect hook throws CONNECTION_LIMIT_REACHED, as Beacio's capacity check (beacio.ts
// assertConnectionCapacity) does.
async function harness(mode: 'raw' | 'wrapper', options: AutoReconnectOptions = {}, onRefusal: 'throw' | 'record' = 'throw') {
  const server = {
    connected: false,
    connect: vi.fn(async () => { server.connected = true; return server; }),
    disconnect: vi.fn(() => { server.connected = false; }),
  };
  const raw = Object.assign(new EventTarget(), { id: 'test', name: 'test', gatt: server });
  const api = { requestDevice: vi.fn(async () => raw as unknown as BluetoothDevice) };
  const capacity = { full: false };
  Reflect.set(window, 'beacioAutoReconnect', options);
  let refusal: unknown = null;
  let device: BeacioDevice | BluetoothDevice;
  if (mode === 'wrapper') {
    const wrapper = new BeacioDevice(raw as unknown as BluetoothDevice, {
      beforeConnect: () => { if (capacity.full) {throw new BeacioError('CONNECTION_LIMIT_REACHED', 'Connection limit reached');} },
    });
    device = wrapper;
    try {
      await wrapper.connect({ autoReconnect: options });
    } catch (error) {
      if (onRefusal === 'throw') {throw error;}
      refusal = error;
      await wrapper.connect();
    }
  } else {
    const supervised = withAutoReconnect(api) as typeof api;
    if (supervised === api) {
      if (onRefusal === 'throw') {throw new Error('withAutoReconnect refused the configuration');}
      refusal = 'unsupervised';
    }
    device = await supervised.requestDevice();
    await device.gatt!.connect();
  }
  server.connect.mockRejectedValue(new Error('offline'));
  return {
    server,
    raw,
    capacity,
    refusal,
    wrapper: () => {
      if (!(device instanceof BeacioDevice)) {throw new TypeError('raw harness has no BeacioDevice');}
      return device;
    },
    succeedOnce: () => server.connect.mockImplementationOnce(async () => { server.connected = true; return server; }),
    drop: () => { server.connected = false; raw.dispatchEvent(new Event('gattserverdisconnected')); },
    disconnect: () => device instanceof BeacioDevice ? device.disconnect() : device.gatt!.disconnect(),
  };
}

describe.each(['raw', 'wrapper'] as const)('%s reconnect configuration boundary', (mode) => {
  it('snapshots finite attempts and preserves fractional backoff and the initial delay above the cap', async () => {
    vi.useFakeTimers();
    const options = { maxAttempts: 3, initialDelayMs: 4, maxDelayMs: 3, backoffMultiplier: 0.5 };
    const h = await harness(mode, options);
    options.maxAttempts = 0;
    options.initialDelayMs = 100;
    h.drop();
    await vi.advanceTimersByTimeAsync(3);
    expect(h.server.connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2);
    expect(h.server.connect).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.server.connect).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.server.connect).toHaveBeenCalledTimes(4);
  });

  it('uses the documented default delays and supports unlimited attempts', async () => {
    vi.useFakeTimers();
    const h = await harness(mode);
    h.drop();
    for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      const count = h.server.connect.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(h.server.connect).toHaveBeenCalledTimes(count);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.server.connect).toHaveBeenCalledTimes(count + 1);
    }
    h.disconnect();
  });

  // nextDelay compares the current delay with maxDelayMs / multiplier before it multiplies. The rounding row
  // tells that order from the base's Math.min(delay * multiplier, maxDelayMs): (10 / 8.78) * 8.78 rounds to
  // 9.999999999999998, which setTimeout's WebIDL long conversion (and the fake timers' parseInt) runs at 9 ms,
  // one short of maxDelayMs. The overflow row passes under either order (min(Infinity, 9) is 9).
  it.each([
    { knobs: 'rounding', options: { initialDelayMs: 10 / 8.78, maxDelayMs: 10, backoffMultiplier: 8.78 }, delays: [1, 10, 10] },
    { knobs: 'overflow', options: { initialDelayMs: 2, maxDelayMs: 9, backoffMultiplier: Number.MAX_VALUE }, delays: [2, 9, 9] },
  ])('waits exactly maxDelayMs once the product reaches it ($knobs), and disconnect clears the pending timer', async ({ options, delays }) => {
    vi.useFakeTimers();
    const h = await harness(mode, options);
    h.drop();
    for (const delay of delays) {
      const count = h.server.connect.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(h.server.connect).toHaveBeenCalledTimes(count);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.server.connect).toHaveBeenCalledTimes(count + 1);
    }
    // The next wait is pending when the app disconnects.
    expect(vi.getTimerCount()).toBe(1);
    h.disconnect();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.server.connect).toHaveBeenCalledTimes(delays.length + 1);
  });

  // Before the parser, these knobs gave delays above setTimeout's 2^31-1 ms range: Infinity, or 2^32 and
  // then 2^40, on every wait after the first; 2^31 on the first wait. A browser's WebIDL long conversion
  // turns Infinity, 2^32 and 2^40 into 0 and wraps 2^31 to -2^31, which HTML clamps to 0 (see
  // operation-timeout.test.ts); the fake timers run Infinity after 0-1 ms and the others after 1 ms. Each
  // such wait retried at once. The parser refuses a delay above that range; these rows check the refusal
  // end to end.
  it.each([
    { knobs: 'maxDelayMs Infinity, multiplier MAX_VALUE', options: { initialDelayMs: 2, maxDelayMs: Infinity, backoffMultiplier: Number.MAX_VALUE } },
    { knobs: 'maxDelayMs 2^40, multiplier 2^31', options: { initialDelayMs: 2, maxDelayMs: 2 ** 40, backoffMultiplier: 2 ** 31 } },
    { knobs: 'initialDelayMs 2^31', options: { initialDelayMs: 2 ** 31 } },
  ])('refuses a delay above the timer range and runs no loop on a drop: $knobs', async ({ options }) => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const h = await harness(mode, options, 'record');
    h.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.server.connect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect({ refusal: h.refusal, warnings: warn.mock.calls.length }).toMatchObject(mode === 'wrapper'
      ? { refusal: { code: 'INVALID_PARAMETER' }, warnings: 0 }
      : { refusal: 'unsupervised', warnings: 1 });
  });

  it('supports zero attempts, zero/fractional delays and multiplier, and delays of 0x7fffffff ms', async () => {
    vi.useFakeTimers();
    // The harness fails the row if the parser refuses the inclusive upper bound.
    await harness(mode, { maxAttempts: 0, initialDelayMs: 0x7f_ff_ff_ff, maxDelayMs: 0x7f_ff_ff_ff });
    const h = await harness(mode, { maxAttempts: 0, initialDelayMs: 0, backoffMultiplier: 0 });
    h.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(h.server.connect).toHaveBeenCalledTimes(1);
    const fractional = await harness(mode, { maxAttempts: 1, initialDelayMs: 0.5, maxDelayMs: 0.5 });
    fractional.drop();
    await vi.advanceTimersByTimeAsync(1);
    expect(fractional.server.connect).toHaveBeenCalledTimes(2);
  });
});

describe('wrapper exhaustion error', () => {
  it('emits one CONNECTION_TIMEOUT after the last finite attempt and leaves no timer', async () => {
    vi.useFakeTimers();
    const h = await harness('wrapper', { maxAttempts: 3, initialDelayMs: 1, maxDelayMs: 1 });
    const errors = vi.fn();
    h.wrapper().addErrorListener(errors);
    h.drop();
    await vi.advanceTimersByTimeAsync(3);
    expect(h.server.connect).toHaveBeenCalledTimes(4);
    expect(errors).toHaveBeenCalledOnce();
    const [error, context] = errors.mock.calls[0];
    expect(error).toBeInstanceOf(BeacioError);
    expect(error).toMatchObject({ code: 'CONNECTION_TIMEOUT', message: 'Auto-reconnect failed after 3 attempts' });
    expect(context).toEqual({ operation: 'device.auto-reconnect' });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(errors).toHaveBeenCalledOnce();
  });

  it.each(['disconnect', 'reconfigure'] as const)('emits none once %s has stopped the loop', async (stop) => {
    vi.useFakeTimers();
    const h = await harness('wrapper', { maxAttempts: 3, initialDelayMs: 5, maxDelayMs: 5 });
    const device = h.wrapper();
    const errors = vi.fn();
    device.addErrorListener(errors);
    h.drop();
    await vi.advanceTimersByTimeAsync(7);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    if (stop === 'disconnect') {device.disconnect();}
    else {await device.connect({ autoReconnect: { maxAttempts: 1 } }).catch(() => {});}
    await vi.advanceTimersByTimeAsync(100);
    expect(errors).not.toHaveBeenCalled();
  });

  // The first expect pins each entry's attempts kind. No maxAttempts gives unlimited attempts, the kind that
  // autoReconnect true resolves to (connect() parses true as {}); the 1 ms delays differ from true's defaults.
  it.each([
    { attempts: 'finite', options: { maxAttempts: 3, initialDelayMs: 1, maxDelayMs: 1 } },
    { attempts: 'unlimited', options: { initialDelayMs: 1, maxDelayMs: 1 } },
  ])('emits none after a recovery ($attempts attempts)', async ({ attempts, options }) => {
    expect(parseReconnectOptions(options).attempts.kind).toBe(attempts);
    vi.useFakeTimers();
    const h = await harness('wrapper', options);
    const errors = vi.fn();
    h.wrapper().addErrorListener(errors);
    h.drop();
    h.succeedOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    expect(h.wrapper().connected).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(errors).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Contract (BeacioDeviceConnectionApi.connect JSDoc in src/device-connection-api.ts, types.ts ConnectOptions): auto-reconnect
// stops when connect({ autoReconnect }) is called again while disconnected and replaces the config.
describe('wrapper connect({ autoReconnect }) while a reconnect loop runs', () => {
  async function liveLoop() {
    vi.useFakeTimers();
    const h = await harness('wrapper', { initialDelayMs: 5, maxDelayMs: 5 });
    h.drop();
    await vi.advanceTimersByTimeAsync(7);
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    return h;
  }

  // The connect({ autoReconnect }) fails at the harness's beforeConnect hook (capacity.full), at a null raw.gatt, or
  // at gatt.connect(). After it, a plain connect (no options) and a drop show which config is in force: the row
  // expects the 1 ms loop for { initialDelayMs: 1 } and no loop for false, not the 5 ms loop from before.
  it.each((['beforeConnect', 'raw.gatt null', 'gatt.connect()'] as const).flatMap((at) =>
    ([{ initialDelayMs: 1 }, false] as const).map((autoReconnect) => ({ at, autoReconnect }))),
  )('a connect with $autoReconnect failed at $at aborts the loop, starts none, and sets the config the next drop uses', async ({ at, autoReconnect }) => {
    const h = await liveLoop();
    const server = h.server as typeof h.raw.gatt;
    const refuse = (on: boolean) => {
      h.capacity.full = on && at === 'beforeConnect';
      if (on && at === 'raw.gatt null') {
        (h.raw as { gatt: typeof h.raw.gatt | null }).gatt = null;
      } else {
        h.raw.gatt = server;
      }
    };
    refuse(true);
    const code = at === 'beforeConnect' ? 'CONNECTION_LIMIT_REACHED' : 'GATT_OPERATION_FAILED';
    await expect(h.wrapper().connect({ autoReconnect })).rejects.toMatchObject({ code });
    const calls = at === 'gatt.connect()' ? 3 : 2;
    expect(h.server.connect).toHaveBeenCalledTimes(calls);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(calls);
    refuse(false);
    h.succeedOnce();
    await h.wrapper().connect();
    expect(h.server.connect).toHaveBeenCalledTimes(calls + 1);
    h.drop();
    const next = autoReconnect === false ? { wait: 1000, calls: calls + 1, timers: 0 } : { wait: 1, calls: calls + 2, timers: 1 };
    await vi.advanceTimersByTimeAsync(next.wait);
    expect(h.server.connect).toHaveBeenCalledTimes(next.calls);
    expect(vi.getTimerCount()).toBe(next.timers);
    h.disconnect();
  });

  // A drop while gatt.connect() is pending shows which config is in force before gatt.connect() settles: the row
  // expects the 1 ms loop for { initialDelayMs: 1 } and no loop for false, not the 5 ms loop from before, both while
  // that gatt.connect() is pending and after it rejects.
  it.each([{ initialDelayMs: 1 }, false] as const)('a drop while a failing connect with %j is pending uses the config that connect set', async (autoReconnect) => {
    const h = await liveLoop();
    let fail: () => void = () => {};
    h.server.connect.mockImplementationOnce(() => new Promise<typeof h.server>((_resolve, reject) => {
      fail = () => { reject(new Error('offline')); };
    }));
    const pending = h.wrapper().connect({ autoReconnect });
    h.drop();
    const next = autoReconnect === false ? { wait: 1000, calls: 3, timers: 0 } : { wait: 1, calls: 4, timers: 1 };
    await vi.advanceTimersByTimeAsync(next.wait);
    expect(h.server.connect).toHaveBeenCalledTimes(next.calls);
    expect(vi.getTimerCount()).toBe(next.timers);
    fail();
    await expect(pending).rejects.toMatchObject({ code: 'GATT_OPERATION_FAILED' });
    expect(h.server.connect).toHaveBeenCalledTimes(next.calls);
    expect(vi.getTimerCount()).toBe(next.timers);
    h.disconnect();
  });

  // Docs (#connect): auto-reconnect stops when disconnect() is called, and disconnect() aborts a pending connect.
  // Here disconnect() runs while a connect({ autoReconnect }) is pending; whether its raw gatt.connect() then
  // resolves or rejects, the row expects the connect to reject with an AbortError DOMException, and no loop on the
  // next drop after a later plain connect.
  it.each(['resolves', 'rejects'] as const)('disconnect() during a pending connect({ autoReconnect }) whose raw connect %s rejects it with AbortError and leaves the next drop without a loop', async (outcome) => {
    const h = await liveLoop();
    let settle: () => void = () => {};
    h.server.connect.mockImplementationOnce(() => new Promise<typeof h.server>((resolve, reject) => {
      settle = outcome === 'resolves'
        ? () => { h.server.connected = true; resolve(h.server); }
        : () => { reject(new Error('offline')); };
    }));
    const pending = h.wrapper().connect({ autoReconnect: { initialDelayMs: 1 } });
    h.wrapper().disconnect();
    settle();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.server.connect).toHaveBeenCalledTimes(3);
    h.succeedOnce();
    await h.wrapper().connect();
    expect(h.server.connect).toHaveBeenCalledTimes(4);
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a successful connect replaces the config the next drop uses', async () => {
    const h = await liveLoop();
    h.succeedOnce();
    await h.wrapper().connect({ autoReconnect: { initialDelayMs: 2, maxDelayMs: 2 } });
    expect(vi.getTimerCount()).toBe(0);
    h.drop();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.server.connect).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.server.connect).toHaveBeenCalledTimes(4);
    h.disconnect();
  });

  it('a successful connect with false leaves later drops without a loop', async () => {
    const h = await liveLoop();
    h.succeedOnce();
    await h.wrapper().connect({ autoReconnect: false });
    expect(vi.getTimerCount()).toBe(0);
    h.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.server.connect).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('invalid options reject before connecting and leave the running loop in place', async () => {
    const h = await liveLoop();
    await expect(h.wrapper().connect({ autoReconnect: { maxAttempts: -1 } })).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
    expect(h.server.connect).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(3);
    expect(h.server.connect).toHaveBeenCalledTimes(3);
    h.disconnect();
  });
});

it.each([
  { maxAttempts: -1 }, { maxAttempts: 0.5 }, { maxAttempts: Number.NaN },
  { maxAttempts: Number.MAX_SAFE_INTEGER + 1 }, { initialDelayMs: Infinity },
  { initialDelayMs: -1 }, { maxDelayMs: -1 }, { maxDelayMs: 0x80_00_00_00 }, { backoffMultiplier: Number.NaN },
  { backoffMultiplier: -1 }, { backoffMultiplier: Infinity },
])('rejects invalid wrapper configuration before connecting: %o', async (options) => {
  const connect = vi.fn();
  const raw = Object.assign(new EventTarget(), { id: 'test', gatt: { connect } });
  const device = new BeacioDevice(raw as unknown as BluetoothDevice);
  await expect(device.connect({ autoReconnect: options })).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
  expect(connect).not.toHaveBeenCalled();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const api = { requestDevice: vi.fn() };
  Reflect.set(window, 'beacioAutoReconnect', options);
  expect(withAutoReconnect(api)).toBe(api);
  expect(warn).toHaveBeenCalledOnce();
});

it('reports invalid auto configuration without throwing during installation, and bypasses disabled knobs', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const api = { requestDevice: vi.fn() };
  Reflect.set(window, 'beacioAutoReconnect', { initialDelayMs: Number.NaN });
  expect(withAutoReconnect(api)).toBe(api);
  expect(warn).toHaveBeenCalledTimes(1);
  Reflect.set(window, 'beacioAutoReconnect', { enabled: false, initialDelayMs: Number.NaN });
  expect(withAutoReconnect(api)).toBe(api);
  expect(warn).toHaveBeenCalledTimes(1);
});
