// Unit U1 (DESIGN §f.3 rows E1-E4). Decision D6: the retry loop `withRetryUntil` (behind
// `device.connectWithRetry()`) rethrows an AbortError unchanged after one call to `fn` (row E1).
// Decision D7: `isAbortError` is the public predicate for one (row E3). An AbortSignal ends the
// loop (row E2).
//
// The expectTypeOf rows are checked by `tsc -p tests/tsconfig.json` (this package's `typecheck`
// script), not by vitest: vitest.config.mts does not turn on vitest's typecheck mode, so at run
// time they are no-ops. The `@ts-expect-error` lines in the E3 negative-fixture row are what that
// tsc run must reject.
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { BeacioError, isAbortError, withRetryUntil } from '../src/errors';
import type { RetryOptions } from '../src/errors';

const NO_DELAY: RetryOptions = { maxAttempts: 3, delayMs: 0, backoffMultiplier: 1 };
const NO_REJECTION = Symbol('no rejection');

/** The rejection value, or NO_REJECTION when the promise resolves. */
const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => NO_REJECTION,
    (error: unknown) => error,
  );

afterEach(() => vi.useRealTimers());

/** withRetryUntil on a signal that never aborts. */
const retry = <T>(fn: (attempt: number) => Promise<T>, options: RetryOptions): Promise<T> =>
  withRetryUntil(fn, options, new AbortController().signal);

describe('E1: withRetryUntil rethrows an AbortError unchanged', () => {
  it('calls fn once and rejects with the same DOMException', async () => {
    const abort = new DOMException('x', 'AbortError');
    const fn = vi.fn(async (): Promise<never> => {
      throw abort;
    });
    const rejection = await rejectionOf(retry(fn, NO_DELAY));
    expect.soft(fn).toHaveBeenCalledTimes(1);
    expect.soft(rejection).toBe(abort);
  });
});

describe('E2: withRetryUntil ends when its signal aborts', () => {
  it('an abort during a backoff wait rejects with the reason, starts no attempt and leaves no timer', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const reason = new DOMException('The GATT connect attempt was cancelled.', 'AbortError');
    const fn = vi.fn(async (): Promise<never> => {
      throw new BeacioError('TIMEOUT');
    });
    const options: RetryOptions = { maxAttempts: 3, delayMs: 500, backoffMultiplier: 1 };
    const settled = rejectionOf(withRetryUntil(fn, options, controller.signal));
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    // Advancing fake time by 0 ms flushes pending microtasks and fires no 500 ms timer, so a backoff
    // wait that the signal does not end fails at the timer count instead of hanging on `settled`.
    controller.abort(reason);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await settled).toBe(reason);
  });
});

describe('E3: isAbortError', () => {
  it.each<{ label: string; make: () => unknown; expected: boolean }>([
    { label: 'a DOMException named AbortError', make: () => new DOMException('', 'AbortError'), expected: true },
    // A DOMException from another realm. In this package's vitest environment (jsdom with pool
    // vmThreads, vitest.config.mts), vitest's jsdom VM setup sets the window's AbortController and
    // AbortSignal to Node's and keeps jsdom's DOMException. So this reason is Node's DOMException:
    // its toString tag is [object DOMException], and `instanceof DOMException` is false for it.
    { label: 'AbortSignal.abort().reason', make: (): unknown => AbortSignal.abort().reason, expected: true },
    { label: 'a BeacioError', make: () => new BeacioError('GATT_OPERATION_FAILED'), expected: false },
    {
      label: 'an Error named AbortError',
      make: () => Object.assign(new Error('x'), { name: 'AbortError' }),
      expected: false,
    },
    { label: 'a DOMException named NetworkError', make: () => new DOMException('', 'NetworkError'), expected: false },
    { label: 'null', make: () => null, expected: false },
    { label: 'a string', make: () => 'AbortError', expected: false },
  ])('is $expected for $label', ({ make, expected }) => {
    expect(isAbortError(make())).toBe(expected);
  });

  it('narrows unknown to DOMException (type rows: tsc -p tests/tsconfig.json)', () => {
    expectTypeOf(isAbortError).guards.toEqualTypeOf<DOMException>();
    const value: unknown = new DOMException('', 'AbortError');
    if (isAbortError(value)) {
      expectTypeOf(value).toEqualTypeOf<DOMException>();
      expect(value.name).toBe('AbortError');
    } else {
      expect.unreachable('isAbortError(new DOMException("", "AbortError")) was false');
    }
  });

  it('negative fixtures: the same type rows reject a check that is not a DOMException guard', () => {
    // @ts-expect-error -- a check typed `boolean` has no type predicate, so `.guards` is `never`.
    expectTypeOf<(error: unknown) => boolean>().guards.toEqualTypeOf<DOMException>();
    // @ts-expect-error -- a guard to `Error` is not a guard to `DOMException`.
    expectTypeOf<(error: unknown) => error is Error>().guards.toEqualTypeOf<DOMException>();
    const notAGuard = (error: unknown): boolean => error !== null;
    const value: unknown = new DOMException('', 'AbortError');
    if (notAGuard(value)) {
      // @ts-expect-error -- `value` stays `unknown` after a check typed `boolean`.
      expectTypeOf(value).toEqualTypeOf<DOMException>();
    }
  });
});

describe('E4 (guard): retriable failures retry as before', () => {
  it('a retriable BeacioError is retried until an attempt succeeds', async () => {
    const fn = vi.fn(async (attempt: number): Promise<string> => {
      if (attempt < 3) {throw new BeacioError('TIMEOUT');}
      return 'ok';
    });
    await expect(retry(fn, NO_DELAY)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('a retriable BeacioError on every attempt rejects with the last one after maxAttempts', async () => {
    const thrown: Array<BeacioError> = [];
    const fn = vi.fn(async (): Promise<never> => {
      const error = new BeacioError('GATT_OPERATION_FAILED');
      thrown.push(error);
      throw error;
    });
    const rejection = await rejectionOf(retry(fn, NO_DELAY));
    expect(fn).toHaveBeenCalledTimes(3);
    expect(rejection).toBe(thrown[2]);
  });

  it('a NetworkError DOMException is retried after its 1000 ms hint and rejects as DEVICE_DISCONNECTED', async () => {
    vi.useFakeTimers();
    const fn = vi.fn(async (): Promise<never> => {
      throw new DOMException('lost', 'NetworkError');
    });
    const settled = rejectionOf(retry(fn, { maxAttempts: 2, delayMs: 0, backoffMultiplier: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const rejection = await settled;
    expect(fn).toHaveBeenCalledTimes(2);
    expect(rejection).toBeInstanceOf(BeacioError);
    expect(rejection).toMatchObject({ code: 'DEVICE_DISCONNECTED', retryAfterMs: 1000 });
  });
});
