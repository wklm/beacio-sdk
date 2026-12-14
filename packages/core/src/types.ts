/**
 * Runtime platform where Beacio is executing.
 *
 * - `'auto'` -- Sentinel: resolve the real platform at runtime via {@link detectPlatform}.
 *   This is the default value of {@link BeacioOptions.platform}; it never appears as a
 *   resolved `Beacio.platform` value (that is always one of the three concrete states below).
 * - `'safari-extension'` -- iOS Safari with the Beacio extension installed
 * - `'native'` -- Browser with built-in Web Bluetooth (Chrome, Edge, etc.)
 * - `'unsupported'` -- No Web Bluetooth capability detected
 */
export type Platform = 'auto' | 'safari-extension' | 'native' | 'unsupported';

/**
 * Configuration options for the {@link Beacio} constructor.
 *
 * All fields are required with documented sentinel defaults so the public surface has
 * no optional arguments. {@link DEFAULT_BEACIO_OPTIONS} is the canonical sentinel bag —
 * pass it (optionally spread with overrides) rather than constructing a partial object.
 */
export interface BeacioOptions {
  /**
   * Force a specific platform, or `'auto'` to auto-detect via {@link detectPlatform}.
   * Sentinel: `'auto'` (auto-detect).
   */
  platform: Platform;
  /**
   * Maximum concurrently connected SDK-managed devices for this Beacio instance.
   * Throws `CONNECTION_LIMIT_REACHED` when exceeded. Sentinel: `0` (unlimited).
   */
  maxConnections: number;
  /**
   * Service UUIDs to seed the instance-wide optionalServices registry once, so
   * they are merged into every {@link Beacio.requestDevice} call's effective
   * `optionalServices` without per-call boilerplate. Accepts names (`'battery_service'`),
   * 4/8-hex, or full 128-bit UUIDs — each is resolved via {@link resolveUUID} and
   * de-duped. Equivalent to calling {@link Beacio.registerServices} in the constructor.
   * This NEVER widens the device picker (it does not touch `filters` or synthesize
   * `acceptAllDevices`) — it only declares post-connection GATT access intent.
   * Sentinel: `[]` (none).
   */
  defaultOptionalServices: Array<string>;
}

/**
 * Canonical sentinel {@link BeacioOptions} bag. Pass this (optionally spread with
 * overrides) to the {@link Beacio} constructor instead of building a partial object:
 * `new Beacio({ ...DEFAULT_BEACIO_OPTIONS, maxConnections: 4 })`. Each field carries
 * the documented default: `'auto'` platform detection, `0` (unlimited) connections,
 * and an empty default-optional-services registry.
 */
export const DEFAULT_BEACIO_OPTIONS: BeacioOptions = {
  platform: 'auto',
  maxConnections: 0,
  defaultOptionalServices: [],
};

export * from './background-sync-types';
export * from './peripheral-types';

/**
 * Filter criteria for BLE device discovery. Within a single filter, all specified
 * fields must match (AND logic). Multiple filters in `RequestDeviceOptions.filters`
 * are OR-combined.
 */
export interface BluetoothLEScanFilter {
  /** Service UUIDs the device must advertise. Accepts names, 4/8-hex, or full 128-bit UUIDs. */
  services?: Array<string>;
  /** Exact device name to match (case-sensitive). */
  name?: string;
  /** Match devices whose name starts with this prefix (case-sensitive). */
  namePrefix?: string;
  /** Filter by manufacturer-specific data. */
  manufacturerData?: Array<{ companyIdentifier: number; dataPrefix?: BufferSource }>;
  /** Filter by service data. */
  serviceData?: Array<{ service: string; dataPrefix?: BufferSource }>;
}

/**
 * Options for `requestDevice()`. Define which BLE devices appear in the picker.
 *
 * **Filter semantics:**
 * - `filters` array entries are OR-combined (device matches if ANY filter matches)
 * - Within a single filter, all specified fields are AND-combined (device must match ALL)
 * - `exclusionFilters` are applied after `filters` to remove unwanted devices
 * - `acceptAllDevices: true` cannot be combined with `filters`
 *
 * **Service access:** Only services listed in `filters[].services` or `optionalServices`
 * can be accessed after connection. `optionalServices` does NOT affect the device picker --
 * it only declares post-connection GATT access intent.
 *
 * @see {@link BluetoothLEScanFilter}
 */
