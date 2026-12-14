import { classifyThrown, RETRIABLE_CODES, RETRY_AFTER_MS, sanitizeNativeMessage } from './error-taxonomy';
import type { BeacioErrorCode, NativeMessageValue } from './error-taxonomy';
import { thrownRefusesReconnect, wait } from './reconnect-options';

// The code union, the retriable set, the NotFoundError fragment table and the
// classifier all live in ./error-taxonomy — the leaf module the branded card
// (`./detect/error-presenter.ts`) classifies through too, so the SDK and the UI
// cannot disagree about the same DOMException. Re-exported here because
// `BeacioErrorCode` is part of this module's published surface (src/index.ts).
export type { BeacioErrorCode };

/**
 * Whether a classification's native sentence survives onto `BeacioError.message`.
 * A Record over the union rather than a ternary ON PURPOSE: a third
 * {@link NativeMessageValue} member fails to compile HERE instead of being
 * silently treated as "drop the native text", which would make a device's own
 * message vanish from `.message` with no test to catch it.
 */
const CARRY_NATIVE: Record<NativeMessageValue, boolean> = {
  'adds-detail': true,
  // A dismissed chooser and a bare "no devices found" say nothing the per-code
  // SUGGESTION does not already say — and echoing Chromium's cancellation
  // wording reads as a failure when none occurred.
  'restates-the-code': false,
};

/**
 * Configuration for `device.connectWithRetry()`.
 *
 * **Backoff formula:** `delay = delayMs * backoffMultiplier^(attempt - 1)`
 *
 * All fields are required with documented sentinel defaults (no optional arguments).
 * Pass {@link DEFAULT_RETRY_OPTIONS} (optionally spread with overrides) rather than a
 * partial object. A sentinel in any field resolves to that field's documented default.
 *
 * @see {@link DEFAULT_RETRY_OPTIONS}
 */
export interface RetryOptions {
  /** Total attempts including the first call. Sentinel: `0` (use default 3). Otherwise must be a positive integer. */
  maxAttempts: number;
  /** Base delay between retries in milliseconds. Sentinel: any negative value (use default 250). Otherwise must be non-negative. */
  delayMs: number;
  /** Multiplier applied after each failed attempt. Sentinel: any value `< 1` (use default 1.5). Otherwise must be >= 1. */
  backoffMultiplier: number;
}

/**
 * Canonical sentinel {@link RetryOptions} bag. Pass this (optionally spread with
 * overrides) to `device.connectWithRetry` instead of building a partial object:
 * `device.connectWithRetry({ ...DEFAULT_RETRY_OPTIONS, maxAttempts: 5 })`. Each
 * field carries its documented default (3 attempts, 250 ms base delay, 1.5x backoff).
 */
export const DEFAULT_RETRY_OPTIONS: RetryOptions = {
  maxAttempts: 0,
  delayMs: -1,
  backoffMultiplier: 0,
};

// One wording on iPhone, iPad and Mac (since 2026-11-12): a suggestion names no
// device or OS, no "tap" and no route; it names the destination, Safari's extension settings,
// as the detect packs do. tests/detect/i18n.test.ts walks every suggestion with the packs' check.
const SUGGESTIONS: Record<BeacioErrorCode, string> = {
  INVALID_PARAMETER: 'One or more input parameters were invalid. Check UUIDs, payload sizes, and option values.',
  BLUETOOTH_UNAVAILABLE: 'Check that the browser supports Web Bluetooth and the device has Bluetooth enabled.',
  EXTENSION_NOT_INSTALLED: "Install the beacio app and turn on beacio in Safari's extension settings. Use @beacio/core/detect to show an install banner.",
  EXTENSION_NOT_ENABLED: "beacio is installed but not allowed on this site. Allow it on every website in Safari's extension settings.",
  PERMISSION_DENIED: 'The user denied Bluetooth permission or the request was not triggered by a user gesture. Call requestDevice() from a user gesture handler and try again.',
  CONSENT_REQUIRED: 'Check the connected device and model. Confirm the intended action with the user before granting it. Never replay a write automatically.',
  DEVICE_NOT_FOUND: 'No matching device found. Check your scan filters or ensure the device is advertising.',
  DEVICE_DISCONNECTED: 'Call device.connect() before performing GATT operations.',
  CONNECTION_TIMEOUT: 'The device did not respond in time. Ensure it is in range and advertising.',
  SERVICE_NOT_FOUND: 'The requested service was not found on this device. Check the service UUID and ensure it is included in requestDevice filters.',
  CHARACTERISTIC_NOT_FOUND: 'The requested characteristic was not found in this service. Check the characteristic UUID.',
  CHARACTERISTIC_NOT_READABLE: 'This characteristic does not support read. Use device.subscribe() instead if it supports notify.',
  CHARACTERISTIC_NOT_WRITABLE: 'This characteristic does not support write. Check the characteristic properties.',
  CHARACTERISTIC_NOT_NOTIFIABLE: 'This characteristic does not support notifications. Use device.read() for polling instead.',
  GATT_OPERATION_FAILED: 'The GATT operation failed. The device may have disconnected or the characteristic may be busy.',
  SCAN_ALREADY_IN_PROGRESS: 'Stop the current scan before starting a new one.',
  CONNECTION_LIMIT_REACHED: 'Disconnect another device or raise maxConnections for this Beacio instance before connecting more devices.',
  USER_CANCELLED: 'The user cancelled the device picker. No action needed.',
  TIMEOUT: 'The operation timed out. Retry or check device connectivity.',
  WRITE_INCOMPLETE: 'The write may have taken partial effect. Check the device state and protocol before a new, approved action. Never replay automatically.',
};

