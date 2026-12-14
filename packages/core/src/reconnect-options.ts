import type { AutoReconnectOptions } from './types';

declare const retryCount: unique symbol;
declare const timerDelay: unique symbol;
declare const multiplier: unique symbol;
declare const attemptsLeft: unique symbol;
type RetryCount = number & { readonly [retryCount]: true };
type TimerDelay = number & { readonly [timerDelay]: true };
type Multiplier = number & { readonly [multiplier]: true };
/** At least one: minted only by `budgetOf`, so a loop that is not over always has an attempt left. */
type AttemptsLeft = number & { readonly [attemptsLeft]: true };

/** Internal snapshot shared by the raw supervisor and SDK device wrapper. */
export interface ResolvedReconnectOptions {
  readonly attempts: { readonly kind: 'unlimited' } | { readonly kind: 'finite'; readonly count: RetryCount };
  readonly initialDelayMs: TimerDelay;
  readonly maxDelayMs: TimerDelay;
  readonly backoffMultiplier: Multiplier;
}

/** Largest setTimeout delay (2^31-1 ms) that the WebIDL `long` conversion does not wrap. */
export const MAX_TIMER_DELAY_MS = 0x7f_ff_ff_ff;

function invalid(name: string, value: unknown): never {
  throw new TypeError(`Invalid autoReconnect.${name}: ${String(value)}.`);
}

function delay(value: number, name: string): TimerDelay {
  if (!Number.isFinite(value) || value < 0 || value > MAX_TIMER_DELAY_MS) {invalid(name, value);}
  return value as TimerDelay;
}

export function parseReconnectOptions(options: AutoReconnectOptions = {}): ResolvedReconnectOptions {
  if (typeof options !== 'object' || options === null) {invalid('options', options);}
  const maxAttempts = options.maxAttempts ?? Infinity;
  let attempts: ResolvedReconnectOptions['attempts'];
  if (maxAttempts === Infinity) {attempts = { kind: 'unlimited' };}
  else {
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 0) {invalid('maxAttempts', maxAttempts);}
    attempts = { kind: 'finite', count: maxAttempts as RetryCount };
  }
  const factor = options.backoffMultiplier ?? 2;
  if (!Number.isFinite(factor) || factor < 0) {invalid('backoffMultiplier', factor);}
  return {
    attempts,
    initialDelayMs: delay(options.initialDelayMs ?? 1000, 'initialDelayMs'),
    maxDelayMs: delay(options.maxDelayMs ?? 30_000, 'maxDelayMs'),
    backoffMultiplier: factor as Multiplier,
  };
}

/** Check the bound BEFORE multiplication; derived arithmetic has no nominal proof. */
function nextDelay(current: number, options: ResolvedReconnectOptions): number {
  const factor = options.backoffMultiplier;
  if (current === 0 || factor === 0) {return 0;}
  if (current >= options.maxDelayMs / factor) {return options.maxDelayMs;}
  return current * factor;
}

export function wait(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) {finish();}
  });
}

/**
 * How a reconnect loop ended. `refused`: an attempt was rejected as PERMISSION_DENIED (Web Bluetooth's
 * SecurityError; on beacio, the gesture refusal after the user's Stop in the app), which no retry can lift: the
 * user must connect again from a tap.
 */
export type ReconnectOutcome =
  | { readonly kind: 'recovered' }
  | { readonly kind: 'exhausted' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'refused'; readonly error: unknown };

/** The DOMException names that are Web Bluetooth's PERMISSION_DENIED (the SDK's taxonomy reads them so too). */
const REFUSING_DOM_NAMES: ReadonlySet<string> = new Set(['SecurityError', 'NotAllowedError']);

/**
 * Whether a thrown value that is not a `BeacioError` refuses a reconnect: a `DOMException` named
 * `SecurityError` or `NotAllowedError`, by its name alone, never its message. It reads the `Object.prototype.toString`
 * tag, as `isAbortError` does, so another realm's DOMException counts. The raw auto supervisor's test, and
 * `refusesReconnect`'s (errors.ts) for anything but a `BeacioError`, which it reads by its own code.
 */