export interface RequestDeviceOptions {
  /** Device filters. OR-combined; within each filter, fields are AND-combined. */
  filters?: Array<BluetoothLEScanFilter>;
  /** Filters applied after `filters` to exclude specific devices from results. */
  exclusionFilters?: Array<BluetoothLEScanFilter>;
  /** Additional service UUIDs the app needs access to post-connection (does NOT affect picker). */
  optionalServices?: Array<string>;
  /** Manufacturer data IDs to request access to post-connection. */
  optionalManufacturerData?: Array<number>;
  /** Accept any device without filtering. Cannot be combined with `filters`. */
  acceptAllDevices?: boolean;
}

/** Emitted when the notification queue exceeds `maxQueueSize`. */
export interface QueueOverflowEvent {
  /** Service UUID of the overflowing characteristic. */
  service: string;
  /** Characteristic UUID of the overflowing notification stream. */
  characteristic: string;
  /** The overflow strategy in effect when the overflow occurred. */
  strategy: NotificationOverflowStrategy;
  /** Maximum queue size that was exceeded. */
  queueSize: number;
  /** Cumulative count of dropped notifications since the subscription started. */
  droppedCount: number;
}

/**
 * Eviction metadata for a NATIVE notification-queue overflow, decoded from the
 * `beacio:overflow` CustomEvent the polyfill dispatches on a
 * `BluetoothRemoteGATTCharacteristic` when Safari's bounded Swift `EventQueue`
 * evicts notifications under sustained high-frequency load.
 *
 * **Distinct from {@link QueueOverflowEvent}.** That event describes the *JS*
 * `device.notifications()` async-iterator queue overflowing (a client-side
 * backpressure mechanism the page configures). This event describes the
 * *native* bridge's own bounded queue dropping samples before they ever reach
 * JS — so the page learns it has a silent gap in its
 * `characteristicvaluechanged` stream and can re-read to resynchronise. The
 * fields differ accordingly; do not conflate the two.
 *
 * Each field is `undefined` only if the native bridge omitted it from the
 * signal (a forward-compat guard); a conforming bridge always supplies all four.
 *
 * @see {@link BeacioDevice.onCharacteristicOverflow}
 */
export interface NativeOverflowEvent {
  /** Lost values for this characteristic, including replacements. Missing means unknown. */
  lostCount?: number;
  /** Number of notifications the native queue evicted in this overflow. */
  evictedCount?: number;
  /** Capacity of the native bounded queue that was exceeded. */
  queueCapacity?: number;
  /** Next expected notification sequence number, so the page can quantify the gap. */
  seq?: number;
  /** Epoch-millis timestamp the native bridge stamped on the overflow. */
  timestamp?: number;
}

/** Context information attached to device-level error events. */
export interface DeviceErrorContext {
  /** The operation that triggered the error (e.g. `'device.subscribe.onError'`, `'notification.recover'`). */
  operation: string;
  /** Service UUID involved in the failed operation, when applicable. */
  service?: string;
  /** Characteristic UUID involved in the failed operation, when applicable. */
  characteristic?: string;
  /** Additional diagnostic details. */
  details?: { [key: string]: string | number | boolean | null };
}

/**
 * Reason for a device disconnection.
 *
 * - `'intentional'` -- `disconnect()` was called by the application
 * - `'unexpected'` -- Connection dropped (out of range, device powered off, etc.)
 * - `'service-change'` -- Device's GATT database changed (firmware update, etc.)
 */
export type DisconnectReason = 'intentional' | 'unexpected' | 'service-change';

/**
 * Backoff parameters for automatic reconnection after unexpected disconnects.
 *
 * **Backoff formula:** `delay = min(initialDelayMs * backoffMultiplier^(attempt-1), maxDelayMs)`
 *
 * @see {@link ConnectOptions.autoReconnect}
 */
export interface AutoReconnectOptions {
  /** Maximum reconnection attempts before giving up. Defaults to Infinity. */
  maxAttempts?: number;
  /** Initial delay in ms before first reconnection attempt. Defaults to 1000. */
  initialDelayMs?: number;
  /** Maximum delay in ms between attempts (exponential backoff cap). Defaults to 30000. */
  maxDelayMs?: number;
  /** Backoff multiplier applied after each failed attempt. Defaults to 2. */
  backoffMultiplier?: number;
}

