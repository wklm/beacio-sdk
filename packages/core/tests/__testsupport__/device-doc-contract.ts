/**
 * B2: the documentation every public BeacioDevice member carried before the B2 change, plus
 * the later additions (the B2 change, the abort-on-disconnect fix and E-7), which tests/device-dts-docs.test.ts reads back
 * as editor hover text from the BUILT dist .d.ts.
 *
 * Generated mechanically from the JSDoc of packages/core/src/device.ts before that change. The B2 change's
 * additions were inserted verbatim from its docs/sdk/*.md (since removed): connect's
 * two reconnect paragraphs, onCharacteristicOverflow's overflow-decoding paragraph, and the
 * INVALID_PARAMETER @throws first in read's first overload and in write. The abort-on-disconnect fix's
 * additions were inserted verbatim from the one text file its carrier edit was pasted from: the
 * AbortError @throws last in connect and in connectWithRetry, and disconnect's paragraph on a
 * pending connect, before "Safe to call multiple times". E-7 added connect's paragraph on
 * the page's return, after the autoRecover sentence. Per hover target:
 *   - textSha256: the SHA-256 of the canonical doc text that docText() in the test builds from
 *     the hover: the description, then `@tag text` for every tag in order, each with markdown
 *     links and {@link} reduced to their text and whitespace collapsed. An edit to that text
 *     changes the digest unless the reduction erases it (whitespace, line breaks, code
 *     indentation, a link's target);
 *   - summary: the first description line;
 *   - params: the @param names, in order;
 *   - returns: whether an @returns tag is present;
 *   - throws: every @throws text (type, code and reason), in order;
 *   - examples: the number of @example tags.
 * The last five repeat parts of the digested text, so that a failure names the field. A failing
 * row prints the digest and the canonical text it got; a deliberate doc edit checks that text and
 * then takes that digest into its row.
 *
 * Static rows (tsc -p tests/tsconfig.json, part of `npm run typecheck`): DocContract maps every
 * key K of BeacioDevice whose type is a function to a non-empty row tuple. tsc reports TS2741
 * when a DocContract value lacks one of those keys (negative fixture N3 in
 * tests/device-dts-docs.test.ts) and TS2353 for an extra key in the DEVICE_DOC_CONTRACT object
 * literal. These check key sets only: tsc does not read the JSDoc, and private members are not
 * keys of BeacioDevice.
 */
import type { BeacioDevice } from '../../src/device';

export interface DocRow {
  /** The consumer expression; the hover sits on the member name after `device.`. */
  readonly call: string;
  readonly summary: string;
  readonly params: ReadonlyArray<string>;
  readonly returns: boolean;
  readonly throws: ReadonlyArray<string>;
  readonly examples: number;
  /** SHA-256 (hex) of the JSON of the canonical doc text; see the header. */
  readonly textSha256: string;
}

/** The keys of T whose type is a function. For a class instance type: its public methods. */
export type MethodKeys<T> = {
  [K in keyof T]-?: T[K] extends (...args: Array<never>) => unknown ? K : never;
}[keyof T];

export type DeviceMethod = MethodKeys<BeacioDevice>;

/** One or more hover rows per public method; each overload a consumer can call gets a row. */
export type DocContract = { readonly [K in DeviceMethod]: readonly [DocRow, ...Array<DocRow>] };

