import { extensionTakesWindowedWrites } from './detect/install-state';
import { sanitizeNativeMessage } from './error-taxonomy';
import { BeacioError } from './errors';
import { MAX_ATTRIBUTE_VALUE_LENGTH } from './write-chunker';
import { chunkBytesOf } from './write-windows-bytes';

/** The chunks and bytes written so far: the run of resolved writes counted from the first chunk. */
export interface WriteInWindowsProgress {
  readonly chunksWritten: number;
  readonly bytesWritten: number;
}

export interface WriteInWindowsOptions {
  /**
   * Writes issued before the helper awaits them: an integer of at least 1, used as given. Default: 16 with a beacio
   * extension recent enough to take writes together (it says so on the page; read at each call), 1 otherwise.
   */
  readonly window?: number;
  /**
   * Ends the run while chunks remain: no new write is issued, the issued ones settle, and the call rejects with
   * `signal.reason`. Once every chunk has been written, the call resolves.
   */
  readonly signal?: AbortSignal;
  /**
   * Called after each window whose writes all resolved, the last one too, with the totals so far; not after a window
   * with a rejected write, or one an abort or a disconnect cut short before all its writes were issued. A throw from
   * it stops the run and the call rejects with that error as is, after the last window too; the writes already made
   * are not undone.
   */
  readonly onProgress?: (progress: WriteInWindowsProgress) => void;
}

export type WriteInWindowsResult = WriteInWindowsProgress;

/** Anything with the standard method: a characteristic, or a one-line wrapper around a BeacioDevice. */
export type WindowedWriteTarget = Pick<BluetoothRemoteGATTCharacteristic, 'writeValueWithoutResponse'>;

declare const windowSizeBrand: unique symbol;

/** A validated window: an integer of at least 1. {@link windowSize} is its one minter. */
export type WindowSize = number & { readonly [windowSizeBrand]: true };

/** The default with an extension that takes overlapping writes without response together. */
const EXTENSION_WINDOW = 16;

/**
 * The default elsewhere: other browsers refuse a GATT write while another is pending, and a beacio extension that
 * does not say it takes writes together answers them one message each and can refuse a burst.
 */
const SINGLE_WRITE_WINDOW = 1;

function describeValue(value: unknown): string {
  if (typeof value === 'number') {return String(value);}
  if (typeof value === 'string') {return `the string ${JSON.stringify(value)}`;}
  return value === null ? 'null' : `a value of type ${typeof value}`;
}

function windowSize(value: unknown): WindowSize {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new BeacioError('INVALID_PARAMETER', `Invalid window: ${describeValue(value)}. Must be an integer of at least 1.`);
  }
  return value as WindowSize;
}

/** {@link EXTENSION_WINDOW} only when the active extension says it takes overlapping writes together. */
function defaultWindow(): WindowSize {
  return windowSize(extensionTakesWindowedWrites() ? EXTENSION_WINDOW : SINGLE_WRITE_WINDOW);
}

/** The lowest-index rejected write of a window. */
interface Rejection {
  readonly error: unknown;
}

/** How a window ended, and so what the run does next. */
export type WindowOutcome =
  | { readonly kind: 'next' }
  | { readonly kind: 'done' }
  | { readonly kind: 'rejected'; readonly rejection: Rejection }
  | { readonly kind: 'disconnected'; readonly rejection: Rejection | null }
  | { readonly kind: 'aborted'; readonly reason: unknown };

/** What ends a run while chunks remain. */
type Stop = Extract<WindowOutcome, { kind: 'aborted' | 'disconnected' }>;

/**
 * The decided precedence, in this one place: an abort, then a disconnect (with the window's rejected write). A real
 * AbortSignal's `aborted` cannot throw; a look-alike whose getter throws while a window is issued ends the call with
 * that throw, and the writes already issued in that window are then not awaited.
 */
function stopOf(signal: AbortSignal | undefined, disconnected: boolean, rejection: Rejection | null): Stop | null {
  if (signal?.aborted === true) {return { kind: 'aborted', reason: signal.reason };}
  if (disconnected) {return { kind: 'disconnected', rejection };}
  return null;
}

function assertNever(value: never): never {
  throw new TypeError(`Unhandled kind: ${JSON.stringify(value)}`);
}

interface DisconnectSource {
  addEventListener(type: 'gattserverdisconnected', listener: () => void): void;
  removeEventListener(type: 'gattserverdisconnected', listener: () => void): void;
}

