import type { RetryOptions } from './errors';
import type {
  ConnectOptions,
  ReadOptions,
  WriteAutoOptions,
  WriteAutoResult,
  WriteFragmentedOptions,
  WriteFragmentedResult,
  WriteLargeOptions,
  WriteLargeResult,
  WriteLimits,
  WriteOptions,
} from './types';

/**
 * The connection, read and write members of BeacioDevice, as abstract declarations that carry
 * their API docs. BeacioDevice extends this class through BeacioDeviceEventsApi. tsc reports
 * TS2515, TS2654 or TS2655 (by how many are missing) when a non-abstract subclass leaves one of
 * these abstract members unimplemented. The emitted .d.ts keeps these docs, and TypeScript's
 * hover shows them on those BeacioDevice members that carry no JSDoc of their own
 * (tests/device-dts-docs.test.ts reads that hover text from the built declarations).
 */
export abstract class BeacioDeviceConnectionApi {
  /**
   * Connect to the device's GATT server. Must be called before any read/write/subscribe
   * operation. No-op if already connected.
   *
   * **Auto-reconnect lifecycle:**
   * Pass `autoReconnect: true` for default exponential backoff (1s initial, 30s max,
   * 2x multiplier, infinite attempts), or pass an {@link AutoReconnectOptions} object
   * to customize. On unexpected disconnect, the SDK automatically retries connection
   * and recovers all subscriptions registered with `autoRecover: true`.
   *
   * When the page becomes visible again, a backoff wait ends and the next attempt starts at
   * once; if it fails, the backoff starts over at `initialDelayMs`. An attempt that ran while
   * the page was hidden, whether it started hidden or visible, and fails after the page became
   * visible is followed by one at once, the same way. While the page stays hidden, attempts keep their schedule. On iOS
   * Safari, a link that drops while the page is suspended is reported when the page is
   * visible again, and the first attempt follows `initialDelayMs` after that event.
   *
   * Auto-reconnect stops when:
   * - `disconnect()` is called (intentional disconnect)
   * - `maxAttempts` is exhausted (emits error via `addErrorListener`)
   * - an attempt is refused with `PERMISSION_DENIED` (Web Bluetooth's `SecurityError`): on beacio, after the user
   *   tapped Stop in the beacio app, a reconnect needs a user gesture. It emits that error via `addErrorListener`
   *   (operation `'device.auto-reconnect'`); call `connect()` from a click or tap handler to reconnect. The page
   *   becoming visible again does not restart a refused loop
   * - `connect({ autoReconnect: ... })` is called again while disconnected and replaces the reconnect config
   *
   * Reconnect options are snapshotted when configured. Finite attempt counts must be nonnegative
   * safe integers; `Infinity` means unlimited and zero means no attempts. Delays accept finite
   * values from zero through `0x7fffffff` ms, including fractions. The multiplier accepts finite
   * nonnegative values, including zero and fractions. The initial delay may exceed the later
   * backoff cap. Derived backoff saturates before multiplication can overflow.
   *
   * Invalid wrapper options reject with `INVALID_PARAMETER` before connecting. Invalid
   * `window.beacioAutoReconnect` options warn and disable the auto supervisor; installation
   * does not throw for malformed numeric settings. `enabled: false` bypasses unused knobs.
   *
   * @param options - Connection options including auto-reconnect configuration.
   *
   * @throws {BeacioError} `GATT_OPERATION_FAILED` -- device has no GATT server
   * @throws {BeacioError} `CONNECTION_LIMIT_REACHED` -- `Beacio.maxConnections` exceeded
   * @throws {DOMException} `AbortError` -- the connect was aborted: `disconnect()` was called before
   * it completed, or the underlying `gatt.connect()` rejected with `AbortError`, which is passed
   * through unchanged (not a `BeacioError`; `connectWithRetry` does not retry it)
   *
   * @example
   * ```typescript
   * // Simple connection
   * await device.connect()
   *
   * // With auto-reconnect (default backoff)
   * await device.connect({ autoReconnect: true })
   *
   * // Custom backoff: 500ms initial, 10s max, 3x multiplier, 5 attempts
   * await device.connect({
   *   autoReconnect: {
   *     initialDelayMs: 500,
   *     maxDelayMs: 10000,
   *     backoffMultiplier: 3,
   *     maxAttempts: 5,
   *   },
   * })
   * ```
   *
   * @see {@link ConnectOptions}
   * @see {@link AutoReconnectOptions}
   * @see {@link connectWithRetry}
   */
  abstract connect(options?: ConnectOptions): Promise<void>;

  /**
   * Disconnect from the device, stop auto-reconnect, and clean up all subscriptions.
   * Clears all notification recovery registrations, aborts in-flight writes, and
   * releases the GATT server. Fires `'disconnected'` event with reason `'intentional'`.
   *
   * A pending `connect()` or `connectWithRetry()` rejects at once with an `AbortError`
   * `DOMException`, and `device.connected` stays `false` until a later `connect()` succeeds. If
   * the raw `gatt.connect()` of a pending connect is still in flight, `disconnect()` also calls
   * `gatt.disconnect()` on that GATT server.
   *
   * Safe to call multiple times or when already disconnected.
   */
  abstract disconnect(): void;

