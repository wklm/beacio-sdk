import React from 'react';
import { act } from '@testing-library/react';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';
import type { Beacio, BeacioDevice } from '@beacio/core';
import { renderHookSettled, renderSettled } from '../helpers/settle';
import { providerBluetoothFixture } from './__testsupport__/provider';
import { makeRaw, wrap, makeScan, setup } from './__testsupport__/provider-switch';

describe("BeacioProvider", () => {
  providerBluetoothFixture();

describe("switching the ble prop to a different core", () => {

it('drops the first core\'s devices, wrappers and live scan', async () => {
      const aShared = wrap(makeRaw('shared'));
      const aOnly = wrap(makeRaw('a-only'));
      const scanA = makeScan();
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([aShared, aOnly]),
        requestLEScan: vi.fn().mockResolvedValue(scanA),
      } as unknown as Beacio;
      const bShared = wrap(makeRaw('shared'));
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockRejectedValueOnce(new Error('B offline')).mockResolvedValue([bShared]),
        requestDevice: vi.fn().mockResolvedValue(bShared),
      } as unknown as Beacio;
      const aDevices = new Set<BeacioDevice>([aShared, aOnly]);

      const { result, snapshots, switchToB } = await setup(coreA, coreB);
      await act(async () => {
        await result.current.getDevices();
        await result.current.requestLEScan({ acceptAllAdvertisements: true });
      });
      expect(result.current.devices).toEqual([aShared, aOnly]);
      expect(result.current.isScanning).toBe(true);

      const before = snapshots.length;
      await switchToB();

      // No render that already exposes core B may still expose core A's state.
      const afterSwitch = snapshots.slice(before).filter((s) => s.core === coreB);
      expect(afterSwitch.length).toBeGreaterThan(0);
      for (const s of afterSwitch) {
        expect(s.devices.filter((d) => aDevices.has(d))).toEqual([]);
        expect(s.isScanning).toBe(false);
      }
      expect(result.current.core).toBe(coreB);
      expect(result.current.devices).toEqual([]);
      // The scan held for core A is stopped, not left running untracked.
      expect(scanA.stop).toHaveBeenCalledTimes(1);

      // getDevices' error fallback must not return core A's list.
      let fallback: Array<BeacioDevice> = [aOnly];
      await act(async () => {
        fallback = await result.current.getDevices();
      });
      expect(result.current.error?.message).toMatch(/B offline/);
      expect(fallback).toEqual([]);

      // Same id as a core A device: core B's wrapper is returned, not A's cached one.
      let fetched: Array<BeacioDevice> = [];
      let requested: BeacioDevice | null = null;
      await act(async () => {
        fetched = await result.current.getDevices();
        requested = await result.current.requestDevice({ acceptAllDevices: true });
      });
      expect(fetched).toHaveLength(1);
      expect(fetched[0]).toBe(bShared);
      expect(requested).toBe(bShared);
      expect(result.current.devices).toEqual([bShared]);
      expect(result.current.devices[0]).toBe(bShared);
    });

it('does not resurrect the first core\'s devices or scan when switching back to it', async () => {
      const aDevice = wrap(makeRaw('a-only'));
      const scanA = makeScan();
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([aDevice]),
        requestLEScan: vi.fn().mockResolvedValue(scanA),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
      } as unknown as Beacio;

      const { result, switchTo } = await setup(coreA, coreB);
      await act(async () => {
        await result.current.getDevices();
        await result.current.requestLEScan({ acceptAllAdvertisements: true });
      });
      expect(result.current.isScanning).toBe(true);

      await switchTo(coreB);
      await switchTo(coreA);

      expect(result.current.core).toBe(coreA);
      // The scan was stopped on the first switch; it must not read as live again.
      expect(scanA.stop).toHaveBeenCalledTimes(1);
      expect(result.current.isScanning).toBe(false);
      // The caches were cleared on the first switch, so the list is empty too.
      expect(result.current.devices).toEqual([]);
    });

it('ignores first-core calls that settle after the switch', async () => {
      const aDevice = wrap(makeRaw('shared'));
      const scanA = makeScan();
      let resolveGetDevices!: (devices: Array<BeacioDevice>) => void;
      let resolveRequestDevice!: (device: BeacioDevice) => void;
      let resolveScan!: (scan: typeof scanA) => void;
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn(() => new Promise<Array<BeacioDevice>>((r) => { resolveGetDevices = r; })),
        requestDevice: vi.fn(() => new Promise<BeacioDevice>((r) => { resolveRequestDevice = r; })),
        requestLEScan: vi.fn(() => new Promise<typeof scanA>((r) => { resolveScan = r; })),
      } as unknown as Beacio;
      const bDevice = wrap(makeRaw('shared'));
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([bDevice]),
      } as unknown as Beacio;

      const { result, switchToB } = await setup(coreA, coreB);
      const stale = result.current;
      let staleDevices: Promise<Array<BeacioDevice>> = Promise.resolve([]);
      let staleRequested: Promise<BeacioDevice | null> = Promise.resolve(null);
      let staleScan: Promise<BluetoothLEScan | null> = Promise.resolve(null);
      await act(async () => {
        staleDevices = stale.getDevices();
        staleRequested = stale.requestDevice({ acceptAllDevices: true });
        staleScan = stale.requestLEScan({ acceptAllAdvertisements: true });
      });

      await switchToB();
      await act(async () => {
        resolveGetDevices([aDevice]);
        resolveRequestDevice(aDevice);
        resolveScan(scanA);
        await Promise.all([staleDevices, staleRequested, staleScan]);
      });

      expect(await staleDevices).toEqual([]);
      expect(await staleRequested).toBeNull();
      expect(await staleScan).toBeNull();
      expect(scanA.stop).toHaveBeenCalledTimes(1);
      expect(result.current.isScanning).toBe(false);
      expect(result.current.devices).toEqual([]);

      let fetched: Array<BeacioDevice> = [];
      await act(async () => {
        fetched = await result.current.getDevices();
      });
      expect(fetched[0]).toBe(bDevice);
      expect(result.current.devices).toEqual([bDevice]);
    });

