import type { RetryOptions } from './errors';
import { BeacioError, DEFAULT_RETRY_OPTIONS, refusesReconnect } from './errors';
import { DeviceGattCache } from './device-gatt-cache';
import { createDeviceLink } from './device-link';
import { BeacioDeviceEventsApi } from './device-events-api';
import { parseTimeoutMs, withOptionalTimeout } from './operation-timeout';
import { WriteChunker } from './write-chunker';
import { NotificationManager } from './notification-manager';
import { parseReconnectOptions, runReconnect } from './reconnect-options';
import type { ResolvedReconnectOptions } from './reconnect-options';
import type { RecoveryEntry } from './notification-manager';
import type {
  ActiveSubscription,
  ConnectOptions,
  DeviceErrorContext,
  DisconnectReason,
  NotificationCallback,
  NotificationOptions,
  QueueOverflowEvent,
  ReadOptions,
  SubscribeOptions,
  SubscriptionLostEvent,
  WriteAutoOptions,
  WriteAutoResult,
  WriteFragmentedOptions,
  WriteFragmentedResult,
  WriteLargeOptions,
  WriteLargeResult,
  WriteLimits,
  WriteOptions,
} from './types';

type DeviceHooks = {
  beforeConnect?: (device: BeacioDevice) => void;
  onConnectionChange?: (device: BeacioDevice) => void;
};

type DisconnectListener = (reason: DisconnectReason) => void;
export type Listener = () => void;
type QueueOverflowListener = (event: QueueOverflowEvent) => void;
type SubscriptionLostListener = (event: SubscriptionLostEvent) => void;
export type ErrorListener = (error: Error, context: DeviceErrorContext) => void;

type DeviceTransportInfo = {
  getMtu?: () => Promise<number | null>;
  getWriteLimits?: () => Promise<Partial<WriteLimits> | null | undefined>;
};

/**
 * Represents a connected BLE device. Provides methods to read, write,
 * and subscribe to GATT characteristics using human-readable UUID names.
 *
 * @example
 * ```typescript
 * const device = await ble.requestDevice({ filters: [{ services: ['heart_rate'] }] })
 * await device.connect()
 *
 * // Read a value
 * const battery = await device.read('battery_service', 'battery_level')
 *
 * // Subscribe to notifications
 * const unsub = device.subscribe('heart_rate', 'heart_rate_measurement', (data) => {
 *   console.log('Heart rate:', data.getUint8(1))
 * })
 *
 * // Cleanup
 * unsub()
 * device.disconnect()
 * ```
 */
export class BeacioDevice extends BeacioDeviceEventsApi {
  readonly id: string;
  /** Device name, mirroring the WebIDL `DOMString?` shape: null when the
   *  device has no name (never undefined). */
  readonly name: string | null;
  readonly raw: BluetoothDevice;

  private readonly link = createDeviceLink();
  private readonly gattCache = new DeviceGattCache(() => this.link.server, () => this.connected);
  private recoveryRegistry = new Map<string, RecoveryEntry>();
  private disconnectListeners = new Set<DisconnectListener>();
  private reconnectedListeners = new Set<Listener>();
  private queueOverflowListeners = new Set<QueueOverflowListener>();
  private subscriptionLostListeners = new Set<SubscriptionLostListener>();
  private errorListeners = new Set<ErrorListener>();
  private reconnectGate: { promise: Promise<void>; resolve: () => void } | null = null;
  private intentionalDisconnect = false;
  private lastDisconnectReason: DisconnectReason | null = null;
  private autoReconnectConfig: ResolvedReconnectOptions | null = null;
  private autoReconnectAbort: AbortController | null = null;
  private readonly writeChunker: WriteChunker;
  private readonly notificationManager: NotificationManager;
  private readonly hooks: DeviceHooks;

