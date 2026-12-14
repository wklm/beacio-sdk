import { BeacioDeviceConnectionApi } from './device-connection-api';
import type { ErrorListener, Listener } from './device';
import type {
  ActiveSubscription,
  DisconnectReason,
  NotificationCallback,
  NotificationOptions,
  SubscribeOptions,
} from './types';

/**
 * The notification, event, discovery and listener members of BeacioDevice, as abstract
 * declarations that carry their API docs. BeacioDevice extends this class directly. tsc reports
 * TS2515, TS2654 or TS2655 (by how many are missing) when a non-abstract subclass leaves one of
 * these abstract members unimplemented. The emitted .d.ts keeps these docs, and TypeScript's
 * hover shows them on those BeacioDevice members that carry no JSDoc of their own
 * (tests/device-dts-docs.test.ts reads that hover text from the built declarations).
 */
export abstract class BeacioDeviceEventsApi extends BeacioDeviceConnectionApi {
  /**
   * Subscribe to characteristic notifications. Return an unsubscribe function.
   *
   * **Notification deduplication:** Multiple callbacks on the same characteristic share
   * a single native BLE listener. The first `subscribe()` call starts notifications;
   * subsequent calls just add callbacks. The native listener stops only when all
   * callbacks are unsubscribed.
   *
   * **Auto-recovery:** By default (`autoRecover: true`), subscriptions are automatically
   * re-established after reconnection. The callback continues receiving values
   * transparently after the device reconnects.
   *
   * **Error handling:** Setup errors are delivered via `options.onError` (not thrown),
   * since `subscribe()` returns synchronously. Use {@link subscribeAsync} if you need
   * to `await` setup completion and catch errors directly.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param callback - Function called with each notification `DataView` value.
   * @param options - Auto-recovery and error handling options.
   * @returns Unsubscribe function -- call it to stop receiving notifications.
   *
   * @example
   * ```typescript
   * const unsub = device.subscribe('heart_rate', 'heart_rate_measurement', (data) => {
   *   console.log(`Heart rate: ${data.getUint8(1)} BPM`)
   * })
   *
   * // Later: stop notifications
   * unsub()
   * ```
   *
   * @see {@link subscribeAsync} for awaitable setup with error throwing
   * @see {@link notifications} for async iterator interface
   * @see {@link SubscribeOptions}
   */
  abstract subscribe(service: string, characteristic: string, callback: NotificationCallback, options?: SubscribeOptions): () => void;

  /**
   * Subscribe to characteristic notifications with awaitable setup.
   *
   * Unlike {@link subscribe}, this method awaits the native notification setup and
   * throws on failure instead of routing errors to `onError`. The returned promise
   * resolves with an unsubscribe function once notifications are active.
   *
   * Shares the same underlying notification state as `subscribe()` -- multiple
   * callbacks on the same characteristic share one native listener.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param callback - Function called with each notification value.
   * @param options - Auto-recovery options. `onError` is NOT called (errors are thrown).
   * @returns Unsubscribe function (resolves only after setup completes).
   *
   * @throws {BeacioError} `CHARACTERISTIC_NOT_NOTIFIABLE` -- characteristic does not support notify
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- not connected
   *
   * @see {@link subscribe} for fire-and-forget subscription
   * @see {@link notifications} for async iterator interface
   */
  abstract subscribeAsync(
    service: string,
    characteristic: string,
    callback: NotificationCallback,
    options?: SubscribeOptions,
  ): Promise<() => void>;

  /**
   * Observe NATIVE notification-queue overflows for a characteristic. Returns an
   * unsubscribe function synchronously (like {@link subscribe}); the underlying
   * characteristic lookup + listener attach happen asynchronously.
   *
   * Safari's bounded Swift `EventQueue` evicts notifications under sustained
   * high-frequency load rather than letting the page silently miss samples; the
   * polyfill re-surfaces each eviction as a `beacio:overflow` `CustomEvent`
   * dispatched on the underlying `BluetoothRemoteGATTCharacteristic`. This method
   * resolves that characteristic (via the same cached lookup `read`/`subscribe`
   * use) and forwards each `beacio:overflow` event to `listener`. The
   * `CustomEvent.detail` carries the eviction metadata (`evictedCount`,
   * `queueCapacity`, `seq`, `timestamp`); `@beacio/core/profiles` decodes it into a
   * typed {@link NativeOverflowEvent} for you. The recommended response is a
   * fresh `read()` to resynchronise any UI that was tracking the last notified
   * value.
   *
   * Profile overflow decoding treats omitted, malformed, negative, fractional, nonfinite,
   * unsafe or throwing fields as `undefined`. Valid nonnegative safe integers, including zero,
   * remain numbers in the public `NativeOverflowEvent`. This does not merge native eviction,
   * coalescing and actual lost-sample counts.
   *
   * This is distinct from `notifications().onOverflow` /
   * `on('queue-overflow')`, which report the *JS* async-iterator queue (see
   * {@link QueueOverflowEvent}). On browser stacks that never emit
   * `beacio:overflow` (Chrome/Edge), the listener simply never fires.
   *
   * Setup errors (e.g. not connected) are routed to any registered
   * {@link addErrorListener} — never thrown — since this returns synchronously.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param listener - Called with the raw `beacio:overflow` event on each overflow.
   * @returns Unsubscribe function -- detaches the underlying event listener
   *   (also cancels a still-pending attach).
   *
   * @see {@link NativeOverflowEvent}
   * @see {@link decodeNativeOverflow}
   * @see {@link subscribe}
   */
  abstract onCharacteristicOverflow(
    service: string,
    characteristic: string,
    listener: (event: Event) => void,
  ): () => void;

