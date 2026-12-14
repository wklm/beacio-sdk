import { describe, expect, expectTypeOf, it } from 'vitest';
import { afterAttempt, afterWait, parseReconnectOptions, startReconnect } from '../src/reconnect-options';
import type { ReconnectState } from '../src/reconnect-options';

// E-7: the reconnect loop as a closed state machine. runReconnect only interprets these states;
// every decision is one of the transitions below.

type Waiting = Extract<ReconnectState, { kind: 'waiting' }>;
type Attempting = Extract<ReconnectState, { kind: 'attempting' }>;
type Ended = Extract<ReconnectState, { kind: 'ended' }>;
type Refused = Extract<ReconnectState, { kind: 'refused' }>;
// The brand is module-private; this indexed type reaches it through the state.
type AttemptsLeft = Extract<Waiting['budget'], { kind: 'finite' }>['left'];

const finite = parseReconnectOptions({ maxAttempts: 2, initialDelayMs: 100, maxDelayMs: 1000 });
const unlimited = parseReconnectOptions({ initialDelayMs: 100, maxDelayMs: 1000 });

function waiting(state: ReconnectState): Waiting {
  if (state.kind !== 'waiting') {throw new Error(`expected waiting, got ${state.kind}`);}
  return state;
}

function attempting(state: ReconnectState): Attempting {
  if (state.kind !== 'attempting') {throw new Error(`expected attempting, got ${state.kind}`);}
  return state;
}

describe('reconnect loop transitions', () => {
  it('starts waiting the initial delay with the whole budget, or ends at once with no attempt allowed', () => {
    expect(startReconnect(finite)).toEqual({ kind: 'waiting', delayMs: 100, budget: { kind: 'finite', left: 2 } });
    expect(startReconnect(unlimited)).toEqual({ kind: 'waiting', delayMs: 100, budget: { kind: 'unlimited' } });
    expect(startReconnect(parseReconnectOptions({ maxAttempts: 0 }))).toEqual({ kind: 'ended', recovered: false });
  });

  it('attempts when the delay passes (next wait backed off), at once when the page is shown (next wait initial), never once aborted', () => {
    const first = waiting(startReconnect(finite));
    expect(afterWait(first, 'elapsed', finite)).toEqual({ kind: 'attempting', nextDelayMs: 200, budget: first.budget });
    const later = waiting(afterAttempt(attempting(afterWait(first, 'elapsed', finite)), 'failed', finite));
    expect(later.delayMs).toBe(200);
    expect(afterWait(later, 'shown', finite)).toEqual({ kind: 'attempting', nextDelayMs: 100, budget: later.budget });
    expect(afterWait(later, 'aborted', finite)).toEqual({ kind: 'ended', recovered: false });
  });

  it('ends recovered on a connect, waits after a failure, retries at once after a resumed attempt, and stops when the budget is spent', () => {
    const run = attempting(afterWait(waiting(startReconnect(finite)), 'elapsed', finite));
    expect(afterAttempt(run, 'connected', finite)).toEqual({ kind: 'ended', recovered: true });
    expect(afterAttempt(run, 'aborted', finite)).toEqual({ kind: 'ended', recovered: false });
    expect(afterAttempt(run, 'failed', finite)).toEqual({ kind: 'waiting', delayMs: 200, budget: { kind: 'finite', left: 1 } });
    const resumed = attempting(afterAttempt(run, 'resumed', finite));
    expect(resumed).toEqual({ kind: 'attempting', nextDelayMs: 100, budget: { kind: 'finite', left: 1 } });
    expect(afterAttempt(resumed, 'failed', finite)).toEqual({ kind: 'ended', recovered: false });
    expect(afterAttempt(resumed, 'resumed', finite)).toEqual({ kind: 'ended', recovered: false });
    const endless = attempting(afterWait(waiting(startReconnect(unlimited)), 'elapsed', unlimited));
    expect(afterAttempt(endless, 'failed', unlimited)).toEqual({ kind: 'waiting', delayMs: 200, budget: { kind: 'unlimited' } });
  });

  // A refused attempt ends the loop with its error, whatever the budget, the resume rule or the backoff.
  it('ends refused, carrying the error, on a refused attempt', () => {
    const error = new DOMException('refused', 'SecurityError');
    const run = attempting(afterWait(waiting(startReconnect(finite)), 'elapsed', finite));
    expect(afterAttempt(run, { kind: 'refused', error }, finite)).toEqual({ kind: 'refused', error });
    const endless = attempting(afterWait(waiting(startReconnect(unlimited)), 'shown', unlimited));
    expect(afterAttempt(endless, { kind: 'refused', error }, unlimited)).toEqual({ kind: 'refused', error });
  });
});

// tsc -p packages/core/tests/tsconfig.json (part of npm run typecheck) checks the @ts-expect-error rows; Vitest
// does not type-check. tsc reports TS2578 when the line under a directive has no error, but it does not check
// which error that line has: the code in each directive is the one tsc reports there without it. What the rows
// give: a loop that is not over always has an attempt left (0, or a plain number, is not an AttemptsLeft), an
// ended loop carries no delay, only a waiting loop waits and only an attempting loop attempts, a wait cannot end
// with an attempt's result nor an attempt with a wait's, and states are readonly. What they do not give: an `as`
// cast to the indexed brand still compiles.
it('rejects a loop with no attempt left, an ended loop with a delay, and transitions from the wrong state', () => {
  expectTypeOf<number extends AttemptsLeft ? true : false>().toEqualTypeOf<false>();
  expectTypeOf(afterWait).parameter(0).toEqualTypeOf<Waiting>();
  expectTypeOf(afterAttempt).parameter(0).toEqualTypeOf<Attempting>();
  // Not called: the rows are for tsc only.
  const fixtures = (wait: Waiting, attempt: Attempting, ended: Ended, refused: Refused) => {
    void [
      // @ts-expect-error TS2322 a loop that is not over has at least one attempt left
      { kind: 'waiting', delayMs: 1, budget: { kind: 'finite', left: 0 } } satisfies ReconnectState,
      // @ts-expect-error TS2322 a plain number is not an AttemptsLeft
      { ...attempt, budget: { kind: 'finite', left: 3 } } satisfies ReconnectState,
      // @ts-expect-error TS2353 an ended loop carries no delay
      { kind: 'ended', recovered: false, delayMs: 1 } satisfies ReconnectState,
      // @ts-expect-error TS1360 a refused loop carries its error
      { kind: 'refused' } satisfies ReconnectState,
    ];
    // @ts-expect-error TS2741 only a waiting loop waits (an attempting loop has no delayMs)
    afterWait(attempt, 'elapsed', finite);
    // @ts-expect-error TS2739 an ended loop has no next step (no delayMs, no budget)
    afterWait(ended, 'shown', finite);
    // @ts-expect-error TS2345 a wait does not end with an attempt's result
    afterWait(wait, 'connected', finite);
    // @ts-expect-error TS2739 an ended loop makes no attempt (no nextDelayMs, no budget)
    afterAttempt(ended, 'failed', finite);
    // @ts-expect-error TS2345 an attempt does not end because a delay passed
    afterAttempt(attempt, 'elapsed', finite);
    // @ts-expect-error TS2739 a refused loop has no next step: it does not wait (no delayMs, no budget)
    afterWait(refused, 'shown', finite);
    // @ts-expect-error TS2739 a refused loop makes no attempt (no nextDelayMs, no budget)
    afterAttempt(refused, 'failed', finite);
    // @ts-expect-error TS2540 a state is readonly
    wait.delayMs = 0;
  };
  void fixtures;
});