  constructor(device: BluetoothDevice, hooks: DeviceHooks = {}) {
    super();
    this.id = device.id;
    this.name = device.name ?? null;
    this.raw = device;
    this.hooks = hooks;

    // AIDEV-NOTE: Write fragmentation + in-flight tracking lives in WriteChunker
    // (cleanup item 144). Deps are bound so the chunker holds no BLE state itself.
    this.writeChunker = new WriteChunker({
      getCharacteristic: (service, characteristic) => this.gattCache.getCharacteristic(service, characteristic),
      emitError: (error, context) => this.emitError(error, context),
      parseTimeoutMs,
      withOptionalTimeout,
      isConnected: () => this.connected,
      getTransport: () => this.raw.gatt as (BluetoothRemoteGATTServer & DeviceTransportInfo) | null,
    });

    // Recovery and characteristic caches are shared by reference. Read the reconnect
    // gate live so disconnect listeners observe it before attempting recovery.
    this.notificationManager = new NotificationManager({
      getCharacteristic: (service, characteristic) => this.gattCache.getCharacteristic(service, characteristic),
      emitError: (error, context) => this.emitError(error, context),
      emitSubscriptionLost: (event) => this.emitSubscriptionLost(event),
      emitQueueOverflow: (event) => this.emitQueueOverflow(event),
      recoveryRegistry: this.recoveryRegistry,
      charCache: this.gattCache.charCache,
      getReconnectGate: () => this.reconnectGate,
      isIntentionalDisconnect: () => this.intentionalDisconnect,
    });

    // Advertisement-discovered devices may lack EventTarget methods.
    if (typeof device.addEventListener === 'function') {
      device.addEventListener('gattserverdisconnected', () => {
        this.handleDisconnect();
      });
    }
  }

  get connected(): boolean {
    return this.link.server?.connected ?? false;
  }

  // Member docs live on the abstract carriers this class extends (device-connection-api.ts,
  // device-events-api.ts); a JSDoc on a member here replaces them in editor hover.
  async connect(options?: ConnectOptions): Promise<void> {
    if (this.connected) {return;}

    // Snapshot new configuration before beginning a connection or replacing a live loop.
    if (options?.autoReconnect !== undefined) {
      let config: ResolvedReconnectOptions | null;
      try {
        config = options.autoReconnect === false ? null
          : parseReconnectOptions(options.autoReconnect === true ? {} : options.autoReconnect);
      } catch (error) {
        throw new BeacioError('INVALID_PARAMETER', error instanceof Error ? error.message : String(error));
      }
      this.autoReconnectAbort?.abort();
      this.autoReconnectConfig = config;
    }

    this.hooks.beforeConnect?.(this);
    const gatt = this.raw.gatt;
    if (!gatt) {throw new BeacioError('GATT_OPERATION_FAILED', 'Device has no GATT server');}
    const reconnectGate = this.reconnectGate;
    const ticket = this.link.begin();

    try {
      await ticket.connect(gatt);
      ticket.check();
      this.lastDisconnectReason = null;

      await ticket.guard(this.notificationManager.recoverSubscriptions(ticket.signal));
      ticket.check();
      this.intentionalDisconnect = false;
      this.fanout(ticket.live(this.reconnectedListeners), undefined, 'device.reconnected-listener');
      this.hooks.onConnectionChange?.(this);
      ticket.check();
    } catch (error) {
      if (ticket.drop()) {this.hooks.onConnectionChange?.(this);}
      throw ticket.failure(error);
    } finally {
      if (this.reconnectGate === reconnectGate) {
        this.reconnectGate = null;
      }
      reconnectGate?.resolve();
    }
  }

  disconnect(): void {
    this.intentionalDisconnect = true;
    this.lastDisconnectReason = 'intentional';
    this.autoReconnectConfig = null;
    this.writeChunker.abortInFlightWrites();
    this.notificationManager.cleanupSubscriptions();
    this.recoveryRegistry.clear();
    if (this.reconnectGate) {
      this.reconnectGate.resolve();
      this.reconnectGate = null;
    }
    this.link.end();
    this.gattCache.resetPrimary();
    this.hooks.onConnectionChange?.(this);
  }