  /**
   * Async iterator for characteristic notifications. Use with `for await...of`.
   *
   * **Overflow strategies:** When the consumer cannot keep up with incoming notifications,
   * the internal queue fills up. Choose a strategy via `options.overflowStrategy`:
   * - `'error'` (default) -- Throw `GATT_OPERATION_FAILED` and terminate the iterator
   * - `'drop-oldest'` -- Discard the oldest buffered value (lossy FIFO)
   * - `'drop-newest'` -- Discard the incoming value (backpressure)
   *
   * **Reconnect behavior:** On unexpected disconnect, the iterator pauses (does not
   * terminate) and waits for auto-reconnect to complete. Subscriptions are auto-recovered
   * and the iterator resumes yielding values transparently. On intentional disconnect,
   * the iterator terminates.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param options - Queue size, overflow strategy, and overflow callback.
   * @returns Async iterable of `DataView` notification values.
   *
   * @example
   * ```typescript
   * for await (const data of device.notifications('heart_rate', 'heart_rate_measurement')) {
   *   console.log('BPM:', data.getUint8(1))
   * }
   *
   * // With overflow handling
   * const stream = device.notifications('environmental_sensing', 'temperature', {
   *   maxQueueSize: 64,
   *   overflowStrategy: 'drop-oldest',
   *   onOverflow: (e) => console.warn(`Dropped ${e.droppedCount} values`),
   * })
   * ```
   *
   * @see {@link subscribe} for callback-based notifications
   * @see {@link NotificationOptions}
   * @see {@link NotificationOverflowStrategy}
   */
  abstract notifications(service: string, characteristic: string, options?: NotificationOptions): AsyncIterable<DataView>;

  /**
   * Start watching for BLE advertisements from this device.
   * Not supported on all platforms.
   *
   * @throws {BeacioError} `GATT_OPERATION_FAILED` -- platform does not support watchAdvertisements
   */
  abstract watchAdvertisements(): Promise<void>;

  /**
   * Stop watching for BLE advertisements from this device.
   *
   * @throws {BeacioError} `GATT_OPERATION_FAILED` -- platform does not support unwatchAdvertisements
   */
  abstract unwatchAdvertisements(): Promise<void>;

  /**
   * Request the browser to forget this device and revoke its permissions.
   * After calling, the device must be re-selected via `requestDevice()`.
   *
   * @throws {BeacioError} `GATT_OPERATION_FAILED` -- platform does not support forget
   */
  abstract forget(): Promise<void>;

  /**
   * Discover all primary GATT services on the connected device.
   * Results are cached until disconnect.
   *
   * @returns Array of `BluetoothRemoteGATTService` objects.
   * @throws {BeacioError} `DEVICE_DISCONNECTED` -- not connected
   */
  abstract getPrimaryServices(): Promise<Array<BluetoothRemoteGATTService>>;

  /**
   * Return the effective ATT MTU, guaranteed non-null.
   * Falls back through: reported MTU > withResponse + 3 > withoutResponse + 3 > 23 (BLE default).
   *
   * @returns MTU value in bytes (minimum 23).
   *
   * @see {@link getMtu} for nullable version
   * @see {@link getWriteLimits} for full limit details
   */
  abstract getEffectiveMtu(): Promise<number>;

  /**
   * Return the reason for the most recent disconnection, or `null` if the device
   * has never disconnected during this session.
   *
   * @see {@link DisconnectReason}
   */
  abstract getLastDisconnectReason(): DisconnectReason | null;

  /**
   * Return a snapshot of all active notification subscriptions on this device.
   * Includes both currently active native subscriptions and those registered
   * for auto-recovery after reconnection.
   *
   * @returns Array of {@link ActiveSubscription} snapshots.
   */
  abstract getActiveSubscriptions(): Array<ActiveSubscription>;

  /**
   * Register a listener for device lifecycle events. Return an unsubscribe function.
   *
   * **Events:**
   * - `'disconnected'` -- Fired on any disconnect (intentional or unexpected), with reason.
   * - `'reconnected'` -- Fired after a successful connection while reconnect recovery listeners are registered.
   * - `'queue-overflow'` -- Fired when a notification queue exceeds its max size.
   * - `'subscription-lost'` -- Fired when a subscription cannot be recovered after reconnect.
   *
   * @param event - Event name.
   * @param fn - Listener function.
   * @returns Unsubscribe function.
   */
  abstract on(event: 'reconnected', fn: Listener): () => void;

  /** Remove a previously registered event listener. No-op if the listener is not found. */
  abstract off(event: 'reconnected', fn: Listener): void;

  /**
   * Register a global error listener for this device. Receives errors from internal
   * operations (notification recovery, listener failures, auto-reconnect exhaustion).
   *
   * @param listener - Error callback with error and context.
   * @returns Unsubscribe function.
   */
  abstract addErrorListener(listener: ErrorListener): () => void;

  /** Remove a previously registered error listener. */
  abstract removeErrorListener(listener: ErrorListener): void;
}