function isDisconnectSource(value: unknown): value is DisconnectSource {
  return (
    typeof value === 'object' &&
    value !== null &&
    'addEventListener' in value &&
    typeof value.addEventListener === 'function' &&
    'removeEventListener' in value &&
    typeof value.removeEventListener === 'function'
  );
}

/** `target.service.device` when the target is a real characteristic; null for a wrapper. */
function disconnectSourceOf(target: WindowedWriteTarget): DisconnectSource | null {
  const service: unknown = 'service' in target ? target.service : undefined;
  if (typeof service !== 'object' || service === null || !('device' in service)) {return null;}
  const device: unknown = service.device;
  return isDisconnectSource(device) ? device : null;
}

/** A value as the helper took it from the iterable: its own copy of the chunk's bytes, or why it cannot be sent. */
type Taken =
  | { readonly kind: 'chunk'; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly kind: 'invalid'; readonly error: BeacioError };

/**
 * Check one value from the iterable and copy its bytes at once (a view's own range only), so a source that refills
 * one buffer for every chunk sends what it gave, whatever the window. `index` is its place in the run; `written` is
 * the count of chunks written when its window is reached. A bad value is kept as `invalid`, not thrown, so the
 * look-ahead slot can hold it: "no look-ahead" (null) and "a bad chunk" are distinct states.
 */
function take(value: unknown, index: number, written: number): Taken {
  const invalid = (why: string): Taken => ({
    kind: 'invalid',
    error: new BeacioError('INVALID_PARAMETER', `Invalid chunk ${index}: ${why} (${written} chunks written).`),
  });
  // Every read of the value goes through the built-in getters (write-windows-bytes.ts): none of them can throw here.
  const read = chunkBytesOf(value);
  switch (read.kind) {
    case 'not-a-buffer-source':
      return invalid('not an ArrayBuffer or a view of one');
    case 'unreadable':
      return invalid('its bytes cannot be read (a detached or out-of-bounds buffer)');
    case 'bytes': {
      const length = read.view.byteLength;
      if (length > MAX_ATTRIBUTE_VALUE_LENGTH) {
        return invalid(`${length} bytes. A write value holds at most ${MAX_ATTRIBUTE_VALUE_LENGTH} bytes`);
      }
      return { kind: 'chunk', bytes: read.view.slice() };
    }
    default:
      return assertNever(read);
  }
}

interface PulledWindow {
  readonly chunks: ReadonlyArray<Uint8Array<ArrayBuffer>>;
  /** The iterable ended while this window was pulled. */
  readonly last: boolean;
}

/**
 * Pull up to `size` values, starting with `ahead` (what the last look-ahead took) when there is one, then throw the
 * first bad one, so no part of a bad window is issued. A throw from the iterator itself is the caller's own error:
 * it rejects the call as is, with no count (`onProgress` has the count of every window written).
 */
function pullWindow(iterator: Iterator<unknown>, size: WindowSize, firstIndex: number, ahead: Taken | null): PulledWindow {
  const taken: Array<Taken> = ahead === null ? [] : [ahead];
  let last = false;
  while (taken.length < size) {
    const step = iterator.next();
    if (step.done === true) {
      last = true;
      break;
    }
    taken.push(take(step.value, firstIndex + taken.length, firstIndex));
  }
  const chunks: Array<Uint8Array<ArrayBuffer>> = [];
  for (const one of taken) {
    if (one.kind === 'invalid') {throw one.error;}
    chunks.push(one.bytes);
  }
  return { chunks, last };
}

interface IssuedWindow {
  readonly writes: ReadonlyArray<Promise<void>>;
  /** A stop seen before a chunk was issued: that chunk and the rest of the window were not. Null otherwise. */
  readonly cut: Stop | null;
}

/**
 * Call the standard method on each chunk, in order, with no await between. Before each call it asks `stopped`: an
 * abort or a disconnect fired from inside an earlier call stops the rest of the window there. A synchronous throw
 * is that write's rejection, and the rest of the window is not issued.
 */
function issueWindow(
  target: WindowedWriteTarget,
  chunks: ReadonlyArray<Uint8Array<ArrayBuffer>>,
  stopped: () => Stop | null,
): IssuedWindow {
  const writes: Array<Promise<void>> = [];
  for (const chunk of chunks) {
    const stop = stopped();
    if (stop !== null) {return { writes, cut: stop };}
    try {
      writes.push(target.writeValueWithoutResponse(chunk));
    } catch (error) {
      writes.push(Promise.reject(error));
      break;
    }
  }
  return { writes, cut: null };
}

