import { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { BeacioDevice, BeacioError, getBluetoothAPI } from '@beacio/core';
import type { ScanOwner } from '../core/BeacioContext';
import { useBeacioContext } from '../core/BeacioProvider';
import type { UseScanReturn, ScanState, ScanOptions } from '../types';

// useLayoutEffect on the client; useEffect on the server, where layout effects
// never run and React warns about them. Same pattern as useConnection.ts.
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface ScanAttempt extends ScanOwner {
  detach?: () => void;
}

/**
 * Hook for scanning for nearby Bluetooth Low Energy devices.
 *
 * Wraps the Web Bluetooth `requestLEScan` API with React-friendly state
 * management. Discovered devices are deduplicated by ID and accumulated
 * in the `devices` array as `BeacioDevice` instances. The scan is
 * automatically stopped on unmount. When the provider's `ble` core changes,
 * the old core's scan is stopped and the hook resets to `'idle'` with no
 * devices, ready to start a scan on the new core.
 *
 * Must be used inside a {@link BeacioProvider}.
 *
 * @returns Scan state, discovered devices (as BeacioDevice[]), and control methods.
 */
export function useScan(): UseScanReturn {
  const { requestLEScan } = useBeacioContext();
  const [scanState, setScanState] = useState<ScanState>('idle');
  const [devices, setDevices] = useState<Array<BeacioDevice>>([]);
  const [error, setError] = useState<BeacioError | null>(null);
  const deviceMapRef = useRef<Map<string, BeacioDevice>>(new Map());
  // One identity spans the permission prompt, live handle and listener.
  // Reserve it before the await so two taps in one tick start only one scan.
  const attemptRef = useRef<ScanAttempt | null>(null);
  // The provider replaces this callback on each switch, including A → B → A.
  const sessionRef = useRef<typeof requestLEScan | null>(requestLEScan);
  const mountedRef = useRef(true);

  const clear = useCallback((): void => {
    setDevices([]);
    deviceMapRef.current.clear();
    setError(null);
  }, []);

  const release = useCallback(() => {
    const attempt = attemptRef.current;
    if (!attempt) {return;}
    attemptRef.current = null;
    attempt.detach?.();
    attempt.cancel?.();
  }, []);

  // A core switch leaves this hook mounted. A retained start callback
  // after unmount must never replace a different consumer's live scan.
  useIsomorphicLayoutEffect(() => {
    mountedRef.current = true;
    return () => {mountedRef.current = false;};
  }, []);

  useIsomorphicLayoutEffect(() => {
    // A child layout effect may have already started on the new core.
    if (!sessionRef.current && !attemptRef.current) {
      clear();
      setScanState('idle');
    }
    sessionRef.current = requestLEScan;
    return () => {
      sessionRef.current = null;
      release();
    };
  }, [clear, release, requestLEScan]);

  const start = useCallback(async (options?: ScanOptions): Promise<void> => {
    if (!mountedRef.current || attemptRef.current) {return;}
    if (sessionRef.current && sessionRef.current !== requestLEScan) {return;}
    const attempt: ScanAttempt = {
      // A different consumer can replace this scan through the provider.
      onStop() {
        if (attemptRef.current !== attempt) {return;}
        attemptRef.current = null;
        attempt.detach?.();
        setScanState('stopped');
      },
    };
    attemptRef.current = attempt;
    clear();
    setScanState('scanning');

    try {
      const scan = await requestLEScan(options, attempt);
      if (attemptRef.current !== attempt) {
        if (scan?.active) {scan.stop();}
        return;
      }
      if (!scan) {
        attemptRef.current = null;
        setScanState('idle');
        return;
      }

      const bluetooth = getBluetoothAPI();
      const receive = (event: Event) => {
        if (attemptRef.current !== attempt) {return;}
        const raw = (event as BluetoothAdvertisingEvent).device;
        if (!raw || deviceMapRef.current.has(raw.id)) {return;}
        deviceMapRef.current.set(raw.id, new BeacioDevice(raw));
        setDevices(Array.from(deviceMapRef.current.values()));
      };
      attempt.detach = () => bluetooth?.removeEventListener?.('advertisementreceived', receive);
      bluetooth?.addEventListener?.('advertisementreceived', receive);
    } catch (error_) {
      if (attemptRef.current !== attempt) {return;}
      release();
      setError(BeacioError.from(error_));
      setScanState('idle');
    }
  }, [clear, release, requestLEScan]);

  const stop = useCallback((): void => {
    if (sessionRef.current !== requestLEScan) {return;}
    release();
    setScanState('stopped');
  }, [requestLEScan, release]);

  return { scanState, devices, start, stop, clear, error };
}