export function thrownRefusesReconnect(error: unknown): boolean {
  return (
    Object.prototype.toString.call(error) === '[object DOMException]' &&
    REFUSING_DOM_NAMES.has((error as { name?: unknown }).name as string)
  );
}

// ---------------------------------------------------------------------------
// E-7: the loop as a closed state machine. iOS Safari freezes a hidden page, timers included,
// so a wait that was running when the page froze would go on after the user is back. The page's
// return ends that wait, and an attempt that spanned the suspension and failed is retried at once.
// Attempts keep their schedule while the page is hidden: a hidden desktop tab keeps reconnecting.
// ---------------------------------------------------------------------------

/** The attempts a loop that is not over may still make. */
type AttemptBudget =
  | { readonly kind: 'unlimited' }
  | { readonly kind: 'finite'; readonly left: AttemptsLeft };

/** A reconnect loop. Each state carries only what it needs; an `ended` loop has no next step. */
export type ReconnectState =
  /** Between attempts: the next one starts after `delayMs`, or at once when the page becomes visible. */
  | { readonly kind: 'waiting'; readonly delayMs: number; readonly budget: AttemptBudget }
  /** An attempt runs; `nextDelayMs` is the wait that follows if it fails. */
  | { readonly kind: 'attempting'; readonly nextDelayMs: number; readonly budget: AttemptBudget }
  | { readonly kind: 'ended'; readonly recovered: boolean }
  /** An attempt was refused as PERMISSION_DENIED, with that error. Terminal: no wait, retry or resume follows. */
  | { readonly kind: 'refused'; readonly error: unknown };

type Waiting = Extract<ReconnectState, { kind: 'waiting' }>;
type Attempting = Extract<ReconnectState, { kind: 'attempting' }>;
type Ended = Extract<ReconnectState, { kind: 'ended' }>;

/** How a wait ended: its delay passed, the page became visible, or the loop was cancelled. */
export type WaitEnd = 'elapsed' | 'shown' | 'aborted';

/**
 * How an attempt ended. `resumed`: it failed after the page became visible, having run while the page
 * was hidden, whether it started hidden or visible (on iOS, an attempt that spanned the page's suspension).
 */
export type AttemptEnd = 'connected' | 'failed' | 'resumed' | 'aborted' | AttemptRefused;

/** The attempt was refused as PERMISSION_DENIED; the loop's `refused` end carries `error`. */
type AttemptRefused = { readonly kind: 'refused'; readonly error: unknown };

const RECOVERED: Ended = { kind: 'ended', recovered: true };
const GAVE_UP: Ended = { kind: 'ended', recovered: false };

function assertNever(value: never): never {
  throw new TypeError(`Unhandled reconnect case: ${JSON.stringify(value)}`);
}

function budgetOf(count: number): AttemptBudget | null {
  return count >= 1 ? { kind: 'finite', left: count as AttemptsLeft } : null;
}

/** The budget after one more attempt, or null when that was the last. */
function spend(budget: AttemptBudget): AttemptBudget | null {
  switch (budget.kind) {
    case 'unlimited':
      return budget;
    case 'finite':
      return budgetOf(budget.left - 1);
    default:
      return assertNever(budget);
  }
}

export function startReconnect(options: ResolvedReconnectOptions): Waiting | Ended {
  const { attempts } = options;
  let budget: AttemptBudget | null;
  switch (attempts.kind) {
    case 'unlimited':
      budget = attempts;
      break;
    case 'finite':
      budget = budgetOf(attempts.count);
      break;
    default:
      return assertNever(attempts);
  }
  return budget ? { kind: 'waiting', delayMs: options.initialDelayMs, budget } : GAVE_UP;
}

