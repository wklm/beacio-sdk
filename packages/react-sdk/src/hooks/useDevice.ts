import { useState, useCallback, useEffect, useRef } from 'react';
import { BeacioError, isAbortError } from '@beacio/core';
import type { BeacioDevice } from '@beacio/core';
import type { ConnectionOptions, ConnectionPriority, ConnectionState, UseDeviceReturn } from '../types';

const DEFAULT_RECONNECT_ATTEMPTS = 3;
const DEFAULT_RECONNECT_DELAY = 1000;
const DEFAULT_RECONNECT_BACKOFF = 2;

/**
 * Hook for managing the lifecycle of a specific Bluetooth device.
 *
 * Handles GATT connection, service discovery, disconnect events,
 * and optional auto-reconnect with exponential backoff. Pass `null`
 * when no device has been selected yet.
 *
 * @param device - The {@link BeacioDevice} to manage, or `null`.
 * @param options - Optional auto-reconnect configuration.
 *
 * @example
 * ```tsx
 * import { useBluetooth, useDevice } from '@beacio/react';
 * import type { BeacioDevice } from '@beacio/core';
 *
 * function DevicePanel() {
 *   const { requestDevice } = useBluetooth();
 *   const [device, setDevice] = useState<BeacioDevice | null>(null);
 *   const {
 *     isConnected, isConnecting, error,
 *     connect, disconnect,
 *   } = useDevice(device, { autoReconnect: true });
 *
 *   const handlePair = async () => {
 *     const d = await requestDevice({
 *       filters: [{ services: ['heart_rate'] }],
 *     });
 *     if (d) setDevice(d);
 *   };
 *
 *   return (
 *     <div>
 *       {!device && <button onClick={handlePair}>Pair</button>}
 *       {device && !isConnected && (
 *         <button onClick={connect} disabled={isConnecting}>
 *           {isConnecting ? 'Connecting...' : 'Connect'}
 *         </button>
 *       )}
 *       {isConnected && <button onClick={disconnect}>Disconnect</button>}
 *       {error && <p>Error: {error.message}</p>}
 *     </div>
 *   );
 * }
 * ```
 */
