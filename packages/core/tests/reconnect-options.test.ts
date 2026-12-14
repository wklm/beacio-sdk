import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { parseReconnectOptions, runReconnect } from '../src/reconnect-options';
import type { ResolvedReconnectOptions } from '../src/reconnect-options';
import { refusesReconnect } from '../src/errors';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The brands are module-private; these indexed types reach them through runReconnect's parameter.
type Options = Parameters<typeof runReconnect>[0];
type Retry = Extract<Options['attempts'], { kind: 'finite' }>['count'];
type Delay = Options['initialDelayMs'];
type Factor = Options['backoffMultiplier'];

// tsc -p packages/core/tests/tsconfig.json (part of npm run typecheck) checks these rows; Vitest does not type-check.
// Each @ts-expect-error row changes one field of a parsed snapshot, so its one expected error is TS2322 on that
// field. What tsc gives: a plain number, or a value of another of these brands, is not assignable (TS2322).
// What it does not give: an `as` cast to an indexed brand type still compiles, and no lint rule names these brands.
it('rejects a plain number or another brand in each branded field of the reconnect snapshot (TS2322)', () => {
  expectTypeOf<Options>().toEqualTypeOf<ResolvedReconnectOptions>();
  expectTypeOf(parseReconnectOptions).returns.toEqualTypeOf<Options>();
  expectTypeOf<number extends Retry ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<number extends Delay ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<number extends Factor ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<Retry extends Delay | Factor ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<Delay extends Retry | Factor ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<Factor extends Retry | Delay ? true : false>().toEqualTypeOf<false>();

  const parsed = parseReconnectOptions({ maxAttempts: 3 });
  void [
    // @ts-expect-error -- initialDelayMs: a plain number is not assignable to TimerDelay (TS2322)
    { ...parsed, initialDelayMs: 1 } satisfies Options,
    // @ts-expect-error -- maxDelayMs: a plain number is not assignable to TimerDelay (TS2322)
    { ...parsed, maxDelayMs: 30_000 } satisfies Options,
    // @ts-expect-error -- backoffMultiplier: a plain number is not assignable to Multiplier (TS2322)
    { ...parsed, backoffMultiplier: 2 } satisfies Options,
    // @ts-expect-error -- attempts.count: a plain number is not assignable to RetryCount (TS2322)
    { ...parsed, attempts: { kind: 'finite', count: 3 } } satisfies Options,
    // @ts-expect-error -- backoffMultiplier from initialDelayMs: TimerDelay is not assignable to Multiplier (TS2322)
    { ...parsed, backoffMultiplier: parsed.initialDelayMs } satisfies Options,
  ];
});

function spiedSignal() {
  const controller = new AbortController();
  const add = vi.spyOn(controller.signal, 'addEventListener');
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  return { controller, add, remove };
}

describe('runReconnect timer and listener clean-up', () => {
  it('clears the pending timer and its abort listener when aborted mid-wait', async () => {
    vi.useFakeTimers();
    const { controller, add, remove } = spiedSignal();
    const connect = vi.fn(async () => {});
    const run = runReconnect(parseReconnectOptions({ initialDelayMs: 50 }), controller.signal, connect, refusesReconnect);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await expect(run).resolves.toEqual({ kind: 'cancelled' });
    expect(vi.getTimerCount()).toBe(0);
    expect(connect).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('removes the abort listener after every completed wait', async () => {
    vi.useFakeTimers();
    const { controller, add, remove } = spiedSignal();
    const connect = vi.fn(async () => {})
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    const run = runReconnect(parseReconnectOptions({ initialDelayMs: 1, maxDelayMs: 1 }), controller.signal, connect, refusesReconnect);
    await vi.advanceTimersByTimeAsync(3);
    await expect(run).resolves.toEqual({ kind: 'recovered' });
    expect(connect).toHaveBeenCalledTimes(3);
    expect(add).toHaveBeenCalledTimes(3);
    expect(remove).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('returns false after the last finite attempt with no timer or listener left', async () => {
    vi.useFakeTimers();
    const { controller, add, remove } = spiedSignal();
    const connect = vi.fn(async () => { throw new Error('offline'); });
    const run = runReconnect(parseReconnectOptions({ maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 1 }), controller.signal, connect, refusesReconnect);
    await vi.advanceTimersByTimeAsync(5);
    await expect(run).resolves.toEqual({ kind: 'exhausted' });
    expect(connect).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts no timer when the signal is already aborted', async () => {
    vi.useFakeTimers();
    const { controller, add } = spiedSignal();
    controller.abort();
    const connect = vi.fn(async () => {});
    await expect(runReconnect(parseReconnectOptions(), controller.signal, connect, refusesReconnect)).resolves.toEqual({ kind: 'cancelled' });
    expect(vi.getTimerCount()).toBe(0);
    expect(add).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
});
