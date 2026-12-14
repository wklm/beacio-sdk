import { afterEach, expect, expectTypeOf, it, vi } from 'vitest';
import { parseTimeoutMs, withOptionalTimeout } from '../src/operation-timeout';
import { createConnectedDevice } from './__testsupport__/device-fixture';

afterEach(() => vi.useRealTimers());

it('carries the parsed timeout proof to the scheduler', () => {
  type Parsed = NonNullable<ReturnType<typeof parseTimeoutMs>>;
  expectTypeOf<number extends Parsed ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<Parameters<typeof withOptionalTimeout>[1]>().toEqualTypeOf<Parsed | undefined>();
});

// setTimeout converts its delay with WebIDL `long` (ToInt32): 2^31 wraps to a negative delay,
// which HTML clamps to 0, so a timeout above 0x7fffffff (2^31-1) can fire at once.
it.each([0, -1, Number.NaN, Infinity, -Infinity, 0x80_00_00_00, 3_000_000_000, 2 ** 32 + 1000, Number.MAX_VALUE])(
  'rejects %s before beginning a read or write',
  async (timeoutMs) => {
    const h = createConnectedDevice();
    await h.device.connect();
    await expect(h.device.read('heart_rate', 'heart_rate_measurement', { timeoutMs })).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
    await expect(h.device.write('heart_rate', 'heart_rate_measurement', new Uint8Array(), { timeoutMs })).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
    expect(h.characteristic.readValue).not.toHaveBeenCalled();
    expect(h.writeValueWithResponse).not.toHaveBeenCalled();
  },
);

it('rejects a timeout of 2^31 ms instead of timing the read out at once', async () => {
  const h = createConnectedDevice();
  await h.device.connect();
  h.characteristic.readValue.mockImplementation(() => new Promise<never>(() => {}));
  vi.useFakeTimers();
  const outcome = h.device.read('heart_rate', 'heart_rate_measurement', { timeoutMs: 2 ** 31 }).then(
    () => 'resolved',
    (error: unknown) => error,
  );
  await vi.advanceTimersByTimeAsync(1);
  await expect(outcome).resolves.toMatchObject({ code: 'INVALID_PARAMETER' });
  expect(h.characteristic.readValue).not.toHaveBeenCalled();
});

it('names the 0x7fffffff bound when it rejects a timeout', () => {
  expect(() => parseTimeoutMs(0x80_00_00_00)).toThrow(
    'Invalid timeoutMs: 2147483648. Must be a positive number of at most 2147483647 ms.',
  );
});

it('preserves fractional durations up to 0x7fffffff and parses independently on each call', async () => {
  expect(parseTimeoutMs(0.5)).toBe(0.5);
  expect(parseTimeoutMs(0x7f_ff_ff_ff)).toBe(0x7f_ff_ff_ff);
  const h = createConnectedDevice();
  h.characteristic.value = new DataView(new ArrayBuffer(1));
  await h.device.connect();
  const options = { timeoutMs: 0.5 };
  await h.device.read('heart_rate', 'heart_rate_measurement', options);
  await h.device.write('heart_rate', 'heart_rate_measurement', new Uint8Array(), options);
  options.timeoutMs = Number.NaN;
  await expect(h.device.read('heart_rate', 'heart_rate_measurement', options)).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
  await expect(h.device.write('heart_rate', 'heart_rate_measurement', new Uint8Array(), options)).rejects.toMatchObject({ code: 'INVALID_PARAMETER' });
  expect(h.characteristic.readValue).toHaveBeenCalledTimes(1);
  expect(h.writeValueWithResponse).toHaveBeenCalledTimes(1);
});

it('schedules the 0x7fffffff boundary at its full delay', async () => {
  vi.useFakeTimers();
  let settled: unknown = 'pending';
  void withOptionalTimeout(new Promise<never>(() => {}), parseTimeoutMs(0x7f_ff_ff_ff), 'late').then(
    () => { settled = 'resolved'; },
    (error: unknown) => { settled = error; },
  );
  await vi.advanceTimersByTimeAsync(0x7f_ff_ff_ff - 1);
  expect(settled).toBe('pending');
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toMatchObject({ code: 'TIMEOUT', message: 'late' });
});

it('clears the fractional timeout after an operation settles', async () => {
  vi.useFakeTimers();
  await expect(withOptionalTimeout(Promise.resolve('ok'), parseTimeoutMs(0.5), 'late')).resolves.toBe('ok');
  expect(vi.getTimerCount()).toBe(0);
});