  async connectWithRetry(options: RetryOptions = DEFAULT_RETRY_OPTIONS): Promise<void> {
    await this.link.retry(() => this.connect(), options);
  }

  async read(service: string, characteristic: string, options?: ReadOptions): Promise<DataView>;
  /**
   * Read a characteristic value and apply a parse function to get a typed result.
   *
   * @param service - Service UUID or name.
   * @param characteristic - Characteristic UUID or name.
   * @param parse - Function to transform the raw `DataView` into a typed value.
   * @param options - Read options including timeout.
   * @returns Parsed value of type `T`.
   */
  async read<T>(
    service: string,
    characteristic: string,
    parse: (dv: DataView) => T | Promise<T>,
    options?: ReadOptions,
  ): Promise<T>;
  async read<T = DataView>(
    service: string,
    characteristic: string,
    parseOrOptions?: ((dv: DataView) => T | Promise<T>) | ReadOptions,
    maybeOptions?: ReadOptions,
  ): Promise<DataView | T> {
    const parse = typeof parseOrOptions === 'function' ? parseOrOptions : undefined;
    const options = typeof parseOrOptions === 'function' ? maybeOptions : parseOrOptions;
    const timeoutMs = parseTimeoutMs(options?.timeoutMs);
    const char = await this.gattCache.getCharacteristic(service, characteristic);
    try {
      const value = await withOptionalTimeout(
        char.readValue(),
        timeoutMs,
        'Read timed out',
      );
      return parse ? await parse(value) : value;
    } catch (error) {
      throw BeacioError.from(error);
    }
  }

  async write(service: string, characteristic: string, value: BufferSource, options?: WriteOptions): Promise<void> {
    return this.writeChunker.write(service, characteristic, value, options);
  }

  async writeFragmented(
    service: string,
    characteristic: string,
    value: BufferSource,
    options?: WriteFragmentedOptions,
  ): Promise<WriteFragmentedResult> {
    return this.writeChunker.writeFragmented(service, characteristic, value, options);
  }

  async writeLarge(
    service: string,
    characteristic: string,
    value: BufferSource,
    options?: WriteLargeOptions,
  ): Promise<WriteLargeResult> {
    return this.writeChunker.writeLarge(service, characteristic, value, options);
  }

  async writeWithoutResponse(service: string, characteristic: string, value: BufferSource, options?: Omit<WriteOptions, 'mode'>): Promise<void> {
    return this.writeChunker.writeWithoutResponse(service, characteristic, value, options);
  }

  async getWriteLimits(): Promise<WriteLimits> {
    return this.writeChunker.getWriteLimits();
  }


  async getMtu(): Promise<number | null> {
    return (await this.getWriteLimits()).mtu;
  }

  async writeAuto(
    service: string,
    characteristic: string,
    value: BufferSource,
    options?: WriteAutoOptions,
  ): Promise<WriteAutoResult> {
    return this.writeChunker.writeAuto(service, characteristic, value, options);
  }

  subscribe(service: string, characteristic: string, callback: NotificationCallback, options?: SubscribeOptions): () => void {
    return this.notificationManager.subscribe(service, characteristic, callback, options);
  }

  async subscribeAsync(
    service: string,
    characteristic: string,
    callback: NotificationCallback,
    options?: SubscribeOptions,
  ): Promise<() => void> {
    return this.notificationManager.subscribeAsync(service, characteristic, callback, options);
  }

  onCharacteristicOverflow(
    service: string,
    characteristic: string,
    listener: (event: Event) => void,
  ): () => void {
    let detach: (() => void) | null = null;
    let cancelled = false;

    this.gattCache.getCharacteristic(service, characteristic)
      .then((char) => {
        if (cancelled) {return;}
        char.addEventListener('beacio:overflow', listener);
        detach = () => char.removeEventListener('beacio:overflow', listener);
      })
      .catch((error: unknown) => {
        this.emitError(BeacioError.from(error), {
          operation: 'device.onCharacteristicOverflow',
          service,
          characteristic,
        });
      });

    return () => {
      cancelled = true;
      detach?.();
      detach = null;
    };
  }