it('drops a call from the first stint on a core when it settles after switching back (A -> B -> A)', async () => {
      const aDevice = wrap(makeRaw('a-1'));
      const scanA1 = makeScan();
      let resolveGetDevices!: (devices: Array<BeacioDevice>) => void;
      let resolveScan!: (scan: typeof scanA1) => void;
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn(() => new Promise<Array<BeacioDevice>>((r) => { resolveGetDevices = r; })),
        requestLEScan: vi.fn(() => new Promise<typeof scanA1>((r) => { resolveScan = r; })),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
      } as unknown as Beacio;

      const { result, switchTo } = await setup(coreA, coreB);
      let staleDevices: Promise<Array<BeacioDevice>> = Promise.resolve([]);
      let staleScan: Promise<BluetoothLEScan | null> = Promise.resolve(null);
      await act(async () => {
        staleDevices = result.current.getDevices();
        staleScan = result.current.requestLEScan({ acceptAllAdvertisements: true });
      });

      await switchTo(coreB);
      await switchTo(coreA);
      await act(async () => {
        resolveGetDevices([aDevice]);
        resolveScan(scanA1);
        await Promise.all([staleDevices, staleScan]);
      });

      // Started before the switches: it belongs to the first stint on A, not
      // to the current one, so it is dropped and its scan is stopped.
      expect(await staleScan).toBeNull();
      expect(scanA1.stop).toHaveBeenCalledTimes(1);
      expect(result.current.isScanning).toBe(false);
      expect(result.current.devices).toEqual([]);
    });