/**
 * Error class for all Beacio operations. Contains a machine-readable `code`
 * and a human/agent-readable `suggestion` for how to fix the issue.
 */
export class BeacioError extends Error {
  /** Machine-readable error code for programmatic handling. */
  readonly code: BeacioErrorCode;
  /** Actionable fix instruction — useful for agents and error UIs. */
  readonly suggestion: string;
  /** Public recovery guide, when available for this code. */
  readonly docsUrl?: string;
  /** Whether the operation is safe to retry automatically. */
  readonly isRetriable: boolean;
  /** Suggested backoff before retrying, when known. */
  readonly retryAfterMs?: number;

  constructor(code: BeacioErrorCode, message?: string, options?: { retryAfterMs?: number }) {
    const defaultMessage = SUGGESTIONS[code];
    super(message ?? defaultMessage);
    this.name = 'BeacioError';
    this.code = code;
    this.suggestion = SUGGESTIONS[code];
    if (code === 'CONSENT_REQUIRED') {
      this.docsUrl = 'https://github.com/wklm/beacio-sdk/tree/main/packages/core/src/devices#write-consent';
    }
    this.isRetriable = RETRIABLE_CODES.has(code);
    this.retryAfterMs = options?.retryAfterMs;
  }

  /**
   * Convert a native error (DOMException, Error, string) to a BeacioError with
   * automatic code detection. The DECISION is delegated to the shared
   * ./error-taxonomy seam (`classifyThrown` takes the thrown value directly —
   * the same one the branded card classifies through) so this method holds only
   * what is genuinely SDK-side: which message survives onto `.message`, and the
   * per-code backoff hint.
   */
  static from<T>(error: T, code: BeacioErrorCode = 'GATT_OPERATION_FAILED'): BeacioError {
    if (error instanceof BeacioError) {return error;}
    // REQ-SDK-05 AC6: a native DOMException/Error message can carry a multi-line
    // stack, a native URL, and engine/competitor jargon. The CLASSIFIER still
    // inspects the full RAW text (so e.g. "GATT Server is disconnected" is detected
    // even when followed by a stack), but the message that survives onto the
    // BeacioError — and thus into error.toString() / a raw alert() — is the
    // sanitised, single-line form so no stack frame or competitor name ever leaks.
    const rawMsg = error instanceof Error ? error.message : String(error);
    // Empty sanitised result → undefined, so the BeacioError constructor falls back
    // to the per-code SUGGESTION default instead of carrying a blank message.
    const sanitised = sanitizeNativeMessage(rawMsg) || undefined;

    const classification = classifyThrown(error, code);
    const carried = CARRY_NATIVE[classification.nativeMessage] ? sanitised : undefined;
    return new BeacioError(classification.code, carried, { retryAfterMs: RETRY_AFTER_MS[classification.code] });
  }
}