  notifications(service: string, characteristic: string, options?: NotificationOptions): AsyncIterable<DataView> {
    return this.notificationManager.notifications(service, characteristic, options);
  }

  async watchAdvertisements(): Promise<void> {
    if (typeof this.raw.watchAdvertisements !== 'function') {
      throw new BeacioError('GATT_OPERATION_FAILED', 'watchAdvertisements is not supported on this device');
    }
    await this.raw.watchAdvertisements();
  }

  async unwatchAdvertisements(): Promise<void> {
    const rawDevice = this.raw as BluetoothDevice & { unwatchAdvertisements?: () => Promise<void> };
    if (typeof rawDevice.unwatchAdvertisements !== 'function') {
      throw new BeacioError('GATT_OPERATION_FAILED', 'unwatchAdvertisements is not supported on this device');
    }
    await rawDevice.unwatchAdvertisements();
  }

  async forget(): Promise<void> {
    if (typeof this.raw.forget !== 'function') {
      throw new BeacioError('GATT_OPERATION_FAILED', 'forget is not supported on this device');
    }
    await this.raw.forget();
  }

  async getPrimaryServices(): Promise<Array<BluetoothRemoteGATTService>> {
    return this.gattCache.getPrimaryServices();
  }

  async getEffectiveMtu(): Promise<number> {
    const limits = await this.getWriteLimits();
    if (typeof limits.mtu === 'number' && limits.mtu > 0) {return limits.mtu;}
    if (typeof limits.withResponse === 'number' && limits.withResponse > 0) {return limits.withResponse + 3;}
    if (typeof limits.withoutResponse === 'number' && limits.withoutResponse > 0) {return limits.withoutResponse + 3;}
    return 23;
  }

  getLastDisconnectReason(): DisconnectReason | null {
    return this.lastDisconnectReason;
  }

  getActiveSubscriptions(): Array<ActiveSubscription> {
    const notificationStates = this.notificationManager.getNotificationStates();
    const keys = new Set<string>([
      ...notificationStates.keys(),
      ...this.recoveryRegistry.keys(),
    ]);

    return [...keys].map((key) => {
      const state = notificationStates.get(key);
      const recoveryEntry = this.recoveryRegistry.get(key);
      const [service, characteristic] = key.split(':');
      return {
        service,
        characteristic,
        callbackCount: state?.callbacks.size ?? recoveryEntry?.callbacks.size ?? 0,
        autoRecovering: recoveryEntry !== undefined,
        nativeActive: state?.nativeActive ?? false,
      };
    });
  }

  on(event: 'reconnected', fn: Listener): () => void;
  on(event: 'disconnected', fn: DisconnectListener): () => void;
  on(event: 'queue-overflow', fn: QueueOverflowListener): () => void;
  on(event: 'subscription-lost', fn: SubscriptionLostListener): () => void;
  on(
    event: 'disconnected' | 'reconnected' | 'queue-overflow' | 'subscription-lost',
    fn: DisconnectListener | Listener | QueueOverflowListener | SubscriptionLostListener,
  ): () => void {
    if (event === 'disconnected') {this.disconnectListeners.add(fn as DisconnectListener);}
    if (event === 'reconnected') {this.reconnectedListeners.add(fn as Listener);}
    if (event === 'queue-overflow') {this.queueOverflowListeners.add(fn as QueueOverflowListener);}
    if (event === 'subscription-lost') {this.subscriptionLostListeners.add(fn as SubscriptionLostListener);}
    return () => { this.off(event as never, fn as never); };
  }