  /**
   * Connect with automatic retry.
   * Convenience wrapper that retries `connect()` with exponential backoff while it rejects with a
   * retriable `BeacioError`.
   *
   * Use this for one-shot retry on initial connection. For persistent auto-reconnect
   * after unexpected disconnects, use `connect({ autoReconnect: true })` instead.
   *
   * @param options - Retry options (defaults: 3 attempts, 250ms delay, 1.5x backoff).
   *
   * @throws {BeacioError} Last error from the final failed attempt
   * @throws {DOMException} `AbortError` -- the call was aborted: `disconnect()` was called during an
   * attempt or a backoff wait, or the underlying `gatt.connect()` of an attempt rejected with
   * `AbortError`, which is passed through unchanged (not a `BeacioError`; no further attempt)
   *
   * @see {@link connect}
   */
  abstract connectWithRetry(options?: RetryOptions): Promise<void>;

  /**
   * Read a characteristic value. Return raw `DataView` bytes, or apply a parse
   * function to get a typed result.
   *
   * Service and characteristic names (e.g. `'battery_service'`, `'battery_level'`)
   * are resolved to full 128-bit UUIDs via {@link resolveUUID}.
   *
   * For typed reads, use the overload with a parse function (e.g. from `@beacio/core/profiles`):
   * ```typescript
   * const hr = await device.read('heart_rate', 'heart_rate_measurement', parseHeartRate)
   * console.log(hr.bpm) // typed HeartRateData
   * ```
   *
   * @param service - Service UUID or name (e.g. `'heart_rate'`, `'180d'`).
   * @param characteristic - Characteristic UUID or name (e.g. `'battery_level'`).
   * @param options - Read options including timeout.
   * @returns Raw characteristic value as a `DataView`.
   *
   * @throws {BeacioError} `INVALID_PARAMETER` -- `timeoutMs` is not a finite number above zero and at most `0x7fffffff` ms
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- not connected
   * @throws {BeacioError} `SERVICE_NOT_FOUND` -- service UUID not found on device
   * @throws {BeacioError} `CHARACTERISTIC_NOT_FOUND` -- characteristic UUID not found
   * @throws {BeacioError} `CHARACTERISTIC_NOT_READABLE` -- characteristic does not support read
   * @throws {BeacioError} `TIMEOUT` -- read did not complete within `timeoutMs`
   *
   * @example
   * ```typescript
   * // Raw DataView read
   * const data = await device.read('battery_service', 'battery_level')
   * const level = data.getUint8(0) // 0-100
   *
   * // Typed read with parse function
   * const hr = await device.read('heart_rate', 'heart_rate_measurement', parseHeartRate)
   * console.log(hr.bpm)
   *
   * // With timeout
   * const data = await device.read('battery_service', 'battery_level', { timeoutMs: 5000 })
   * ```
   *
   * @see {@link ReadOptions}
   * @see {@link subscribe} for continuous notifications
   */
  abstract read(service: string, characteristic: string, options?: ReadOptions): Promise<DataView>;

  /**
   * Write a single packet to a characteristic. Default mode is write-with-response
   * (acknowledged). For payloads larger than one ATT packet, use {@link writeLarge},
   * {@link writeFragmented}, or {@link writeAuto}.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param value - Data to write (ArrayBuffer, TypedArray, or DataView).
   * @param options - Write mode and timeout options.
   *
   * @throws {BeacioError} `INVALID_PARAMETER` -- `timeoutMs` is not a finite number above zero and at most `0x7fffffff` ms
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- not connected
   * @throws {BeacioError} `CHARACTERISTIC_NOT_WRITABLE` -- characteristic does not support write
   * @throws {BeacioError} `WRITE_INCOMPLETE` -- disconnected before write completed
   * @throws {BeacioError} `TIMEOUT` -- write did not complete within `timeoutMs`
   *
   * @example
   * ```typescript
   * // Heart Rate Control Point: 0x01 resets Energy Expended (needs an ACK)
   * await device.write('heart_rate', 'heart_rate_control_point', new Uint8Array([0x01]))
   * // Immediate Alert's Alert Level is write-without-response only (0x02 = high alert)
   * await device.write('immediate_alert', 'alert_level', new Uint8Array([0x02]), { mode: 'without-response' })
   * ```
   *
   * @see {@link writeLarge} for chunked writes without retry
   * @see {@link writeFragmented} for chunked writes with per-chunk retry
   * @see {@link writeAuto} for automatic fragmentation decisions
   * @see {@link writeWithoutResponse} for convenience fire-and-forget writes
   */
  abstract write(service: string, characteristic: string, value: BufferSource, options?: WriteOptions): Promise<void>;