/**
 * Whether a reconnect attempt's rejection is `PERMISSION_DENIED`, which no retry can lift (on beacio, the
 * gesture refusal after the user's Stop in its app): a `BeacioError` by its own code, anything else by
 * {@link thrownRefusesReconnect} (a `DOMException` by its name alone). No message is read here.
 */
export function refusesReconnect(error: unknown): boolean {
  return error instanceof BeacioError ? error.code === 'PERMISSION_DENIED' : thrownRefusesReconnect(error);
}

/**
 * True for an `AbortError` `DOMException`, the rejection of a cancelled operation: for example
 * `device.connect()` cancelled by `device.disconnect()`, or a `fetch` whose signal aborts.
 * `device.connectWithRetry()` never retries one. Check it before {@link BeacioError.from}, which has no
 * AbortError case: it classifies one by its message, as `GATT_OPERATION_FAILED` when no message
 * rule matches.
 *
 * It reads the `Object.prototype.toString` tag (`[object DOMException]`) and `name`, not
 * `instanceof DOMException`, so an `AbortError` DOMException from another realm (for example an
 * iframe's) is true. A plain `Error` named `AbortError` is false. Like any tag check, it is true
 * for an object that sets `Symbol.toStringTag` to `DOMException`.
 */
export function isAbortError(error: unknown): error is DOMException {
  return (
    typeof error === 'object' &&
    error !== null &&
    Object.prototype.toString.call(error) === '[object DOMException]' &&
    'name' in error &&
    error.name === 'AbortError'
  );
}

/**
 * Retry `fn` with exponential backoff (`delay = delayMs * backoffMultiplier^(attempt - 1)`, or the
 * error's `retryAfterMs`) while it rejects with a `BeacioError` whose `isRetriable` is true. An
 * `AbortError` from `fn` is rethrown unchanged and never retried. `signal` ends the loop: it throws
 * `signal.reason` before an attempt, so an abort during an attempt or a backoff wait starts no
 * further attempt; the wait ({@link wait}) clears its timer when `signal` aborts. Internal:
 * DeviceLink.retry (`device.connectWithRetry()`) is its one caller, src/index.ts does not
 * re-export it, and scripts/ci/check-core-subpath-exports.mjs fails when an exports-map entry's
 * .d.ts gains a name that packages/core/public-surface.json does not list.
 *
 * @throws The `signal.reason` once `signal` has aborted, before the next attempt.
 */
export async function withRetryUntil<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions,
  signal: AbortSignal,
): Promise<T> {
  // Sentinel resolution (see RetryOptions): a sentinel in any field falls back to
  // that field's documented default, preserving the historical `?? default` behavior
  // for callers who now pass DEFAULT_RETRY_OPTIONS instead of {}/undefined.
  const maxAttempts = options.maxAttempts > 0 ? options.maxAttempts : 3;
  const delayMs = options.delayMs >= 0 ? options.delayMs : 250;
  const backoffMultiplier = options.backoffMultiplier >= 1 ? options.backoffMultiplier : 1.5;

  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new BeacioError('INVALID_PARAMETER', `Invalid maxAttempts: ${maxAttempts}. Must be a positive integer.`);
  }
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new BeacioError('INVALID_PARAMETER', `Invalid delayMs: ${delayMs}. Must be a non-negative number.`);
  }
  if (!Number.isFinite(backoffMultiplier) || backoffMultiplier < 1) {
    throw new BeacioError('INVALID_PARAMETER', `Invalid backoffMultiplier: ${backoffMultiplier}. Must be a number >= 1.`);
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    signal.throwIfAborted();
    try {
      return await fn(attempt);
    } catch (error) {
      // Before BeacioError.from: classifyError has no AbortError case, so it maps one by its message,
      // to GATT_OPERATION_FAILED (a retriable code) when no message rule matches.
      if (isAbortError(error)) {throw error;}
      const normalizedError = BeacioError.from(error);
      if (attempt >= maxAttempts || !normalizedError.isRetriable) {
        throw normalizedError;
      }

      const nextDelay = normalizedError.retryAfterMs
        ?? delayMs * Math.pow(backoffMultiplier, attempt - 1);
      // The throw above leaves the loop when attempt >= maxAttempts, so a wait is always followed by
      // the next iteration's throwIfAborted().
      if (nextDelay > 0) {await wait(nextDelay, signal);}
    }
  }

  throw new BeacioError('GATT_OPERATION_FAILED', 'Retry loop exited unexpectedly.');
}