/**
 * Configuration for the transparent foreground auto-reconnect supervisor that
 * `@beacio/core/auto` layers over the polyfilled `navigator.bluetooth` (REQ-SDK-13).
 *
 * Unlike {@link AutoReconnectOptions}, this is read by the auto-install shim — NOT
 * by {@link ConnectOptions} — so raw-`navigator.bluetooth` consumers get foreground
 * reconnection + subscription recovery WITHOUT instantiating `Beacio` or rewriting
 * `requestDevice`. The supervisor is **default-on for the beacio runtime** and a
 * no-op everywhere else (native Chrome/Edge, the unsupported stub).
 *
 * Set it before the first `requestDevice()` by assigning `window.beacioAutoReconnect`:
 * ```js
 * // tune the backoff
 * window.beacioAutoReconnect = { initialDelayMs: 500, maxDelayMs: 10000 };
 * // or opt out entirely
 * window.beacioAutoReconnect = { enabled: false };
 * ```
 *
 * @see {@link AutoReconnectOptions} for the backoff-field semantics
 */
export interface RawAutoReconnectConfig extends AutoReconnectOptions {
  /**
   * Master switch for the auto-install supervisor. Defaults to `true` (on for the
   * beacio runtime). Set `false` to keep the legacy raw behavior (the app's own
   * `gattserverdisconnected` handler runs and nothing reconnects for it).
   */
  enabled?: boolean;
}

/**
 * Options for `device.connect()`.
 *
 * @see {@link AutoReconnectOptions}
 */
export interface ConnectOptions {
  /**
   * Automatically reconnect on unexpected disconnects using exponential backoff.
   * Pass `true` for defaults (1s initial, 30s max, 2x multiplier, infinite attempts)
   * or an {@link AutoReconnectOptions} object to customize.
   * Auto-reconnect is stopped by calling `disconnect()`, reaching `maxAttempts`,
   * or calling `connect()` again with new options.
   */
  autoReconnect?: boolean | AutoReconnectOptions;
}

/** Emitted when a subscription could not be recovered after reconnection (e.g. characteristic no longer exists). */
export interface SubscriptionLostEvent {
  /** Service UUID of the lost subscription. */
  service: string;
  /** Characteristic UUID of the lost subscription. */
  characteristic: string;
  /** The error that prevented recovery. */
  error: Error;
}

/** Snapshot of an active notification subscription's state. */
export interface ActiveSubscription {
  /** Service UUID this subscription is registered on. */
  service: string;
  /** Characteristic UUID this subscription is receiving notifications from. */
  characteristic: string;
  /** Number of callback functions currently receiving notifications for this characteristic. */
  callbackCount: number;
  /** Whether this subscription will be automatically restored after reconnection. */
  autoRecovering: boolean;
  /** Whether the native BLE notification is currently active on the platform. */
  nativeActive: boolean;
}

/** Options for `device.read()`. */
export interface ReadOptions {
  /** Timeout in ms for the read operation. No timeout if omitted. */
  timeoutMs?: number;
}

/**
 * Write mode for GATT characteristic writes.
 *
 * - `'with-response'` -- Write with acknowledgment (ATT Write Request). Slower but reliable.
 * - `'without-response'` -- Fire-and-forget write (ATT Write Command). Faster but no error feedback.
 */
export type WriteMode = 'with-response' | 'without-response';

/** Options for single-packet `device.write()` operations. */
export interface WriteOptions {
  /** Write mode. Defaults to `'with-response'`. */
  mode?: WriteMode;
  /** Timeout in ms for the write operation. No timeout if omitted. */
  timeoutMs?: number;
}

/**
 * Options for `device.writeLarge()` -- chunked writes without per-chunk retry.
 *
 * **Chunk size determination order:**
 * 1. Explicit `chunkSize` if provided
 * 2. Platform-reported write limits (`getWriteLimits()`)
 * 3. `MTU - 3` (ATT header overhead)
 * 4. 20-byte conservative fallback
 *
 * Steps 1-3 are capped at 512 bytes, the W3C Web Bluetooth §6.4 maximum
 * attribute value length: no conforming transport accepts a longer write value.
 *
 * @see {@link WriteFragmentedOptions} for chunked writes with per-chunk retry
 */