it('keeps a new-core call made from a child layout effect before the provider resets', async () => {
      const bDevice = wrap(makeRaw('b-1'));
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([]),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([bDevice]),
      } as unknown as Beacio;

      let ble = coreA;
      let latest!: ReturnType<typeof useBeacio>;
      // Children's layout effects run before the provider's, so this calls
      // core B's getDevices() while the provider still holds core A's session.
      const Child = () => {
        const ctx = useBeacio();
        latest = ctx;
        const { getDevices } = ctx;
        React.useLayoutEffect(() => {
          void getDevices();
        }, [getDevices]);
        return null;
      };
      const view = await renderSettled(<BeacioProvider ble={ble}><Child /></BeacioProvider>);
      ble = coreB;
      await act(async () => {
        view.rerender(<BeacioProvider ble={ble}><Child /></BeacioProvider>);
      });

      expect(coreB.getDevices).toHaveBeenCalledTimes(1);
      expect(latest.core).toBe(coreB);
      expect(latest.devices).toEqual([bDevice]);
    });

it('resets on a switch under StrictMode without touching the live scan on mount', async () => {
      const aDevice = wrap(makeRaw('a-only'));
      const scanA = makeScan();
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([aDevice]),
        requestLEScan: vi.fn().mockResolvedValue(scanA),
      } as unknown as Beacio;
      const bDevice = wrap(makeRaw('b-only'));
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([bDevice]),
      } as unknown as Beacio;

      let ble = coreA;
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <React.StrictMode><BeacioProvider ble={ble}>{children}</BeacioProvider></React.StrictMode>
      );
      const { result, rerender } = await renderHookSettled(() => useBeacio(), { wrapper });
      await act(async () => {
        await result.current.getDevices();
        await result.current.requestLEScan({ acceptAllAdvertisements: true });
      });
      // StrictMode's effect replay on mount is not a core switch.
      expect(scanA.stop).not.toHaveBeenCalled();
      expect(result.current.isScanning).toBe(true);
      expect(result.current.devices).toEqual([aDevice]);
      expect(result.current.isAvailable).toBe(true);
      expect(result.current.isLoading).toBe(false);

      ble = coreB;
      await act(async () => {
        rerender();
      });
      expect(scanA.stop).toHaveBeenCalledTimes(1);
      expect(result.current.isScanning).toBe(false);
      expect(result.current.devices).toEqual([]);
      await act(async () => {
        await result.current.getDevices();
      });
      expect(result.current.devices).toEqual([bDevice]);
    });

it('ignores the first core\'s availability check when it settles after the switch', async () => {
      let resolveAvailabilityA!: (available: boolean) => void;
      const coreA = {
        getAvailability: vi.fn(() => new Promise<boolean>((r) => { resolveAvailabilityA = r; })),
      } as unknown as Beacio;
      let resolveAvailabilityB!: (available: boolean) => void;
      const coreB = {
        getAvailability: vi.fn(() => new Promise<boolean>((r) => { resolveAvailabilityB = r; })),
      } as unknown as Beacio;

      const { result, switchToB } = await setup(coreA, coreB);
      expect(result.current.isLoading).toBe(true);
      await switchToB();

      // Core A answers after the switch: it must not mark core B's check done
      // or write core A's availability for core B.
      await act(async () => {
        resolveAvailabilityA(false);
      });
      expect(result.current.core).toBe(coreB);
      expect(result.current.isLoading).toBe(true);
      expect(result.current.isAvailable).toBe(false);

      await act(async () => {
        resolveAvailabilityB(true);
      });
      expect(result.current.isLoading).toBe(false);
      expect(result.current.isAvailable).toBe(true);
    });

it('does not let the first core\'s late availability overwrite the second core\'s', async () => {
      let resolveAvailabilityA!: (available: boolean) => void;
      const coreA = {
        getAvailability: vi.fn(() => new Promise<boolean>((r) => { resolveAvailabilityA = r; })),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
      } as unknown as Beacio;

      const { result, switchToB } = await setup(coreA, coreB);
      await switchToB();
      expect(result.current.isAvailable).toBe(true);

      await act(async () => {
        resolveAvailabilityA(false);
      });
      expect(result.current.isAvailable).toBe(true);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeNull();
    });