/** How a window's writes settled; `chunks` and `bytes` are the run of resolved writes from its first chunk. */
type SettledWindow =
  /** Every chunk of the window was issued and resolved. */
  | { readonly kind: 'resolved'; readonly chunks: number; readonly bytes: number }
  /** Every issued write resolved, but a stop kept the rest of the window from being issued. */
  | { readonly kind: 'cut'; readonly chunks: number; readonly bytes: number; readonly stop: Stop }
  | { readonly kind: 'rejected'; readonly chunks: number; readonly bytes: number; readonly rejection: Rejection };

function settledWindow(
  chunks: ReadonlyArray<Uint8Array<ArrayBuffer>>,
  issued: IssuedWindow,
  results: ReadonlyArray<PromiseSettledResult<void>>,
): SettledWindow {
  let written = 0;
  let bytes = 0;
  for (const result of results) {
    if (result.status === 'rejected') {
      return { kind: 'rejected', chunks: written, bytes, rejection: { error: result.reason } };
    }
    bytes += chunks[written].byteLength;
    written += 1;
  }
  return issued.cut === null
    ? { kind: 'resolved', chunks: written, bytes }
    : { kind: 'cut', chunks: written, bytes, stop: issued.cut };
}

function rejectionOf(settled: SettledWindow): Rejection | null {
  return settled.kind === 'rejected' ? settled.rejection : null;
}