export interface WriteLargeOptions extends WriteOptions {
  /**
   * Explicit chunk size in bytes for segmented writes. Must be a positive
   * integer; a value above 512 (the attribute value cap) is capped to 512.
   * When omitted, SDK uses platform write limits when available.
   */
  chunkSize?: number;
}

/** Result of a `device.writeLarge()` operation. */
export interface WriteLargeResult {
  /** Total bytes successfully written. */
  bytesWritten: number;
  /** Total bytes in the original payload. */
  totalBytes: number;
  /** Chunk size used for segmentation. */
  chunkSize: number;
  /** Number of write operations performed. */
  chunkCount: number;
}

/**
 * Options for `device.writeFragmented()` -- chunked writes with per-chunk retry.
 *
 * Extends {@link WriteLargeOptions} with retry semantics and an explicit MTU override.
 * The MTU-3 formula applies: BLE ATT header = 3 bytes, so max payload = MTU - 3.
 *
 * @see {@link WriteLargeOptions} for chunk size determination order
 * @see {@link WriteAutoOptions} for automatic fragmentation decisions
 */
export interface WriteFragmentedOptions extends WriteLargeOptions {
  /**
   * Optional MTU override. When provided, chunk size becomes `mtu - 3`
   * (capped at 512) unless `chunkSize` is set explicitly.
   */
  mtu?: number;
  /** Retries per chunk before failing the whole write. Defaults to 0 (no retries). */
  maxRetries?: number;
  /** Delay in ms between chunk retries. Defaults to 0. */
  retryDelayMs?: number;
}

/** Result of a `device.writeFragmented()` operation. Extends {@link WriteLargeResult} with retry count. */
export interface WriteFragmentedResult extends WriteLargeResult {
  /** Total number of retries across all chunks. */
  retryCount: number;
}

/** Options for `device.writeAuto()`. Inherits all fragmentation and retry options. */
export type WriteAutoOptions = WriteFragmentedOptions

/** Result of a `device.writeAuto()` operation. Indicates whether fragmentation was used. */
export interface WriteAutoResult extends WriteFragmentedResult {
  /** Whether the payload was split into multiple chunks (true) or sent as a single write (false). */
  fragmented: boolean;
}

/**
 * Platform-reported write payload limits and negotiated ATT MTU.
 * Fields are `null` when the platform does not expose that information.
 *
 * @see {@link BeacioDevice.getWriteLimits}
 */
export interface WriteLimits {
  /** Maximum payload bytes for write-with-response, or `null` if unknown. */
  withResponse: number | null;
  /** Maximum payload bytes for write-without-response, or `null` if unknown. */
  withoutResponse: number | null;
  /** Negotiated ATT MTU in bytes, or `null` if unknown. Max payload = `mtu - 3`. */
  mtu: number | null;
}

/** Callback function invoked with each characteristic notification value. */
export type NotificationCallback = (value: DataView) => void;

/**
 * Strategy for handling notification queue overflow.
 *
 * - `'error'` -- Throw an error and stop the notification stream (fail-fast)
 * - `'drop-oldest'` -- Discard the oldest buffered value to make room (lossy FIFO)
 * - `'drop-newest'` -- Discard the incoming value (backpressure)
 */
export type NotificationOverflowStrategy = 'error' | 'drop-oldest' | 'drop-newest';

/**
 * Options for `device.notifications()` async iterator.
 *
 * @see {@link NotificationOverflowStrategy}
 */
export interface NotificationOptions {
  /**
   * Maximum buffered notification events before overflow handling applies.
   * Defaults to 256. Increase for high-throughput characteristics.
   */
  maxQueueSize?: number;
  /** Strategy for handling overflow. Defaults to `'error'`. */
  overflowStrategy?: NotificationOverflowStrategy;
  /** Callback invoked on every overflow event, regardless of strategy. */
  onOverflow?: (event: QueueOverflowEvent) => void;
}

/**
 * Options for `device.subscribe()` and `device.subscribeAsync()`.
 *
 * @see {@link BeacioDevice.subscribe}
 * @see {@link BeacioDevice.subscribeAsync}
 */
export interface SubscribeOptions {
  /** Automatically re-subscribe after reconnection. Defaults to `true`. */
  autoRecover?: boolean;
  /** Error callback for asynchronous setup failures. Only used by `subscribe()` (not `subscribeAsync()`). */
  onError?: (error: Error) => void;
}
