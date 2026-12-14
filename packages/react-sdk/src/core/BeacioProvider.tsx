import type { ReactNode} from 'react';
import React, { useContext, useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Beacio, BeacioError, BEACIO_EVENTS } from '@beacio/core';
import type { RequestDeviceOptions , BeacioDevice} from '@beacio/core';
import { ExtensionDetector } from './ExtensionDetector';
import type { BeacioConfig } from '../types';
import { BeacioContext } from './BeacioContext';
import type { BeacioContextValue, InternalContext, ScanOwner } from './BeacioContext';

// useLayoutEffect on the client; useEffect on the server, where layout effects
// never run and React warns about them. Same pattern as hooks/useConnection.ts.
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const NO_DEVICES: Array<BeacioDevice> = [];

// One stretch of time during which the provider uses one core. A
// switch to another core, and a switch BACK to an earlier core (A -> B -> A),
// each start a new session, so a call is tied to the session it started in,
// not just to its core.
type CoreSession = { core: Beacio };

type ScanRequest = { session: CoreSession; owner?: ScanOwner; handle?: BluetoothLEScan };

/**
 * Called when a call on `core` starts; the returned check tells, after the
 * call's await, whether its result still belongs to the current session.
 *
 * - The session already ran `core` when the call started: the result is
 *   current only if no switch happened since (same session object). A call
 *   from A that settles after A -> B -> A is dropped.
 * - The session did NOT run `core` yet: either the call came from a stale
 *   closure of an old core (still not current after the await: dropped), or
 *   a child's layout effect called the NEW core's callback before the
 *   provider's own reset effect ran (children's layout effects run first);
 *   that call is current once the session has caught up with its core.
 */
function beginCoreCall(sessionRef: { readonly current: CoreSession }, core: Beacio): () => boolean {
  const started = sessionRef.current;
  return () => {
    const now = sessionRef.current;
    return now.core === core && (started.core !== core || started === now);
  };
}

interface BeacioProviderProps {
  children: ReactNode;
  config?: BeacioConfig;
  ble?: Beacio;
}

/**
 * Context provider that initialises the Beacio client and makes Bluetooth
 * state and methods available to all descendant components via
 * {@link useBeacio} and the convenience hooks (`useBluetooth`, `useDevice`,
 * `useScan`, `useProfile`).
 *
 * Place this near the root of your application. It handles:
 * - Bluetooth availability detection
 * - Safari Web Extension detection (via `beacio:extension:ready` event)
 * - Optional iOS install prompt (when `config.installPrompt` is `true`)
 * - Core Beacio instance creation and delegation
 *
 * @param props.children - React children to render inside the provider.
 * @param props.config - Optional configuration (install prompt, operator name, URLs).
 *
 * @example
 * ```tsx
 * import { BeacioProvider } from '@beacio/react';
 *
 * function App() {
 *   return (
 *     <BeacioProvider config={{ installPrompt: true, operatorName: 'FitTracker' }}>
 *       <MyBluetoothApp />
 *     </BeacioProvider>
 *   );
 * }
 * ```
 */