export const DEVICE_DOC_CONTRACT: DocContract = {
  connect: [
    {
      call: 'device.connect()',
      summary: "Connect to the device's GATT server. Must be called before any read/write/subscribe",
      params: ['options'],
      returns: false,
      throws: [
        '{BeacioError} `GATT_OPERATION_FAILED` -- device has no GATT server',
        '{BeacioError} `CONNECTION_LIMIT_REACHED` -- `Beacio.maxConnections` exceeded',
        '{DOMException} `AbortError` -- the connect was aborted: `disconnect()` was called before it completed, or the underlying `gatt.connect()` rejected with `AbortError`, which is passed through unchanged (not a `BeacioError`; `connectWithRetry` does not retry it)',
      ],
      examples: 1,
      textSha256: '39c9faf2c2392b02c58072eb1b9c28c1a080df67eb4ecb3ca290e5123a4e6a10',
    },
  ],
  disconnect: [
    {
      call: 'device.disconnect()',
      summary: 'Disconnect from the device, stop auto-reconnect, and clean up all subscriptions.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: 'a5ba4162b6d4a3bc84ea5ccb5394f8193b1a921cde445835ed34f41b69f375b4',
    },
  ],
  connectWithRetry: [
    {
      call: 'device.connectWithRetry()',
      summary: 'Connect with automatic retry.',
      params: ['options'],
      returns: false,
      throws: [
        '{BeacioError} Last error from the final failed attempt',
        '{DOMException} `AbortError` -- the call was aborted: `disconnect()` was called during an attempt or a backoff wait, or the underlying `gatt.connect()` of an attempt rejected with `AbortError`, which is passed through unchanged (not a `BeacioError`; no further attempt)',
      ],
      examples: 0,
      textSha256: '4a61900886a8b42494258e450d3e9968b99724822ca2e2138f89092e89c0b96c',
    },
  ],
  read: [
    {
      call: "device.read('battery_service', 'battery_level')",
      summary: 'Read a characteristic value. Return raw `DataView` bytes, or apply a parse',
      params: ['service', 'characteristic', 'options'],
      returns: true,
      throws: [
        '{BeacioError} `INVALID_PARAMETER` -- `timeoutMs` is not a finite number above zero and at most `0x7fffffff` ms',
        '{BeacioError} `DEVICE_DISCONNECTED` -- not connected',
        '{BeacioError} `SERVICE_NOT_FOUND` -- service UUID not found on device',
        '{BeacioError} `CHARACTERISTIC_NOT_FOUND` -- characteristic UUID not found',
        '{BeacioError} `CHARACTERISTIC_NOT_READABLE` -- characteristic does not support read',
        '{BeacioError} `TIMEOUT` -- read did not complete within `timeoutMs`',
      ],
      examples: 1,
      textSha256: '237b6b4286a40aa05835b7869e21da7b50d1a99c28e51a9027d4e196202101db',
    },
    {
      call: "device.read('battery_service', 'battery_level', (dv) => dv.getUint8(0))",
      summary: 'Read a characteristic value and apply a parse function to get a typed result.',
      params: ['service', 'characteristic', 'parse', 'options'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '6fcb959193e880a0a7d39516ac102e719a3ca09abb1611fcbf889a5171e3e118',
    },
  ],
  write: [
    {
      call: "device.write('heart_rate', 'heart_rate_control_point', new Uint8Array([1]))",
      summary: 'Write a single packet to a characteristic. Default mode is write-with-response',
      params: ['service', 'characteristic', 'value', 'options'],
      returns: false,
      throws: [
        '{BeacioError} `INVALID_PARAMETER` -- `timeoutMs` is not a finite number above zero and at most `0x7fffffff` ms',
        '{BeacioError} `DEVICE_DISCONNECTED` -- not connected',
        '{BeacioError} `CHARACTERISTIC_NOT_WRITABLE` -- characteristic does not support write',
        '{BeacioError} `WRITE_INCOMPLETE` -- disconnected before write completed',
        '{BeacioError} `TIMEOUT` -- write did not complete within `timeoutMs`',
      ],
      examples: 1,
      textSha256: '1f8280216ce6dc114928bdf54318bc6e0497960d82e3cb5a2f14d92697f34aee',
    },
  ],
  writeFragmented: [
    {
      call: "device.writeFragmented('heart_rate', 'heart_rate_control_point', new Uint8Array([1]))",
      summary: 'Write a large payload by chunking it across multiple write operations,',
      params: ['service', 'characteristic', 'value', 'options'],
      returns: true,
      throws: [
        '{BeacioError} `WRITE_INCOMPLETE` -- partial write after chunk retries exhausted',
        '{BeacioError} `DEVICE_DISCONNECTED` -- disconnected during write',
      ],
      examples: 0,
      textSha256: '6a20a6773a65f6ef335c48be1dc01e1ef8b1795f4e2a500e64fcbd8d2d2da04f',
    },
  ],
  writeLarge: [
    {
      call: "device.writeLarge('heart_rate', 'heart_rate_control_point', new Uint8Array([1]))",
      summary: 'Write a large payload by chunking it across multiple write operations.',
      params: ['service', 'characteristic', 'value', 'options'],
      returns: true,
      throws: [
        '{BeacioError} `WRITE_INCOMPLETE` -- not all bytes were transferred',
        '{BeacioError} `DEVICE_DISCONNECTED` -- disconnected during write',
      ],
      examples: 0,
      textSha256: '33de16bfd7c7bc91b6fd3862c4ac28ff7621a28c173501659ff835ab6306ce77',
    },
  ],
  writeWithoutResponse: [
    {
      call: "device.writeWithoutResponse('heart_rate', 'heart_rate_control_point', new Uint8Array([1]))",
      summary: 'Write a value to a characteristic without waiting for acknowledgment (fire-and-forget).',
      params: ['service', 'characteristic', 'value', 'options'],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: 'bab69877ac44ccdc9f9d525b9f44d9bd7f8b7c0e76c5e578aa5efe28e6dda241',
    },
  ],
  getWriteLimits: [
    {
      call: 'device.getWriteLimits()',
      summary: 'Return the platform-reported writable payload limits and negotiated ATT MTU.',
      params: [],
      returns: true,
      throws: [
        '{BeacioError} `DEVICE_DISCONNECTED` -- not connected',
      ],
      examples: 0,
      textSha256: '4bb5f6ba95db46e2d982d1bb2f5fe40855cc0ab8490cb3d57de62d3ce2c341a9',
    },
  ],
  getMtu: [
    {
      call: 'device.getMtu()',
      summary: 'Return the negotiated ATT MTU when the underlying platform exposes it.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '8ac57554fb9405ff8b031c2a4fe8508a30af960dd028520fdb0a36d9b9e4302c',
    },
  ],
  writeAuto: [
    {
      call: "device.writeAuto('heart_rate', 'heart_rate_control_point', new Uint8Array([1]))",
      summary: 'Smart write that automatically decides between single-packet and fragmented writes.',
      params: ['service', 'characteristic', 'value', 'options'],
      returns: true,
      throws: [
        '{BeacioError} `WRITE_INCOMPLETE` -- partial write after chunk retries exhausted',
        '{BeacioError} `DEVICE_DISCONNECTED` -- disconnected during write',
      ],
      examples: 0,
      textSha256: '3d9b2a6ad0219445e6c5370d58b41c9a40a2858cf4400e45e7026d71efbcbde0',
    },
  ],
  subscribe: [
    {
      call: "device.subscribe('heart_rate', 'heart_rate_measurement', () => {})",
      summary: 'Subscribe to characteristic notifications. Return an unsubscribe function.',
      params: ['service', 'characteristic', 'callback', 'options'],
      returns: true,
      throws: [],
      examples: 1,
      textSha256: '120784037e4a788e94a1e30a6369d42ff9a4cae630dbd7787b3f8741a992a0ea',
    },
  ],
  subscribeAsync: [
    {
      call: "device.subscribeAsync('heart_rate', 'heart_rate_measurement', () => {})",
      summary: 'Subscribe to characteristic notifications with awaitable setup.',
      params: ['service', 'characteristic', 'callback', 'options'],
      returns: true,
      throws: [
        '{BeacioError} `CHARACTERISTIC_NOT_NOTIFIABLE` -- characteristic does not support notify',
        '{BeacioError} `DEVICE_DISCONNECTED` -- not connected',
      ],
      examples: 0,
      textSha256: 'be5dd7754644346c1817e67b116c7cc6fcbde05606f7f9d55716849d24257f26',
    },
  ],
  onCharacteristicOverflow: [
    {
      call: "device.onCharacteristicOverflow('heart_rate', 'heart_rate_measurement', () => {})",
      summary: 'Observe NATIVE notification-queue overflows for a characteristic. Returns an',
      params: ['service', 'characteristic', 'listener'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '80b0f7c4943da1fec7b65cd51cb5c44e46e014b7676b0897c45982a88ec9df82',
    },
  ],
  notifications: [
    {
      call: "device.notifications('heart_rate', 'heart_rate_measurement')",
      summary: 'Async iterator for characteristic notifications. Use with `for await...of`.',
      params: ['service', 'characteristic', 'options'],
      returns: true,
      throws: [],
      examples: 1,
      textSha256: 'f8539c3eaac90acbab6e6d1556efc91b8e2f54531e871c8774153ec04b5c19ef',
    },
  ],
  watchAdvertisements: [
    {
      call: 'device.watchAdvertisements()',
      summary: 'Start watching for BLE advertisements from this device.',
      params: [],
      returns: false,
      throws: [
        '{BeacioError} `GATT_OPERATION_FAILED` -- platform does not support watchAdvertisements',
      ],
      examples: 0,
      textSha256: '4b4f5db2f08932af0a1a5874d6a0fbe2b6c13beac8c832ef56cb8d717fa1cf27',
    },
  ],
  unwatchAdvertisements: [
    {
      call: 'device.unwatchAdvertisements()',
      summary: 'Stop watching for BLE advertisements from this device.',
      params: [],
      returns: false,
      throws: [
        '{BeacioError} `GATT_OPERATION_FAILED` -- platform does not support unwatchAdvertisements',
      ],
      examples: 0,
      textSha256: 'a6f6a16766f7395f44de02c979b7500f4e7b66d7bac032f07d80590cc5ec6135',
    },
  ],
  forget: [
    {
      call: 'device.forget()',
      summary: 'Request the browser to forget this device and revoke its permissions.',
      params: [],
      returns: false,
      throws: [
        '{BeacioError} `GATT_OPERATION_FAILED` -- platform does not support forget',
      ],
      examples: 0,
      textSha256: 'ead359e0ddb624b0a930317db67dda2b589e94437cfd8e8f112374b869f09322',
    },
  ],
  getPrimaryServices: [
    {
      call: 'device.getPrimaryServices()',
      summary: 'Discover all primary GATT services on the connected device.',
      params: [],
      returns: true,
      throws: [
        '{BeacioError} `DEVICE_DISCONNECTED` -- not connected',
      ],
      examples: 0,
      textSha256: '9c276e73c1d4a847f81f922b5c2f2cef807241050d74f07afe74eecd69bb7127',
    },
  ],
  getEffectiveMtu: [
    {
      call: 'device.getEffectiveMtu()',
      summary: 'Return the effective ATT MTU, guaranteed non-null.',
      params: [],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '6d96f65f1ef928af2cb30f572bde7fa5984b1214a0fa8c52f44c47257a82a29b',
    },
  ],
  getLastDisconnectReason: [
    {
      call: 'device.getLastDisconnectReason()',
      summary: 'Return the reason for the most recent disconnection, or `null` if the device',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '3ddff838c66531085b2c0afb1e9b57a6e348478add476a1beb54cfb08ecd1f6d',
    },
  ],
  getActiveSubscriptions: [
    {
      call: 'device.getActiveSubscriptions()',
      summary: 'Return a snapshot of all active notification subscriptions on this device.',
      params: [],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '75466e55e759da6fdaa4ee8bd614b4e874e36f2e6c49f6aa27fcaa81d1d16c3d',
    },
  ],
  on: [
    {
      call: "device.on('reconnected', () => {})",
      summary: 'Register a listener for device lifecycle events. Return an unsubscribe function.',
      params: ['event', 'fn'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '1f1c013455965ba4660f5d487f0c733ddea97d0548029f935385da90280e765c',
    },
    {
      call: "device.on('disconnected', () => {})",
      summary: 'Register a listener for device lifecycle events. Return an unsubscribe function.',
      params: ['event', 'fn'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '1f1c013455965ba4660f5d487f0c733ddea97d0548029f935385da90280e765c',
    },
    {
      call: "device.on('queue-overflow', () => {})",
      summary: 'Register a listener for device lifecycle events. Return an unsubscribe function.',
      params: ['event', 'fn'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '1f1c013455965ba4660f5d487f0c733ddea97d0548029f935385da90280e765c',
    },
    {
      call: "device.on('subscription-lost', () => {})",
      summary: 'Register a listener for device lifecycle events. Return an unsubscribe function.',
      params: ['event', 'fn'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '1f1c013455965ba4660f5d487f0c733ddea97d0548029f935385da90280e765c',
    },
  ],
  off: [
    {
      call: "device.off('reconnected', () => {})",
      summary: 'Remove a previously registered event listener. No-op if the listener is not found.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '071ed63b6afa79b80596758b855f43a5cb486a5bc478b3fce7f88038cb8591e0',
    },
    {
      call: "device.off('disconnected', () => {})",
      summary: 'Remove a previously registered event listener. No-op if the listener is not found.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '071ed63b6afa79b80596758b855f43a5cb486a5bc478b3fce7f88038cb8591e0',
    },
    {
      call: "device.off('queue-overflow', () => {})",
      summary: 'Remove a previously registered event listener. No-op if the listener is not found.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '071ed63b6afa79b80596758b855f43a5cb486a5bc478b3fce7f88038cb8591e0',
    },
    {
      call: "device.off('subscription-lost', () => {})",
      summary: 'Remove a previously registered event listener. No-op if the listener is not found.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '071ed63b6afa79b80596758b855f43a5cb486a5bc478b3fce7f88038cb8591e0',
    },
  ],
  addErrorListener: [
    {
      call: 'device.addErrorListener(() => {})',
      summary: 'Register a global error listener for this device. Receives errors from internal',
      params: ['listener'],
      returns: true,
      throws: [],
      examples: 0,
      textSha256: '8d7c39494bfdcf02b4cebb6aa629fbb027a8cd305598cc2e8b0dcce0ee9b759f',
    },
  ],
  removeErrorListener: [
    {
      call: 'device.removeErrorListener(() => {})',
      summary: 'Remove a previously registered error listener.',
      params: [],
      returns: false,
      throws: [],
      examples: 0,
      textSha256: '0248bb48e1c2788abc3d37ea45040b6fe8d14d41f4537914b4cbe4121f706100',
    },
  ],
};

/** The class row: hover on `BeacioDevice` in `declare const device: BeacioDevice`. */
export const CLASS_DOC: DocRow = {
  call: 'declare const device: BeacioDevice',
  summary: 'Represents a connected BLE device. Provides methods to read, write,',
  params: [],
  returns: false,
  throws: [],
  examples: 1,
  textSha256: '1a01c4d0c263af3f0b1d472f201acfc9cfd32c03bc82ca10fc1c9149c9c47092',
};

/** The `name` property row: hover on `device.name`. */
export const NAME_DOC: DocRow = {
  call: 'device.name',
  summary: 'Device name, mirroring the WebIDL `DOMString?` shape: null when the',
  params: [],
  returns: false,
  throws: [],
  examples: 0,
  textSha256: '1c31335c350037e12843bc6b7f7d4d0bd8f2663c5d71bf9aff6e3d05f5ca774a',
};