export function afterWait(state: Waiting, end: WaitEnd, options: ResolvedReconnectOptions): Attempting | Ended {
  switch (end) {
    case 'elapsed':
      return { kind: 'attempting', nextDelayMs: nextDelay(state.delayMs, options), budget: state.budget };
    case 'shown':
      // The user is back: attempt now, and if that fails, start the backoff over.
      return { kind: 'attempting', nextDelayMs: options.initialDelayMs, budget: state.budget };
    case 'aborted':
      return GAVE_UP;
    default:
      return assertNever(end);
  }
}

export function afterAttempt(state: Attempting, end: AttemptEnd, options: ResolvedReconnectOptions): ReconnectState {
  if (typeof end === 'object') {return { kind: 'refused', error: end.error };}
  switch (end) {
    case 'connected':
      return RECOVERED;
    case 'aborted':
      return GAVE_UP;
    case 'failed': {
      const budget = spend(state.budget);
      return budget ? { kind: 'waiting', delayMs: state.nextDelayMs, budget } : GAVE_UP;
    }
    case 'resumed': {
      const budget = spend(state.budget);
      return budget ? { kind: 'attempting', nextDelayMs: options.initialDelayMs, budget } : GAVE_UP;
    }
    default:
      return assertNever(end);
  }
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** Calls `listener` each time the page becomes visible, until the returned function runs. */
function watchShown(listener: () => void): () => void {
  if (typeof document === 'undefined') {return () => {};}
  const onChange = () => {
    if (document.visibilityState === 'visible') {listener();}
  };
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

/** Waits `delayMs`, ending early when the page becomes visible. A cancelled loop starts no timer. */
async function pause(delayMs: number, signal: AbortSignal): Promise<WaitEnd> {
  if (signal.aborted) {return 'aborted';}
  const wake = new AbortController();
  let shown = false;
  const relay = () => wake.abort();
  signal.addEventListener('abort', relay, { once: true });
  const unwatch = watchShown(() => {
    shown = true;
    wake.abort();
  });
  try {
    await wait(delayMs, wake.signal);
  } finally {
    signal.removeEventListener('abort', relay);
    unwatch();
  }
  if (signal.aborted) {return 'aborted';}
  return shown ? 'shown' : 'elapsed';
}

async function attempt(
  connect: () => Promise<void>,
  signal: AbortSignal,
  refused: (error: unknown) => boolean,
): Promise<AttemptEnd> {
  if (signal.aborted) {return 'aborted';}
  // Hidden when it started, or visible again while it ran: either way the page was away during the attempt.
  let away = pageHidden();
  const unwatch = watchShown(() => {
    away = true;
  });
  try {
    await connect();
    return 'connected';
  } catch (error) {
    if (signal.aborted) {return 'aborted';}
    // A refusal ends the loop whether or not the page was away; the page's return does not lift it.
    if (refused(error)) {return { kind: 'refused', error };}
    return away && !pageHidden() ? 'resumed' : 'failed';
  } finally {
    unwatch();
  }
}

/**
 * Attempts themselves retain their owner's recovery logic. An attempt whose rejection `refused` answers true (the
 * owner's PERMISSION_DENIED test, `refusesReconnect`) ends the loop as `refused`, with that error.
 */
export async function runReconnect(
  options: ResolvedReconnectOptions,
  signal: AbortSignal,
  connect: () => Promise<void>,
  refused: (error: unknown) => boolean,
): Promise<ReconnectOutcome> {
  let state: ReconnectState = startReconnect(options);
  while (true) {
    switch (state.kind) {
      case 'waiting':
        state = afterWait(state, await pause(state.delayMs, signal), options);
        break;
      case 'attempting':
        state = afterAttempt(state, await attempt(connect, signal, refused), options);
        break;
      case 'ended':
        if (state.recovered) {return { kind: 'recovered' };}
        return signal.aborted ? { kind: 'cancelled' } : { kind: 'exhausted' };
      case 'refused':
        return { kind: 'refused', error: state.error };
      default:
        return assertNever(state);
    }
  }
}