export function BeacioProvider({ children, config, ble }: BeacioProviderProps) {
  const [isExtensionInstalled, setIsExtensionInstalled] = useState(false);
  const [extensionInstallState, setExtensionInstallState] = useState<'not-installed' | 'installed-inactive' | 'active'>('not-installed');
  const coreInstance = useMemo(() => ble ?? new Beacio(), [ble]);
  // AIDEV-NOTE: The device list and the scanning flag belong to ONE
  // core, so state records which core it was written for and is only exposed
  // while that core is current. A render with a new `ble` therefore never
  // pairs the new core with the old core's devices or scan, not even for the
  // one commit before the reset effect below runs.
  const [scanningCore, setScanningCore] = useState<Beacio | null>(null);
  const [deviceState, setDeviceState] = useState<{ core: Beacio | null; list: Array<BeacioDevice> }>({
    core: null,
    list: NO_DEVICES,
  });
  const isScanning = scanningCore === coreInstance;
  const devices = deviceState.core === coreInstance ? deviceState.list : NO_DEVICES;
  // The availability answer and the last error are core-tagged the same way:
  // until the new core's check answers, the provider is loading and not
  // available, and an error raised for the old core is never shown with the
  // new one.
  const [availability, setAvailability] = useState<{ core: Beacio | null; available: boolean }>({
    core: null,
    available: false,
  });
  const isLoading = availability.core !== coreInstance;
  const isAvailable = !isLoading && availability.available;
  const [errorState, setErrorState] = useState<{ core: Beacio | null; error: BeacioError | null }>({
    core: null,
    error: null,
  });
  const error = errorState.core === coreInstance ? errorState.error : null;
  // The session the refs below currently belong to (see
  // beginCoreCall). A call that settles in a later session, after a `ble`
  // switch, is dropped instead of being cached for the new core.
  const sessionRef = useRef<CoreSession>({ core: coreInstance });
  const setError = useCallback((next: BeacioError | null) => {
    // Only the core the session runs may write the error. A stale callback of
    // an earlier core clears "its" error as it starts, which would wipe the
    // error the current core raised. (A new-core call from a child's layout
    // effect, before the reset effect, loses nothing: the error shown for the
    // new core is already null then.)
    if (sessionRef.current.core !== coreInstance) {return;}
    setErrorState((prev) => (next === null && prev.error === null ? prev : { core: coreInstance, error: next }));
  }, [coreInstance]);
  const deviceMapRef = useRef<Map<string, BeacioDevice>>(new Map());
  // AIDEV-NOTE: The action callbacks read the device list and the
  // live scan from refs, not from state. A callback that lists state it also
  // sets in its deps gets a new identity after every call, so a consumer
  // effect keyed on it re-runs forever (repeated getDevices()/requestLEScan()
  // round trips). The refs are written in step with every state update, so
  // they always hold the latest value without being deps.
  const devicesRef = useRef<Array<BeacioDevice>>([]);

  const scanSession = useMemo(() => ({ core: coreInstance }), [coreInstance]);
  const liveSessionRef = useRef<CoreSession | null>(scanSession);
  const currentScanRef = useRef<ScanRequest | null>(null);
  const stopScan = useCallback(() => {
    const request = currentScanRef.current;
    if (request?.session !== scanSession) {return;}
    currentScanRef.current = null;
    if (liveSessionRef.current === scanSession) {
      request.owner?.onStop();
      setScanningCore(null);
    }
    if (request.handle?.active) {request.handle.stop();}
  }, [scanSession]);

  useIsomorphicLayoutEffect(() => {
    liveSessionRef.current = scanSession;
    return () => {
      liveSessionRef.current = null;
      stopScan();
    };
  }, [scanSession, stopScan]);

  useIsomorphicLayoutEffect(() => {
    // A no-op on mount and on StrictMode's effect replay: the session already
    // runs this core.
    if (sessionRef.current.core === coreInstance) {return;}
    sessionRef.current = { core: coreInstance };
    deviceMapRef.current = new Map();
    devicesRef.current = [];
    // Drop the old core's tagged state too, so switching BACK to that core
    // does not re-expose its stopped scan or its pre-switch device list.
    setScanningCore(null);
    setDeviceState({ core: null, list: NO_DEVICES });
  }, [coreInstance]);
  const detector = useMemo(() => new ExtensionDetector(), []);

  const cacheDevice = useCallback((device: BeacioDevice): BeacioDevice => {
    const existing = deviceMapRef.current.get(device.id);
    if (existing) {
      return existing;
    }

    deviceMapRef.current.set(device.id, device);
    return device;
  }, []);

  const syncDevices = useCallback((nextDevices: Array<BeacioDevice>) => {
    const cachedDevices = nextDevices.map(cacheDevice);
    devicesRef.current = cachedDevices;
    setDeviceState({ core: coreInstance, list: cachedDevices });
    return cachedDevices;
  }, [cacheDevice, coreInstance]);

  useEffect(() => {
    // A check started for a previous core (or by StrictMode's first
    // effect run) can settle after this core's. It must not write that core's
    // availability, error or "done loading" into this core's state.
    let cancelled = false;
    const checkAvailability = async () => {
      // A fresh check for this core: drop any earlier answer (A -> B -> A
      // must not reuse the first stint's), so isLoading reads true until it
      // settles.
      setAvailability((prev) => (prev.core === null ? prev : { core: null, available: false }));
      setError(null);
      try {
        const available = await coreInstance.getAvailability();
        if (cancelled) {return;}
        setAvailability({ core: coreInstance, available });
      } catch (error_) {
        if (cancelled) {return;}
        setError(BeacioError.from(error_));
        setAvailability({ core: coreInstance, available: false });
      }
    };

    void checkAvailability();
    return () => { cancelled = true; };
  }, [coreInstance, setError]);

  useEffect(() => {
    const handleExtensionReady = () => {
      setExtensionInstallState('active');
      setIsExtensionInstalled(true);
    };

    // Check if extension is already installed
    const currentInstallState = detector.getInstallState();
    setExtensionInstallState(currentInstallState);
    setIsExtensionInstalled(currentInstallState !== 'not-installed');

    // Listen for extension ready event
    window.addEventListener(BEACIO_EVENTS.EXTENSION_READY, handleExtensionReady);

    return () => {
      window.removeEventListener(BEACIO_EVENTS.EXTENSION_READY, handleExtensionReady);
    };
  }, [detector, isExtensionInstalled]);

  useEffect(() => {
    if (config?.installPrompt !== true) {return;}
    if (isExtensionInstalled) {return;}

    let cancelled = false;
    void (async () => {
      try {
        const detect = await import('@beacio/core/detect');
        if (cancelled) {return;}
        await detect.initBeacio({
          operatorName: config.operatorName,
          banner: config.startOnboardingUrl || config.appStoreUrl
            ? { startOnboardingUrl: config.startOnboardingUrl, appStoreUrl: config.appStoreUrl }
            : undefined,
          onReady: () => {
            setExtensionInstallState('active');
            setIsExtensionInstalled(true);
          },
          onInstalledInactive: () => {
            setExtensionInstallState('installed-inactive');
            setIsExtensionInstalled(true);
          },
          onNotInstalled: () => {
            setExtensionInstallState('not-installed');
            setIsExtensionInstalled(false);
          },
        });
      } catch {
        // @beacio/core/detect not installed -- silent fallback
      }
    })();

    return () => { cancelled = true; };
  }, [config?.installPrompt, config?.operatorName, config?.startOnboardingUrl, config?.appStoreUrl, isExtensionInstalled]);

  const requestDevice = useCallback(async (options: RequestDeviceOptions = { acceptAllDevices: true }) => {
    const isCurrent = beginCoreCall(sessionRef, coreInstance);
    try {
      setError(null);
      const requested = await coreInstance.requestDevice(options);
      if (!isCurrent()) {return null;}
      const device = cacheDevice(requested);
      const prev = devicesRef.current;
      if (!prev.some((current) => current.id === device.id)) {
        devicesRef.current = [...prev, device];
        setDeviceState({ core: coreInstance, list: devicesRef.current });
      }
      return device;
    } catch (error_) {
      if (!isCurrent()) {return null;}
      const beacioError = BeacioError.from(error_);
      // Dismissing the chooser is not a failure, so it must not raise an error
      // banner. `USER_CANCELLED` is the ONLY correct test: Web Bluetooth reports
      // both a dismissed chooser and a genuine "nothing to connect to" as
      // NotFoundError, so keying off the DOM name would also swallow real
      // failures (empty adapter, vanished device) and leave the UI silent.
      // Core owns that message-level disambiguation (BeacioError.from).
      if (beacioError.code !== 'USER_CANCELLED') {
        setError(beacioError);
      }
      return null;
    }
  }, [cacheDevice, coreInstance, setError]);

  const getDevices = useCallback(async () => {
    const isCurrent = beginCoreCall(sessionRef, coreInstance);
    try {
      setError(null);
      const fetched = await coreInstance.getDevices();
      if (!isCurrent()) {return devicesRef.current;}
      return syncDevices(fetched);
    } catch (error_) {
      if (!isCurrent()) {return devicesRef.current;}
      setError(BeacioError.from(error_));
      return devicesRef.current;
    }
  }, [coreInstance, setError, syncDevices]);

  const requestLEScan = useCallback(async (
    options: BluetoothLEScanOptions = { acceptAllAdvertisements: true },
    owner?: ScanOwner,
  ) => {
    // Reserve the slot synchronously, while the tap still carries user
    // activation. A late permission answer cannot claim a replacement's slot.
    const request: ScanRequest = { session: scanSession, owner };
    const isCurrent = () => liveSessionRef.current === scanSession && currentScanRef.current === request;
    try {
      // Between layout cleanup and setup a child can start on the new core.
      // A stale callback outside that transition cannot take its place.
      if (!liveSessionRef.current || liveSessionRef.current === scanSession) {
        stopScan();
        currentScanRef.current = request;
        if (owner) {
          owner.cancel = () => {
            if (currentScanRef.current === request) {stopScan();}
          };
        }
        setError(null);
      }
      const scan = await scanSession.core.requestLEScan?.(options) ?? null;
      if (!isCurrent()) {
        if (scan?.active) {scan.stop();}
        return null;
      }
      if (scan) {
        request.handle = scan;
        setScanningCore(scanSession.core);
      } else {
        currentScanRef.current = null;
      }
      return scan;
    } catch (error_) {
      if (!isCurrent()) {return null;}
      currentScanRef.current = null;
      const scanError = BeacioError.from(error_);
      setError(scanError);
      // Only the owning hook catches this rejection. Direct useBeacio()
      // callers still receive null and can read the provider error.
      if (owner) {throw scanError;}
      return null;
    }
  }, [scanSession, setError, stopScan]);

  const contextValue = useMemo<InternalContext>(() => ({
    isAvailable,
    isExtensionInstalled,
    extensionInstallState,
    isLoading,
    isScanning,
    devices,
    error,
    core: coreInstance,
    requestDevice,
    getDevices,
    requestLEScan,
    stopScan,
  }), [
    isAvailable,
    isExtensionInstalled,
    extensionInstallState,
    isLoading,
    isScanning,
    devices,
    error,
    coreInstance,
    requestDevice,
    getDevices,
    requestLEScan,
    stopScan,
  ]);

  return (
    <BeacioContext.Provider value={contextValue}>
      {children}
    </BeacioContext.Provider>
  );
}

/**
 * Hook to access the {@link BeacioProvider} context directly.
 *
 * Returns the full context value including availability state, device list,
 * scanning state, and all Bluetooth methods. Throws if used outside a
 * {@link BeacioProvider}.
 *
 * @returns The full Beacio context value.
 * @throws Error if called outside a {@link BeacioProvider}.
 */
export function useBeacio(): BeacioContextValue {
  return useBeacioContext();
}

export function useBeacioContext(): InternalContext {
  const context = useContext(BeacioContext);

  if (!context) {
    throw new Error('useBeacio must be used within a BeacioProvider');
  }

  return context;
}
