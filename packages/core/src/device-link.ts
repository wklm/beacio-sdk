// The GATT link of one BeacioDevice: its connected server, and the epoch that disconnect() ends.
// Web Bluetooth's disconnect() aborts every pending connect() ("Clear this.[[activeAlgorithms]]", §6.2), and
// BeacioDevice gets the same rule here. Epoch, Ticket and Link are module-private classes: callers get the
// DeviceLink and ConnectTicket interfaces from createDeviceLink(). tests/device-link.types.test.ts pins that
// Epoch and Link are not exported (TS2459), that DeviceLink.server is readonly (TS2540) and that DeviceLink has
// no epoch member (TS7053). Those are type errors only: a cast such as `as unknown as` still reaches the
// fields. The classes use no `#` fields, so nothing is lowered to WeakMap helpers under ES2020.
import { BeacioError, isAbortError, withRetryUntil } from './errors';
import type { RetryOptions } from './errors';

/** One stretch of link intent: from construction or a disconnect() to the next disconnect(). */
class Epoch {
  readonly controller = new AbortController();
  /** null while this epoch is current; the AbortError its tickets reject with once end() ran. */
  ended: DOMException | null = null;
  /** The connected server. In this file, Ticket.connect sets it, and Ticket.drop and Link.drop clear it. */
  server: BluetoothRemoteGATTServer | null = null;
  /** Connects in flight per GATT server object: counted once the raw gatt.connect() call has returned, until
   *  the ticket has adopted the server or failed (the spec's [[activeAlgorithms]] membership; row D20). A
   *  disconnect() made inside that raw call (row D11b) runs before this count, so end() step 4 does not see that
   *  connect, and collect handles a late success of it. */
  readonly pending = new Map<BluetoothRemoteGATTServer, number>();
}

/**
 * Web Bluetooth "garbage-collect the connection" for a raw connect that resolved but whose epoch ended before
 * its ticket adopted the server: close it unless the current epoch holds a server (row D10b) or has a connect in
 * flight on the same GATT server (rows D10, D20). Rows D1 and D8b pin the close.
 */
function collect(current: Epoch, gatt: BluetoothRemoteGATTServer, server: BluetoothRemoteGATTServer): void {
  if (current.server !== null || current.pending.has(gatt)) {return;}
  closeQuietly(server);
}

/** A raw disconnect() that this wrapper adds (collect, end() step 4). The try/catch keeps a test double without
 *  a working disconnect() from turning the AbortError into another error, or from throwing out of
 *  BeacioDevice.disconnect() (row L6). */
function closeQuietly(server: BluetoothRemoteGATTServer): void {
  try {
    server.disconnect();
  } catch {
    // No state of this wrapper depends on the raw's answer.
  }
}

function count(epoch: Epoch, gatt: BluetoothRemoteGATTServer, by: 1 | -1): void {
  const left = (epoch.pending.get(gatt) ?? 0) + by;
  if (left > 0) {epoch.pending.set(gatt, left);}
  else {epoch.pending.delete(gatt);}
}

/** One connect(), bound to the epoch it began in. Ticket, the class behind it, is module-private; in this file
 *  DeviceLink.begin() creates it. */
interface ConnectTicket {
  /** Aborted when disconnect() ends the ticket's epoch. */
  readonly signal: AbortSignal;
  /** gatt.connect(), then the server is written into the ticket's epoch after a synchronous check that the
   *  epoch has not ended (rows D8, D10). Rejects with the epoch's AbortError as soon as the epoch ends, and
   *  makes no gatt.connect() call if the epoch ended before this call (row L3). */
  connect(gatt: BluetoothRemoteGATTServer): Promise<void>;
  /** Await work inside a connect; rejects with the epoch's AbortError as soon as the epoch ends, and at once if
   *  it has already ended (row D11b). It removes its abort listener from the epoch's signal once `work` settles
   *  (row L2). */
  guard<T>(work: Promise<T>): Promise<T>;
  /** Throw the epoch's AbortError if the epoch ended. BeacioDevice.connect() calls it after each of its awaits
   *  (row D8; mutations X1 and X2). */
  check(): void;
  /** `items`, one at a time, while the epoch is current: throws its AbortError before the next item, and after
   *  the last one, once an item's call (a 'reconnected' listener's disconnect()) ended the epoch. */
  live<T>(items: Iterable<T>): Iterable<T>;
  /** The failed connect's clean-up: clears this epoch's server unless it is connected (row L4). False once the
   *  epoch ended (disconnect() already reported the change; row D18) or while a connect of it holds a connected
   *  server (row D9b). */
  drop(): boolean;
  /** The error connect() rethrows: the epoch's AbortError once it ended, also when the error that reached the
   *  catch is the raw's own (row D15b); a raw AbortError unchanged (row D17); else BeacioError.from(error). */
  failure(error: unknown): Error;
}

class Ticket implements ConnectTicket {
  private readonly epoch: Epoch;
  private readonly current: () => Epoch;

  constructor(epoch: Epoch, current: () => Epoch) {
    this.epoch = epoch;
    this.current = current;
  }

  get signal(): AbortSignal {
    return this.epoch.controller.signal;
  }