  off(event: 'reconnected', fn: Listener): void;
  off(event: 'disconnected', fn: DisconnectListener): void;
  off(event: 'queue-overflow', fn: QueueOverflowListener): void;
  off(event: 'subscription-lost', fn: SubscriptionLostListener): void;
  off(
    event: 'disconnected' | 'reconnected' | 'queue-overflow' | 'subscription-lost',
    fn: DisconnectListener | Listener | QueueOverflowListener | SubscriptionLostListener,
  ): void {
    if (event === 'disconnected') {this.disconnectListeners.delete(fn as DisconnectListener);}
    if (event === 'reconnected') {this.reconnectedListeners.delete(fn as Listener);}
    if (event === 'queue-overflow') {this.queueOverflowListeners.delete(fn as QueueOverflowListener);}
    if (event === 'subscription-lost') {this.subscriptionLostListeners.delete(fn as SubscriptionLostListener);}
  }

  addErrorListener(listener: ErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => { this.removeErrorListener(listener); };
  }

  removeErrorListener(listener: ErrorListener): void {
    this.errorListeners.delete(listener);
  }

  // --- Private ---

  private handleDisconnect(): void {
    const reason: DisconnectReason = this.intentionalDisconnect ? 'intentional' : 'unexpected';
    this.lastDisconnectReason = reason;
    this.writeChunker.abortInFlightWrites();
    this.notificationManager.suspendSubscriptions();
    this.gattCache.clear();
    this.link.drop();
    this.hooks.onConnectionChange?.(this);

    // Publish the recovery gate before disconnect listeners resume their iterators.
    if (this.recoveryRegistry.size > 0) {
      let gateResolve: (() => void) | undefined = undefined;
      const gatePromise = new Promise<void>((r) => { gateResolve = r; });
      if (gateResolve === undefined) {throw new Error('reconnect gate was not initialized');}
      this.reconnectGate = { promise: gatePromise, resolve: gateResolve };
    }

    for (const fn of this.disconnectListeners) {
      try {
        fn(reason);
      } catch (error) {
        this.emitError(BeacioError.from(error), { operation: 'device.disconnected-listener' });
      }
    }

    // Auto-reconnect on unexpected disconnect
    if (reason === 'unexpected' && this.autoReconnectConfig) {
      this.startAutoReconnect(this.autoReconnectConfig);
    }
  }

  private startAutoReconnect(config: ResolvedReconnectOptions): void {
    this.autoReconnectAbort?.abort();
    const controller = this.link.child();
    this.autoReconnectAbort = controller;
    void runReconnect(config, controller.signal, () => this.connect(), refusesReconnect).then((outcome) => {
      if (controller.signal.aborted) {return;}
      switch (outcome.kind) {
        case 'recovered':
        case 'cancelled':
          return;
        case 'refused':
          // A PERMISSION_DENIED attempt (beacio's gesture refusal after the user's Stop) ends the loop;
          // a connect() from a tap reconnects.
          this.emitError(BeacioError.from(outcome.error), { operation: 'device.auto-reconnect' });
          return;
        case 'exhausted': {
          const attempts = config.attempts.kind === 'unlimited' ? Infinity : config.attempts.count;
          this.emitError(
            new BeacioError('CONNECTION_TIMEOUT', `Auto-reconnect failed after ${attempts} attempts`),
            { operation: 'device.auto-reconnect' },
          );
          return;
        }
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    });
  }

  /**
   * Invoke each listener with `event`, routing any listener exception to
   * {@link emitError} tagged with `operation`. Failures are isolated so one
   * throwing listener does not prevent the rest from running.
   */
  private fanout<T>(listeners: Iterable<(event: T) => void>, event: T, operation: string): void {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (error) {
        this.emitError(BeacioError.from(error), { operation });
      }
    }
  }

  private emitQueueOverflow(event: QueueOverflowEvent): void {
    this.fanout(this.queueOverflowListeners, event, 'device.queue-overflow-listener');
  }

  private emitSubscriptionLost(event: SubscriptionLostEvent): void {
    this.fanout(this.subscriptionLostListeners, event, 'device.subscription-lost-listener');
  }

  private emitError(error: Error, context: DeviceErrorContext): void {
    for (const listener of this.errorListeners) {
      try {
        listener(error, context);
      } catch {
        // Avoid recursive error propagation from error listeners.
      }
    }
  }


}