  /**
   * Write a large payload by chunking it across multiple write operations,
   * with optional per-chunk retry on failure.
   *
   * **Chunk size determination order:**
   * 1. Explicit `chunkSize` if provided
   * 2. `mtu - 3` if `mtu` option is provided (BLE ATT header = 3 bytes)
   * 3. Platform-reported write limits via `getWriteLimits()`
   * 4. 20-byte conservative fallback
   *
   * Unlike {@link writeLarge}, failed chunks are retried up to `maxRetries` times
   * before the entire operation fails with `WRITE_INCOMPLETE`.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param value - Full payload to write (will be chunked automatically).
   * @param options - Fragmentation, retry, and write mode options.
   * @returns Result with byte counts, chunk info, and total retry count.
   *
   * @throws {BeacioError} `WRITE_INCOMPLETE` -- partial write after chunk retries exhausted
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- disconnected during write
   *
   * @see {@link writeLarge} for chunked writes without retry
   * @see {@link writeAuto} for automatic fragmentation decisions
   * @see {@link WriteFragmentedOptions}
   */
  abstract writeFragmented(
    service: string,
    characteristic: string,
    value: BufferSource,
    options?: WriteFragmentedOptions,
  ): Promise<WriteFragmentedResult>;

  /**
   * Write a large payload by chunking it across multiple write operations.
   * No per-chunk retry -- any chunk failure aborts the entire write.
   *
   * **Chunk size determination order:**
   * 1. Explicit `chunkSize` if provided
   * 2. Platform-reported write limits via `getWriteLimits()`
   * 3. `MTU - 3` (ATT header overhead)
   * 4. 20-byte conservative fallback
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param value - Full payload to write (will be chunked automatically).
   * @param options - Chunk size and write mode options.
   * @returns Result with byte counts and chunk info.
   *
   * @throws {BeacioError} `WRITE_INCOMPLETE` -- not all bytes were transferred
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- disconnected during write
   *
   * @see {@link writeFragmented} for chunked writes with per-chunk retry
   * @see {@link writeAuto} for automatic fragmentation decisions
   * @see {@link WriteLargeOptions}
   */
  abstract writeLarge(
    service: string,
    characteristic: string,
    value: BufferSource,
    options?: WriteLargeOptions,
  ): Promise<WriteLargeResult>;

  /**
   * Write a value to a characteristic without waiting for acknowledgment (fire-and-forget).
   * Convenience wrapper for `write(service, char, value, { mode: 'without-response' })`.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param value - Data to write.
   * @param options - Write options (mode is forced to `'without-response'`).
   *
   * @see {@link write}
   */
  abstract writeWithoutResponse(service: string, characteristic: string, value: BufferSource, options?: Omit<WriteOptions, 'mode'>): Promise<void>;

  /**
   * Return the platform-reported writable payload limits and negotiated ATT MTU.
   *
   * On standard browser Web Bluetooth stacks (Chrome, Edge), these values are typically
   * unavailable and return `null`. The Safari Beacio extension reports actual negotiated values.
   *
   * @returns Object with `withResponse`, `withoutResponse`, and `mtu` fields (each `null` when unavailable).
   *
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- not connected
   *
   * @see {@link WriteLimits}
   * @see {@link getMtu} for just the MTU value
   * @see {@link getEffectiveMtu} for a guaranteed non-null MTU (falls back to 23)
   */
  abstract getWriteLimits(): Promise<WriteLimits>;

  /**
   * Return the negotiated ATT MTU when the underlying platform exposes it.
   * Returns `null` when unavailable. Max write payload = MTU - 3 (ATT header).
   *
   * @see {@link getEffectiveMtu} for a guaranteed non-null value (falls back to 23)
   * @see {@link getWriteLimits} for full write limit details
   */
  abstract getMtu(): Promise<number | null>;

  /**
   * Smart write that automatically decides between single-packet and fragmented writes.
   *
   * If the payload fits within the platform write limit, send it as a single `write()`.
   * Otherwise, delegate to `writeFragmented()` with per-chunk retry support.
   *
   * **Decision logic:**
   * 1. Determine max single-write size (same as chunk size derivation)
   * 2. If `payload.byteLength <= limit`, use single `write()`
   * 3. Otherwise, use `writeFragmented()` and set `result.fragmented = true`
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param value - Data to write (any size).
   * @param options - All fragmentation, retry, and write mode options.
   * @returns Result indicating whether fragmentation was used.
   *
   * @throws {BeacioError} `WRITE_INCOMPLETE` -- partial write after chunk retries exhausted
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- disconnected during write
   *
   * @see {@link write} for single-packet writes
   * @see {@link writeFragmented} for explicit fragmentation
   * @see {@link WriteAutoResult}
   */
  abstract writeAuto(
    service: string,
    characteristic: string,
    value: BufferSource,
    options?: WriteAutoOptions,
  ): Promise<WriteAutoResult>;
}
