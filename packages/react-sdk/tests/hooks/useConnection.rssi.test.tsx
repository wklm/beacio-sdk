import type { Mock } from 'vitest';

import { renderHook, act } from '@testing-library/react';
import { BeacioError } from '@beacio/core';
import { useConnection } from '../../src/hooks/useConnection';

import { connectionFixture, connectAndSettle } from './__testsupport__/connection';
import type { MockDevice } from './__testsupport__/connection';
vi.mock('../../src/hooks/useBluetooth');
vi.mock('../../src/hooks/useDevice');

describe("useConnection", () => {
  const { mockRequestDevice } = connectionFixture();

it('surfaces live RSSI of a connected device when monitorRssi is enabled, and clears it on disconnect', async () => {
    const listeners: Record<string, (e: { rssi: number }) => void> = {};
    const watchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const unwatchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const device = {
      id: 'rssi-device',
      name: 'RSSI Device',
      watchAdvertisements,
      unwatchAdvertisements,
      raw: {
        addEventListener: vi.fn((type: string, cb: (e: { rssi: number }) => void) => { listeners[type] = cb; }),
        removeEventListener: vi.fn((type: string) => { delete listeners[type]; }),
      },
    } as MockDevice;
    mockRequestDevice.mockResolvedValue(device);
    // Uses the default deferred mock (RSSI-02): isConnected flips to true only
    // after mockDeviceConnect() resolves, so the monitor effect arms at the
    // production phase (post-GATT-connect), not on device selection.

    const { result } = renderHook(() => useConnection({ monitorRssi: true }));

    await connectAndSettle(result);
    expect(result.current.device).toBe(device);

    // Connected + monitorRssi → the hook watches advertisements and listens for them.
    expect(watchAdvertisements).toHaveBeenCalled();
    // Listener attaches AFTER watchAdvertisements() resolves (spec §5.2
    // watchAdvertisements() pending-watch → watching transition). The mocked
    // watch settles via a microtask that connectAndSettle's act() drain has
    // already run, so no polling is needed.
    expect(device.raw.addEventListener).toHaveBeenCalledWith('advertisementreceived', expect.any(Function));
    expect(result.current.rssi).toBeNull();

    // A received advertisement carries the live signal strength.
    act(() => { listeners['advertisementreceived']?.({ rssi: -57 }); });
    expect(result.current.rssi).toBe(-57);
    act(() => { listeners['advertisementreceived']?.({ rssi: -42 }); });
    expect(result.current.rssi).toBe(-42);

    // Disconnecting stops monitoring (unwatch + listener removed) and clears the value.
    act(() => { result.current.disconnect(); });
    expect(unwatchAdvertisements).toHaveBeenCalled();
    expect(device.raw.removeEventListener).toHaveBeenCalledWith('advertisementreceived', expect.any(Function));
    expect(result.current.rssi).toBeNull();
  });

it('does not watch advertisements when monitorRssi is not set (opt-in)', async () => {
    const watchAdvertisements = vi.fn().mockResolvedValue(undefined);
    const device = { id: 'no-rssi', name: 'No RSSI', watchAdvertisements, raw: { addEventListener: vi.fn(), removeEventListener: vi.fn() } };
    mockRequestDevice.mockResolvedValue(device);
    // Uses the default deferred mock (RSSI-02). monitorRssi is unset → the
    // auto-start effect never arms, regardless of isConnected timing.

    const { result } = renderHook(() => useConnection());
    await connectAndSettle(result);
    expect(result.current.device).toBe(device);

    expect(result.current.rssi).toBeNull();
    expect(watchAdvertisements).not.toHaveBeenCalled();
  });

// ---------------------------------------------------------------------------
  // RSSI-01 / spec §5.2 BluetoothDevice.watchAdvertisements(): when the UA
  // rejects the watch (NotSupportedError — "the UA doesn't support scanning
  // for advertisements", UnknownError, …) the hook MUST clear its ref + listener,
  // surface the error, and leave itself usable for a retry. Pre-fix the auto-
  // start effect did `void startRssiMonitoring()` with no catch; the ref was
  // set and the listener attached SYNCHRONOUSLY BEFORE the await, so a rejection
  // wedged the ref (subsequent retries no-op'd via the `if (rssiMonitorRef.current)`
  // guard) and propagated as an unhandled promise rejection.
  // ---------------------------------------------------------------------------
  it('RSSI-01 / spec §5.2 watchAdvertisements() rejection: clears ref + listener, sets error, hook stays usable (no unhandled rejection)', async () => {
    const unhandled: Array<unknown> = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const watchAdvertisements = vi.fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('UA does not support scanning for advertisements'), { name: 'NotSupportedError' }),
        )
        .mockResolvedValue(undefined);
      const unwatchAdvertisements = vi.fn().mockResolvedValue(undefined);
      const device = {
        id: 'rssi-reject',
        name: 'RSSI Reject',
        watchAdvertisements,
        unwatchAdvertisements,
        raw: {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
    } as { id: string; name: string; watchAdvertisements: Mock; raw: { addEventListener: Mock; removeEventListener: Mock } };
    mockRequestDevice.mockResolvedValue(device);

      const { result } = renderHook(() => useConnection({ monitorRssi: true }));

      await connectAndSettle(result);
      expect(result.current.device).toBe(device);

      // Auto-start effect fired → watchAdvertisements rejected once.
      expect(watchAdvertisements).toHaveBeenCalled();
      // Flush the rejection + any downstream microtasks.
      await act(async () => { await Promise.resolve(); });

      // (a) no unhandled promise rejection escaped the effect.
      expect(unhandled).toEqual([]);

      // (b) teardown matched registration: with the fix the listener is never
      //     attached on rejection, so add === remove === 0 (balanced). Pre-fix
      //     the listener was attached before the await and never removed → 1/0.
      const addCalls = (device.raw.addEventListener).mock.calls.filter((c) => c[0] === 'advertisementreceived').length;
      const removeCalls = (device.raw.removeEventListener).mock.calls.filter((c) => c[0] === 'advertisementreceived').length;
      expect(addCalls).toBe(removeCalls);

      // (c) rssi is null (no advertisement ever received).
      expect(result.current.rssi).toBeNull();

      // (e) an error state is set (useConnection exposes `error`).
      expect(result.current.error).toBeInstanceOf(BeacioError);

      // (d) a retry call to startRssiMonitoring() is NOT a no-op: the ref was
      //     cleared on rejection, so the retry re-enters and calls
      //     watchAdvertisements() again (second mock → resolves).
      await act(async () => { await result.current.startRssiMonitoring(); });
      expect(watchAdvertisements).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