it('does not let a first-core requestLEScan() called after the switch stop the second core\'s scan', async () => {
      const scanA = makeScan();
      const scanB = makeScan();
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        requestLEScan: vi.fn().mockResolvedValue(scanA),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
        requestLEScan: vi.fn().mockResolvedValue(scanB),
      } as unknown as Beacio;

      const { result, switchToB } = await setup(coreA, coreB);
      // A consumer kept core A's callback (a stale closure) across the switch.
      const staleRequestLEScan = result.current.requestLEScan;
      await switchToB();
      await act(async () => {
        await result.current.requestLEScan({ acceptAllAdvertisements: true });
      });
      expect(result.current.isScanning).toBe(true);

      let stale: BluetoothLEScan | null = null;
      await act(async () => {
        stale = await staleRequestLEScan({ acceptAllAdvertisements: true });
      });
      expect(stale).toBeNull();
      // Core A's own scan is stopped (nothing would track it) ...
      expect(scanA.stop).toHaveBeenCalledTimes(1);
      // ... but core B's live scan is left alone, and still reads as live.
      expect(scanB.stop).not.toHaveBeenCalled();
      expect(result.current.isScanning).toBe(true);
      act(() => {
        result.current.stopScan();
      });
      expect(scanB.stop).toHaveBeenCalledTimes(1);
    });

it('does not expose the first core\'s availability, loading flag or error with the second core', async () => {
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockRejectedValue(new Error('A offline')),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn(() => new Promise<boolean>(() => {})),
      } as unknown as Beacio;

      const { result, snapshots, switchToB } = await setup(coreA, coreB);
      await act(async () => {
        await result.current.getDevices();
      });
      expect(result.current.isAvailable).toBe(true);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error?.message).toMatch(/A offline/);

      const before = snapshots.length;
      await switchToB();
      // Core B's check has not answered: no render that already exposes core
      // B, the first one included, may report core A's answer or error.
      const afterSwitch = snapshots.slice(before).filter((s) => s.core === coreB);
      expect(afterSwitch.length).toBeGreaterThan(0);
      for (const s of afterSwitch) {
        expect(s.isLoading).toBe(true);
        expect(s.isAvailable).toBe(false);
        expect(s.error).toBeNull();
      }
    });

it('does not let a first-core call made after the switch clear the second core\'s error', async () => {
      const coreA = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockResolvedValue([]),
        requestDevice: vi.fn().mockResolvedValue(wrap(makeRaw('a'))),
        requestLEScan: vi.fn().mockResolvedValue(null),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn().mockResolvedValue(true),
        getDevices: vi.fn().mockRejectedValue(new Error('B offline')),
      } as unknown as Beacio;

      const { result, switchToB } = await setup(coreA, coreB);
      // A consumer kept core A's callbacks (stale closures) across the switch.
      const { getDevices: staleGetDevices, requestDevice: staleRequestDevice, requestLEScan: staleRequestLEScan } = result.current;
      await switchToB();
      await act(async () => {
        await result.current.getDevices();
      });
      expect(result.current.error?.message).toMatch(/B offline/);

      await act(async () => {
        await staleGetDevices();
        await staleRequestDevice();
        await staleRequestLEScan();
      });
      // Each stale call starts with "clear the error"; that belongs to core A
      // and must not wipe the error core B raised.
      expect(result.current.error?.message).toMatch(/B offline/);
    });

it('re-checks availability when switching back to a core instead of reusing its first answer', async () => {
      const coreA = {
        getAvailability: vi.fn()
          .mockResolvedValueOnce(true)
          .mockImplementation(() => new Promise<boolean>(() => {})),
      } as unknown as Beacio;
      const coreB = {
        getAvailability: vi.fn(() => new Promise<boolean>(() => {})),
      } as unknown as Beacio;

      const { result, switchTo } = await setup(coreA, coreB);
      expect(result.current.isAvailable).toBe(true);
      expect(result.current.isLoading).toBe(false);

      await switchTo(coreB);
      await switchTo(coreA);
      // Core A's second check has not answered yet.
      expect(result.current.isLoading).toBe(true);
      expect(result.current.isAvailable).toBe(false);
    });
});
});