  async connect(gatt: BluetoothRemoteGATTServer): Promise<void> {
    const { epoch } = this;
    this.check();
    const raw = gatt.connect();
    count(epoch, gatt, 1);
    // A late success of an ended epoch's raw connect. The rejection handler consumes the raw's rejection;
    // guard() below reports it.
    void raw.then((server) => {
      if (epoch.ended) {collect(this.current(), gatt, server);}
    }, () => {});
    try {
      const server = await this.guard(raw);
      // No await between this check and the write below, so no disconnect() runs between them.
      if (epoch.ended) {
        collect(this.current(), gatt, server);
        throw epoch.ended;
      }
      epoch.server = server;
    } finally {
      // After the adoption (row D20): a stale raw's collect sees this connect as in flight until here.
      count(epoch, gatt, -1);
    }
  }

  guard<T>(work: Promise<T>): Promise<T> {
    const { epoch } = this;
    const { signal } = epoch.controller;
    return new Promise<T>((resolve, reject) => {
      const abort = () => { if (epoch.ended) {reject(epoch.ended);} };
      signal.addEventListener('abort', abort, { once: true });
      abort();
      void work.then(resolve, reject).finally(() => { signal.removeEventListener('abort', abort); });
    });
  }

  check(): void {
    if (this.epoch.ended) {throw this.epoch.ended;}
  }

  *live<T>(items: Iterable<T>): Iterable<T> {
    for (const item of items) {
      this.check();
      yield item;
    }
    this.check();
  }

  drop(): boolean {
    const { epoch } = this;
    if (epoch.ended || epoch.server?.connected) {return false;}
    epoch.server = null;
    return true;
  }

  failure(error: unknown): Error {
    return this.epoch.ended ?? (isAbortError(error) ? error : BeacioError.from(error));
  }
}

/**
 * The device's GATT link. The server is a field of the current epoch, and end() swaps in a fresh epoch whose
 * server is null. A Ticket keeps the epoch it began in, and each of its writes targets that epoch, so a connect
 * that began before a disconnect() writes the ended epoch, not the current one (rows D1, D8, D10).
 */
export interface DeviceLink {
  /** The current epoch's connected server, or null. Readonly on this interface (TS2540). */
  readonly server: BluetoothRemoteGATTServer | null;
  begin(): ConnectTicket;
  /** The link dropped (gattserverdisconnected); the epoch goes on. */
  drop(): void;
  /** A controller that end() also aborts, through a listener on the epoch's signal (row D4). Aborting the child
   *  first removes that listener (row L1). */
  child(): AbortController;
  /** connectWithRetry: withRetryUntil on the current epoch's signal. end() aborts that signal: a backoff wait
   *  ends at once, and withRetryUntil's throwIfAborted() before each attempt throws the epoch's AbortError, so
   *  no attempt starts after end() (rows D7, L5). withRetryUntil does not race an attempt in flight. In
   *  connectWithRetry that attempt is a BeacioDevice.connect() whose ticket began in the same epoch, and its
   *  guard() rejects it with the AbortError (row D6); withRetryUntil rethrows an AbortError without a retry
   *  (row D17). */
  retry(connect: () => Promise<void>, options: RetryOptions): Promise<void>;
  /** disconnect(): end the epoch. Its tickets reject with AbortError, its child controllers abort, its server
   *  is closed, and each other GATT object with a connect in flight gets disconnect() (D4; rows D12a, D13). */
  end(): void;
}

class Link implements DeviceLink {
  private epoch = new Epoch();

  get server(): BluetoothRemoteGATTServer | null {
    return this.epoch.server;
  }

  begin(): ConnectTicket {
    return new Ticket(this.epoch, () => this.epoch);
  }

  drop(): void {
    this.epoch.server = null;
  }

  child(): AbortController {
    const child = new AbortController();
    const parent = this.epoch.controller.signal;
    const forward = () => { child.abort(); };
    parent.addEventListener('abort', forward, { once: true });
    child.signal.addEventListener('abort', () => { parent.removeEventListener('abort', forward); }, { once: true });
    return child;
  }

  retry(connect: () => Promise<void>, options: RetryOptions): Promise<void> {
    return withRetryUntil(connect, options, this.epoch.controller.signal);
  }

  end(): void {
    // 1. Swap first: a 'disconnected' listener that calls connect() from inside step 3 or 4 begins in the new
    //    epoch (row D16).
    const ended = this.epoch;
    this.epoch = new Epoch();
    // 2. Every guard() of the ended epoch rejects, and every child controller aborts. The signal's reason is
    //    that same AbortError, which withRetryUntil throws (row L5).
    ended.ended = new DOMException('The GATT connect attempt was cancelled.', 'AbortError');
    ended.controller.abort(ended.ended);
    // 3. The adopted server, if any.
    ended.server?.disconnect();
    // 4. D4: each other GATT object with a connect in flight, including one whose raw connect has resolved but
    //    whose ticket has not adopted it yet. This call is new raw traffic, and a test double's gatt may have
    //    no disconnect(), hence closeQuietly. The adopted server is skipped: step 3 closed it, and a connect()
    //    that a 'disconnected' listener began inside step 3 may already use it (row D16b).
    for (const gatt of ended.pending.keys()) {
      if (gatt !== ended.server) {closeQuietly(gatt);}
    }
  }
}

/** Make a DeviceLink. Link and Epoch are not exported (TS2459 in tests/device-link.types.test.ts). */
export function createDeviceLink(): DeviceLink {
  return new Link();
}