/** `stop` is read after the window settled; a stop seen while issuing still holds, as neither undoes itself. */
function outcomeOf(settled: SettledWindow, last: boolean, stop: Stop | null): WindowOutcome {
  if (settled.kind === 'resolved' && last) {return { kind: 'done' };}
  if (stop !== null) {return stop;}
  switch (settled.kind) {
    case 'resolved':
      return { kind: 'next' };
    case 'cut':
      return settled.stop;
    case 'rejected':
      return { kind: 'rejected', rejection: settled.rejection };
    default:
      return assertNever(settled);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The rejected write's error becomes `cause`, as decided. */
function withCause(error: BeacioError, rejection: Rejection | null): BeacioError {
  if (rejection !== null) {
    Object.defineProperty(error, 'cause', { value: rejection.error, writable: true, configurable: true });
  }
  return error;
}

/**
 * `WRITE_INCOMPLETE` as write-chunker.ts builds it, counting chunks. "of y" only while the total taken at the
 * start still holds: an array the caller grew during the run can have more chunks written than that total.
 */
function incomplete(written: number, total: number | null, detail: string, rejection: Rejection | null): BeacioError {
  const counts = total === null || written > total ? `${written} chunks written` : `${written} of ${total} chunks written`;
  return withCause(new BeacioError('WRITE_INCOMPLETE', `Write incomplete (${counts}): ${detail}`), rejection);
}

function rejectedError(written: number, total: number | null, rejection: Rejection): BeacioError {
  if (written === 0) {return BeacioError.from(rejection.error);}
  // As BeacioError.from does: no stack, native URL or other browser's name reaches the message.
  const detail = sanitizeNativeMessage(messageOf(rejection.error)) || 'a write was rejected';
  return incomplete(written, total, detail, rejection);
}

function disconnectedError(written: number, total: number | null, rejection: Rejection | null): BeacioError {
  return written === 0
    ? withCause(new BeacioError('DEVICE_DISCONNECTED'), rejection)
    : incomplete(written, total, 'disconnected before completion', rejection);
}

/**
 * Send `chunks` with `writeValueWithoutResponse()`, `window` at a time: issue up to `window` writes without
 * awaiting between them, wait until all of them have settled, then issue the next window. It calls only the
 * standard method, so the same page code runs in any browser with Web Bluetooth. It never retries.
 *
 * After a window has fully resolved it pulls one chunk ahead before it decides: with no chunk left, every chunk
 * has been written and the call resolves, whatever came during that window; an abort or a disconnect ends the
 * run only while chunks remain (the pulled chunk is then not written).
 *
 * Each chunk's bytes are copied when the helper takes it from the iterable (a view's own range only), so a source
 * may refill one buffer for every chunk; the copies, in plain buffers, are what it writes. A view over a
 * SharedArrayBuffer is copied like any view; a SharedArrayBuffer itself is refused. A target that wraps a
 * BeacioDevice has no `service.device`, so a disconnect shows as its rejected writes: with nothing written, the
 * device's own error (such as its `WRITE_INCOMPLETE`) comes through in place of `DEVICE_DISCONNECTED`.
 *
 * `WRITE_INCOMPLETE` has `isRetriable: false`. A second call starts at the first chunk.
 * The count covers consecutive writes from the beginning. Later chunks in the same window may also have
 * reached the device. Check the actual state and protocol before requesting approval for any new write.
 *
 * @throws `INVALID_PARAMETER` for options that are not an object, a window that is not an integer of at least 1,
 *   or a chunk that is not an ArrayBuffer or a view of one, whose buffer is detached or out of bounds, or that
 *   holds over 512 bytes (before that chunk's window is issued).
 *   `WRITE_INCOMPLETE` when a write rejects or the device disconnects after part was written; otherwise the
 *   rejected write's error through `BeacioError.from`, or `DEVICE_DISCONNECTED` (its `cause` is the rejected
 *   write's error, if one rejected). The `signal.reason` once `signal` has aborted while chunks remain.
 */
export async function writeInWindows(
  target: WindowedWriteTarget,
  chunks: Iterable<BufferSource>,
  options?: WriteInWindowsOptions,
): Promise<WriteInWindowsResult> {
  const raw: unknown = options;
  if (raw !== undefined && raw !== null && typeof raw !== 'object') {
    // writeInWindows(target, chunks, 4): a window given in the place of the options.
    throw new BeacioError('INVALID_PARAMETER', `Invalid options: ${describeValue(raw)}. Pass an object, such as { window: 16 }.`);
  }
  // A JS caller's `null` reads as no options.
  const given: WriteInWindowsOptions = options ?? {};
  const { signal, onProgress } = given;
  const size = given.window === undefined ? defaultWindow() : windowSize(given.window);
  if (signal?.aborted === true) {throw signal.reason;}

  /** Taken once, at the start. */
  const total = Array.isArray(chunks) ? chunks.length : null;
  const device = disconnectSourceOf(target);
  // Before the listener: a value that is not iterable throws here, with no listener to remove.
  const iterator = chunks[Symbol.iterator]();
  let disconnected = false;
  const onDisconnect = (): void => {
    disconnected = true;
  };
  device?.addEventListener('gattserverdisconnected', onDisconnect);
  let ended = false;
  /** The first value of the next window, taken by the look-ahead after the last window resolved; null: none taken. */
  let ahead: Taken | null = null;
  let chunksWritten = 0;
  let bytesWritten = 0;

  try {
    for (;;) {
      const pulled = pullWindow(iterator, size, chunksWritten, ahead);
      ahead = null;
      ended = pulled.last;
      if (pulled.chunks.length === 0) {return { chunksWritten, bytesWritten };}

      const issued = issueWindow(target, pulled.chunks, () => stopOf(signal, disconnected, null));
      const settled = settledWindow(pulled.chunks, issued, await Promise.allSettled(issued.writes));
      chunksWritten += settled.chunks;
      bytesWritten += settled.bytes;

      if (settled.kind === 'resolved') {
        onProgress?.({ chunksWritten, bytesWritten });
        // The look-ahead: is anything left to write? A throw from it is the caller's own error, as in pullWindow.
        if (!ended) {
          const step = iterator.next();
          if (step.done === true) {ended = true;}
          else {ahead = take(step.value, chunksWritten, chunksWritten);}
        }
      }

      const outcome = outcomeOf(settled, ended, stopOf(signal, disconnected, rejectionOf(settled)));
      switch (outcome.kind) {
        case 'next':
          break;
        case 'done':
          return { chunksWritten, bytesWritten };
        case 'aborted':
          throw outcome.reason;
        case 'disconnected':
          throw disconnectedError(chunksWritten, total, outcome.rejection);
        case 'rejected':
          throw rejectedError(chunksWritten, total, outcome.rejection);
        default:
          return assertNever(outcome);
      }
    }
  } finally {
    device?.removeEventListener('gattserverdisconnected', onDisconnect);
    // As for-of does on an early exit: let a generator run its finally blocks. Unlike for-of, this also runs after
    // the iterator's own next() threw (`ended` is still false then); a generator that threw is already finished
    // and ignores it. A throw from return() is not ours: the run's own outcome stands.
    if (!ended) {
      try {
        iterator.return?.();
      } catch {
        /* the run's own outcome stands */
      }
    }
  }
}