export function useDevice(
  device: BeacioDevice | null,
  options?: ConnectionOptions,
): UseDeviceReturn {
  const [connectionState, setConnectionState] = useState<ConnectionState>(() => (
    device?.connected ? 'connected' : 'disconnected'
  ));
  const [services, setServices] = useState<Array<BluetoothRemoteGATTService>>([]);
  const [error, setError] = useState<BeacioError | null>(null);
  const [autoReconnect, setAutoReconnectState] = useState(options?.autoReconnect ?? false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [isWatchingAdvertisements, setIsWatchingAdvertisements] = useState(false);
  const [connectionPriority, setConnectionPriorityState] = useState<ConnectionPriority | null>(null);

  const reconnectTimeoutRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    onTimeout: () => void;
  } | null>(null);
  const reconnectCancelledRef = useRef(false);
  // The hook's link epoch. disconnect(), a device change and unmount end it (+1). A connect()
  // that settles after the epoch it began in has ended sets no state on an AbortError and no error
  // from its service discovery.
  const linkEpochRef = useRef(0);
  const optionsRef = useRef(options);
  const connectionStateRef = useRef(connectionState);

  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting';

  // Keep refs in sync
  useEffect(() => {
    optionsRef.current = options;
    setAutoReconnectState(options?.autoReconnect ?? false);
  }, [options]);

  useEffect(() => {
    connectionStateRef.current = connectionState;
  }, [connectionState]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current.timer);
      reconnectTimeoutRef.current = null;
    }
  }, []);

  const loadServices = useCallback(async (target: BeacioDevice): Promise<void> => {
    const discoveredServices = await target.getPrimaryServices();
    setServices(discoveredServices);
  }, []);

  const scheduleReconnect = useCallback(function scheduleReconnect(attempt: number) {
    if (!device || !autoReconnect || reconnectCancelledRef.current) {
      return;
    }

    const opts = optionsRef.current;
    const maxAttempts = opts?.reconnectAttempts ?? DEFAULT_RECONNECT_ATTEMPTS;
    if (attempt > maxAttempts) {
      return;
    }

    const baseDelay = opts?.reconnectDelay ?? DEFAULT_RECONNECT_DELAY;
    const multiplier = opts?.reconnectBackoffMultiplier ?? DEFAULT_RECONNECT_BACKOFF;
    const delayMs = baseDelay * Math.max(1, Math.pow(multiplier, attempt - 1));
    opts?.onReconnectAttempt?.(attempt, delayMs);
    setReconnectAttempt(attempt);

    clearReconnectTimer();
    const onTimeout = () => { void (async () => {
      if (reconnectCancelledRef.current) {return;}
      try {
        await device.connect();
        if (!device.connected && connectionStateRef.current !== 'connected') {
          throw new BeacioError('GATT_OPERATION_FAILED', 'Failed to reconnect device');
        }

        setError(null);
        setReconnectAttempt(0);
        setConnectionState('connected');
        loadServices(device).catch(() => {});
        optionsRef.current?.onReconnectSuccess?.(attempt);
      } catch (reconnectError) {
        // An AbortError is a cancelled attempt (device.disconnect() during it): no error,
        // no onReconnectFailure, no retry. The count goes back to 0 only while
        // reconnectTimeoutRef still holds this timer (no later schedule replaced it, no clear
        // removed it).
        if (isAbortError(reconnectError)) {
          if (reconnectTimeoutRef.current?.onTimeout === onTimeout) {setReconnectAttempt(0);}
          return;
        }
        const reconnectFailure = BeacioError.from(reconnectError);
        const willRetry = attempt < maxAttempts;
        setError(reconnectFailure);
        optionsRef.current?.onReconnectFailure?.(reconnectFailure, attempt, willRetry);
        if (willRetry) {
          scheduleReconnect(attempt + 1);
        }
      }
    })(); };
    const timer = setTimeout(onTimeout, delayMs);
    reconnectTimeoutRef.current = { timer, onTimeout };
  }, [autoReconnect, clearReconnectTimer, device, loadServices]);

  const connect = useCallback(async () => {
    if (!device) {
      setError(new BeacioError('INVALID_PARAMETER', 'No device available'));
      return;
    }

    const epoch = linkEpochRef.current;
    reconnectCancelledRef.current = false;
    clearReconnectTimer();

    try {
      setError(null);
      setConnectionState('connecting');
      await device.connect();
      setConnectionState(device.connected ? 'connected' : 'disconnected');
      setReconnectAttempt(0);

      try {
        await loadServices(device);
      } catch (serviceError) {
        // Not once the epoch ended: after a disconnect() or a device change the link is gone, so
        // discovery fails.
        if (epoch === linkEpochRef.current) {setError(BeacioError.from(serviceError));}
      }
    } catch (error_) {
      // An AbortError is a cancelled connect (device.disconnect() during it), not an error.
      if (isAbortError(error_)) {
        if (epoch === linkEpochRef.current) {setConnectionState(device.connected ? 'connected' : 'disconnected');}
        return;
      }
      setError(BeacioError.from(error_));
      setConnectionState('disconnected');
    }
  }, [clearReconnectTimer, device, loadServices]);

  const disconnect = useCallback(() => {
    if (!device) {return;}

    linkEpochRef.current += 1;
    reconnectCancelledRef.current = true;
    clearReconnectTimer();
    setReconnectAttempt(0);

    try {
      setError(null);
      setConnectionState('disconnecting');
      device.disconnect();
    } catch (error_) {
      setError(BeacioError.from(error_));
    } finally {
      setConnectionState('disconnected');
    }

    setServices([]);
  }, [clearReconnectTimer, device]);

  const watchAdvertisements = useCallback(async () => {
    if (!device) {
      const missingDeviceError = new BeacioError('INVALID_PARAMETER', 'No device available');
      setError(missingDeviceError);
      throw missingDeviceError;
    }

    if (typeof device.raw.watchAdvertisements !== 'function') {
      const unsupportedError = new BeacioError('GATT_OPERATION_FAILED', 'watchAdvertisements is not supported on this device');
      setError(unsupportedError);
      throw unsupportedError;
    }

    try {
      setError(null);
      await device.watchAdvertisements();
      setIsWatchingAdvertisements(true);
    } catch (error_) {
      const watchError = BeacioError.from(error_);
      setError(watchError);
      throw watchError;
    }
  }, [device]);

  const unwatchAdvertisements = useCallback(async () => {
    if (!device) {
      const missingDeviceError = new BeacioError('INVALID_PARAMETER', 'No device available');
      setError(missingDeviceError);
      throw missingDeviceError;
    }

    const rawDevice = device.raw as BluetoothDevice & { unwatchAdvertisements?: () => Promise<void> };
    if (typeof rawDevice.unwatchAdvertisements !== 'function') {
      const unsupportedError = new BeacioError('GATT_OPERATION_FAILED', 'unwatchAdvertisements is not supported on this device');
      setError(unsupportedError);
      throw unsupportedError;
    }

    try {
      setError(null);
      await device.unwatchAdvertisements();
      setIsWatchingAdvertisements(false);
    } catch (error_) {
      const unwatchError = BeacioError.from(error_);
      setError(unwatchError);
      throw unwatchError;
    }
  }, [device]);

  const forget = useCallback(async () => {
    if (!device) {
      const missingDeviceError = new BeacioError('INVALID_PARAMETER', 'No device available');
      setError(missingDeviceError);
      throw missingDeviceError;
    }

    if (typeof device.raw.forget !== 'function') {
      const unsupportedError = new BeacioError('GATT_OPERATION_FAILED', 'forget is not supported on this device');
      setError(unsupportedError);
      throw unsupportedError;
    }

    try {
      setError(null);
      await device.forget();
      setIsWatchingAdvertisements(false);
      setConnectionPriorityState(null);
    } catch (error_) {
      const forgetError = BeacioError.from(error_);
      setError(forgetError);
      throw forgetError;
    }
  }, [device]);

  const setConnectionPriority = useCallback(async (priority: ConnectionPriority) => {
    const gatt = device?.raw.gatt;
    const requestConnectionPriority = (gatt as (BluetoothRemoteGATTServer & {
      requestConnectionPriority?: (priority: ConnectionPriority) => Promise<void>;
    }) | undefined)?.requestConnectionPriority;
    if (!device || !gatt || typeof requestConnectionPriority !== 'function') {
      const unsupportedError = new BeacioError('GATT_OPERATION_FAILED', 'Connection priority is not supported on this device');
      setError(unsupportedError);
      throw unsupportedError;
    }

    try {
      setError(null);
      await requestConnectionPriority.call(gatt, priority);
      setConnectionPriorityState(priority);
    } catch (error_) {
      const priorityError = BeacioError.from(error_);
      setError(priorityError);
      throw priorityError;
    }
  }, [device]);

  const setAutoReconnect = useCallback((value: boolean) => {
    setAutoReconnectState(value);
    if (!value) {
      clearReconnectTimer();
      setReconnectAttempt(0);
    }
  }, [clearReconnectTimer]);

  // Sync device state and handle disconnect/reconnect events
  useEffect(() => {
    reconnectCancelledRef.current = false;
    clearReconnectTimer();
    setError(null);
    setReconnectAttempt(0);

    if (!device) {
      setConnectionState('disconnected');
      setServices([]);
      setIsWatchingAdvertisements(false);
      setConnectionPriorityState(null);
      return;
    }

    setConnectionState(device.connected ? 'connected' : 'disconnected');
    setIsWatchingAdvertisements(device.raw.watchingAdvertisements ?? false);
    setConnectionPriorityState(null);
    if (device.connected) {
      loadServices(device).catch(() => {});
    }

    const offDisconnect = device.on('disconnected', () => {
      setConnectionState('disconnected');
      setServices([]);
      if (autoReconnect && !reconnectCancelledRef.current) {
        scheduleReconnect(1);
      }
    });

    const offReconnect = device.on('reconnected', () => {
      setConnectionState('connected');
      setReconnectAttempt(0);
      loadServices(device).catch(() => {});
    });

    return () => {
      reconnectCancelledRef.current = true;
      offDisconnect();
      offReconnect();
      clearReconnectTimer();
    };
  }, [autoReconnect, clearReconnectTimer, device, loadServices, scheduleReconnect]);

  // Cleanup on unmount and on a device change
  useEffect(() => () => {
    linkEpochRef.current += 1;
    reconnectCancelledRef.current = true;
    clearReconnectTimer();
    device?.disconnect();
  }, [clearReconnectTimer, device]);

  return {
    device,
    connectionState,
    isConnected,
    isConnecting,
    services,
    error,
    connect,
    disconnect,
    watchAdvertisements,
    unwatchAdvertisements,
    isWatchingAdvertisements,
    forget,
    connectionPriority,
    setConnectionPriority,
    autoReconnect,
    setAutoReconnect,
    reconnectAttempt,
  };
}
