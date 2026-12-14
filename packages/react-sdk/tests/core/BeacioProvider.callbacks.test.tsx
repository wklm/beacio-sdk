import React from 'react';
import { act, screen } from '@testing-library/react';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';

import { renderHookSettled, renderSettled } from '../helpers/settle';
import { providerBluetoothFixture } from './__testsupport__/provider';

describe("BeacioProvider", () => {
  const mockBluetooth = providerBluetoothFixture();

// getDevices() used to change identity after every call (its deps
  // included `devices`, which it replaces), so an effect keyed on it re-fetched
  // forever.
  it('getDevices keeps its identity across a call', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'Cached';
    mockBluetooth.getDevices = vi.fn().mockResolvedValue([rawDevice]);

    const { result } = await renderHookSettled(() => useBeacio(), { wrapper: BeacioProvider });
    const before = result.current.getDevices;
    await act(async () => {
      await before();
    });

    expect(mockBluetooth.getDevices).toHaveBeenCalledTimes(1);
    expect(result.current.getDevices).toBe(before);
  });

it('an effect keyed on getDevices fetches once and settles', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'Paired';
    mockBluetooth.getDevices = vi.fn().mockResolvedValue([rawDevice]);

    // Safety cap only: with the bug the effect re-runs forever, so the settled
    // render would never return. Capping keeps that failure a fast, readable
    // call-count mismatch instead of a timeout. A fixed provider never gets near it.
    const CAP = 20;
    let effectRuns = 0;

    const TestComponent = () => {
      const { getDevices, devices } = useBeacio();

      React.useEffect(() => {
        effectRuns += 1;
        if (effectRuns > CAP) {return;}
        void getDevices();
      }, [getDevices]);

      return <div>Devices: {devices.length}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText('Devices: 1')).toBeInTheDocument();
    expect(effectRuns).toBe(1);
    expect(mockBluetooth.getDevices).toHaveBeenCalledTimes(1);
  });

// StrictMode mounts, unmounts and remounts every effect once in development,
  // so the consumer effect runs exactly twice. The callbacks keep their
  // identity through that, and the effect settles there instead of looping.
  it('under StrictMode an effect keyed on getDevices runs only the double mount', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'Paired';
    mockBluetooth.getDevices = vi.fn().mockResolvedValue([rawDevice]);

    const CAP = 20;
    let effectRuns = 0;
    const seenGetDevices = new Set<unknown>();

    const TestComponent = () => {
      const { getDevices, devices } = useBeacio();
      seenGetDevices.add(getDevices);

      React.useEffect(() => {
        effectRuns += 1;
        if (effectRuns > CAP) {return;}
        void getDevices();
      }, [getDevices]);

      return <div>Devices: {devices.length}</div>;
    };

    await renderSettled(
      <React.StrictMode>
        <BeacioProvider>
          <TestComponent />
        </BeacioProvider>
      </React.StrictMode>,
    );

    expect(screen.getByText('Devices: 1')).toBeInTheDocument();
    expect(effectRuns).toBe(2);
    expect(mockBluetooth.getDevices).toHaveBeenCalledTimes(2);
    expect(seenGetDevices.size).toBe(1);
  });

it('action callbacks keep their identity across calls', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'Requested';
    mockBluetooth.requestDevice = vi.fn().mockResolvedValue(rawDevice);
    mockBluetooth.getDevices = vi.fn().mockResolvedValue([rawDevice]);
    const firstScan = { active: true, stop: vi.fn() };
    const secondScan = { active: true, stop: vi.fn() };
    mockBluetooth.requestLEScan = vi.fn()
      .mockResolvedValueOnce(firstScan)
      .mockResolvedValueOnce(secondScan);

    const { result } = await renderHookSettled(() => useBeacio(), { wrapper: BeacioProvider });
    const before = result.current;

    await act(async () => {
      await before.requestDevice({ acceptAllDevices: true });
      await before.getDevices();
      await before.requestLEScan({ acceptAllAdvertisements: true });
    });
    expect(result.current.isScanning).toBe(true);
    expect(result.current.requestDevice).toBe(before.requestDevice);
    expect(result.current.getDevices).toBe(before.getDevices);
    expect(result.current.requestLEScan).toBe(before.requestLEScan);
    expect(result.current.stopScan).toBe(before.stopScan);

    // A second scan still stops the first, and stopScan still stops the live one.
    await act(async () => {
      await result.current.requestLEScan({ acceptAllAdvertisements: true });
    });
    expect(firstScan.stop).toHaveBeenCalledTimes(1);
    expect(secondScan.stop).not.toHaveBeenCalled();

    act(() => {
      result.current.stopScan();
    });
    expect(secondScan.stop).toHaveBeenCalledTimes(1);
    expect(result.current.isScanning).toBe(false);
    expect(result.current.requestLEScan).toBe(before.requestLEScan);
    expect(result.current.stopScan).toBe(before.stopScan);
  });
});
