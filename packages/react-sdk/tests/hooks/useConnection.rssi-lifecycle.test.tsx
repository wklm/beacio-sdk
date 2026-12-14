
import { renderHook, act } from '@testing-library/react';

import { useConnection } from '../../src/hooks/useConnection';
import type * as useDeviceModule from '../../src/hooks/useDevice';

import { connectionFixture, startConnect, connectAndSettle } from './__testsupport__/connection';
import type { MockDevice } from './__testsupport__/connection';
vi.mock('../../src/hooks/useBluetooth');
vi.mock('../../src/hooks/useDevice');

describe("useConnection", () => {
  const { mockRequestDevice, mockDeviceConnect, mockUseDevice, setMockConnected } = connectionFixture();

// ---------------------------------------------------------------------------
  // RSSI-02: the useDevice mock's isConnected timing must mirror production.
  // In real useDevice, isConnected flips to true only AFTER `await
  // device.connect()` resolves. Pre-fix the mock returned isConnected:
  // Boolean(device) — true synchronously on setSelectedDevice, BEFORE
  // deviceConnect() resolved — which armed the auto-start RSSI effect at the
  // wrong phase and masked race regressions (false-green).
  // ---------------------------------------------------------------------------
  it('RSSI-02: useDevice mock isConnected timing mirrors production (false until deviceConnect resolves)', async () => {
    const device = {
      id: 'timing-1',
      name: 'Timing',
      watchAdvertisements: vi.fn().mockResolvedValue(undefined),
      unwatchAdvertisements: vi.fn().mockResolvedValue(undefined),
      raw: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    } as MockDevice;
    mockRequestDevice.mockResolvedValue(device);

    // Deferred deviceConnect: mirrors production where isConnected only flips
    // after GATT connect completes. The default mock impl sets mockConnected
    // once the impl returns; here we gate that on a deferred we control.
    let resolveConnect!: () => void;
    mockDeviceConnect.mockImplementationOnce(async () => {
      await new Promise<void>((r) => { resolveConnect = r; });
      setMockConnected(true);
    });

    const { result } = renderHook(() => useConnection({ monitorRssi: true }));

    const { pending } = await startConnect(result);
    expect(result.current.device).toBe(device);

    // Device selected, deviceConnect still pending → isConnected MUST be false
    // (production phase: GATT connect not yet complete; auto-start effect must
    // NOT have armed). Pre-fix the mock returned true here.
    expect(result.current.isConnected).toBe(false);

    // Resolve deviceConnect → isConnected flips to true on the next render.
    await act(async () => { resolveConnect(); await pending; });
    expect(result.current.isConnected).toBe(true);
  });

// ---------------------------------------------------------------------------
  // RSSI-03 / spec §5.2 watchAdvertisements() pending-watch state: if cleanup
  // (disconnect / unmount) fires BEFORE the watch await settles, the hook MUST
  // NOT call unwatchAdvertisements() against an in-flight watch (spec-undefined
  // ordering — [[watchAdvertisementsState]] is still 'pending-watch'). Pre-fix
  // the ref + listener were set synchronously BEFORE the await, so stop()
  // tore them down (unwatch called) while the watch was still pending.
  // ---------------------------------------------------------------------------
  it('RSSI-03 / spec §5.2 pending-watch race: rapid disconnect before watch resolves → unwatch not called against in-flight watch', async () => {
    const watchAdvertisements = vi.fn();
    const unwatchAdvertisements = vi.fn().mockResolvedValue(undefined);
    let resolveWatch!: () => void;
    watchAdvertisements.mockReturnValue(new Promise<void>((r) => { resolveWatch = r; }));
    const device = {
      id: 'rssi-race',
      name: 'RSSI Race',
      watchAdvertisements,
      unwatchAdvertisements,
      raw: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    } as MockDevice;
    mockRequestDevice.mockResolvedValue(device);

    const { result, unmount } = renderHook(() => useConnection({ monitorRssi: true }));

    await connectAndSettle(result);
    expect(result.current.device).toBe(device);

    // Auto-start effect fired → watchAdvertisements called and pending.
    expect(watchAdvertisements).toHaveBeenCalled();
    expect(watchAdvertisements).toHaveBeenCalledTimes(1);

    // Listener NOT attached yet (watch hasn't resolved; spec §5.2 pending-watch).
    expect(device.raw.addEventListener).not.toHaveBeenCalledWith('advertisementreceived', expect.any(Function));

    // Rapid unmount while watch is still in-flight.
    act(() => { unmount(); });

    // unwatchAdvertisements NOT called against the in-flight watch (spec-undefined
    // ordering avoided). Pre-fix the ref was set before the await, so stop()
    // called unwatch here → RED.
    expect(unwatchAdvertisements).not.toHaveBeenCalled();
    // Listener still not attached.
    expect(device.raw.addEventListener).not.toHaveBeenCalledWith('advertisementreceived', expect.any(Function));

    // Now resolve the deferred watch — the cancelled start routine cleans up
    // the scan it just armed (unwatch once), but the listener was never attached.
    await act(async () => { resolveWatch(); await Promise.resolve(); });

    expect(unwatchAdvertisements).toHaveBeenCalledTimes(1);
    expect(device.raw.addEventListener).not.toHaveBeenCalledWith('advertisementreceived', expect.any(Function));
  });

// ---------------------------------------------------------------------------
  // Adversarial-3 / ref-tracked teardown: stopRssiMonitoring() must target the
  // device captured in rssiMonitorRef (active.device), not the possibly-null
  // `selectedDevice`. Disconnect calls stop BEFORE setSelectedDevice(null), and
  // the unmount-cleanup must NOT double-tear-down (the ref was already cleared).
  // ---------------------------------------------------------------------------
  it('ref-tracked teardown: disconnect removes the listener from the captured device, then unmount does not double-tear-down', async () => {
    const watchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const unwatchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const device = {
      id: 'teardown-1',
      name: 'Teardown',
      watchAdvertisements,
      unwatchAdvertisements,
      raw: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    } as MockDevice;
    mockRequestDevice.mockResolvedValue(device);

    const { result, unmount } = renderHook(() => useConnection({ monitorRssi: true }));

    await connectAndSettle(result);
    expect(result.current.device).toBe(device);

    // Monitor armed: listener attached to device.raw (the captured target).
    expect(watchAdvertisements).toHaveBeenCalled();
    expect(device.raw.addEventListener).toHaveBeenCalledWith('advertisementreceived', expect.any(Function));
    const addCountBefore = (device.raw.addEventListener).mock.calls.filter((c) => c[0] === 'advertisementreceived').length;
    expect(addCountBefore).toBe(1);

    // Disconnect: stopRssiMonitoring() runs synchronously BEFORE
    // setSelectedDevice(null), so the ref still holds `device` → removeEventListener
    // + unwatch target the captured device.raw (not a null selectedDevice).
    act(() => { result.current.disconnect(); });
    expect(device.raw.removeEventListener).toHaveBeenCalledWith('advertisementreceived', expect.any(Function));
    expect(unwatchAdvertisements).toHaveBeenCalledTimes(1);
    const removeCountAfterDisconnect = (device.raw.removeEventListener).mock.calls.filter((c) => c[0] === 'advertisementreceived').length;
    const unwatchCountAfterDisconnect = unwatchAdvertisements.mock.calls.length;
    expect(removeCountAfterDisconnect).toBe(1);

    // Unmount after disconnect: the ref was cleared by disconnect's stop, so the
    // unmount-cleanup's stopRssiMonitoring is a no-op — no double teardown.
    act(() => { unmount(); });
    expect((device.raw.removeEventListener).mock.calls.filter((c) => c[0] === 'advertisementreceived').length).toBe(removeCountAfterDisconnect);
    expect(unwatchAdvertisements.mock.calls.length).toBe(unwatchCountAfterDisconnect);
  });

// ---------------------------------------------------------------------------
  // Mock fidelity. The useDevice mock above flips
  // isConnected through useSyncExternalStore because the bare-variable version
  // only became visible on an unrelated re-render. This runs the same flow
  // against the REAL useDevice (connectionState is React state, so the flip
  // after `await device.connect()` schedules its own render) and proves the
  // RSSI auto-start effect arms off that render alone, with no help from an
  // incidental update. If useDevice ever stopped rendering on the flip, the
  // monitor would silently never start in production, and this test fails.
  // ---------------------------------------------------------------------------
  it('real useDevice: the isConnected flip after GATT connect arms the RSSI monitor by itself', async () => {
    const { useDevice: realUseDevice } = await vi.importActual<typeof useDeviceModule>('../../src/hooks/useDevice');
    mockUseDevice.mockImplementation(realUseDevice);

    const listeners: Record<string, (e: Event) => void> = {};
    let gattConnected = false;
    const watchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const unwatchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const device = {
      id: 'real-use-device',
      name: 'Real useDevice',
      get connected() { return gattConnected; },
      connect: vi.fn(async () => { gattConnected = true; }),
      disconnect: vi.fn(() => { gattConnected = false; }),
      on: vi.fn(() => () => {}),
      getPrimaryServices: vi.fn().mockResolvedValue([]),
      watchAdvertisements,
      unwatchAdvertisements,
      raw: {
        watchingAdvertisements: false,
        addEventListener: vi.fn((type: string, cb: EventListener) => { listeners[type] = cb; }),
        removeEventListener: vi.fn((type: string) => { delete listeners[type]; }),
      },
    };
    mockRequestDevice.mockResolvedValue(device);

    const { result } = renderHook(() => useConnection({ monitorRssi: true }));

    await connectAndSettle(result);
    expect(result.current.device).toBe(device);
    expect(device.connect).toHaveBeenCalledTimes(1);
    expect(result.current.isConnected).toBe(true);
    expect(result.current.status).toBe('connected');

    // The monitor armed exactly once, after GATT connect, off the flip's render.
    expect(watchAdvertisements).toHaveBeenCalledTimes(1);
    expect(watchAdvertisements.mock.invocationCallOrder[0]).toBeGreaterThan(device.connect.mock.invocationCallOrder[0]);
    expect(device.raw.addEventListener).toHaveBeenCalledWith('advertisementreceived', expect.any(Function));

    act(() => { listeners['advertisementreceived']?.({ rssi: -61 } as unknown as Event); });
    expect(result.current.rssi).toBe(-61);

    act(() => { result.current.disconnect(); });
    expect(device.disconnect).toHaveBeenCalled();
    expect(unwatchAdvertisements).toHaveBeenCalledTimes(1);
    expect(result.current.rssi).toBeNull();
  });
});
