import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';
import type { Beacio} from '@beacio/core';
import { BeacioDevice } from '@beacio/core';
import { renderHookSettled, renderSettled } from '../helpers/settle';
import { providerBluetoothFixture } from './__testsupport__/provider';

describe("BeacioProvider", () => {
  const mockBluetooth = providerBluetoothFixture();

it('renders children and provides context', async () => {
    const TestComponent = () => {
      const context = useBeacio();
      return <div>{context.isLoading ? 'Loading' : 'Ready'}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <div>Child</div>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText('Child')).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
  });

it('tracks requested devices with BeacioDevice wrappers', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'Wrapped';
    mockBluetooth.requestDevice = vi.fn().mockResolvedValue(rawDevice);

    const TestComponent = () => {
      const { requestDevice, devices } = useBeacio();

      React.useEffect(() => {
        void requestDevice({ acceptAllDevices: true });
      }, [requestDevice]);

      return <div>{devices[0] instanceof BeacioDevice ? 'Wrapped device' : 'Missing device'}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText('Wrapped device')).toBeInTheDocument();
  });

it('reuses cached wrappers returned from getDevices', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'Cached';

    // A real Beacio core already dedupes wrappers by id (wrapDevice), which
    // would hide a broken provider cache. This stub core mints a FRESH wrapper
    // for every entry, so only the provider's cacheDevice can make the two
    // entries the same object.
    const minted: Array<BeacioDevice> = [];
    const mint = () => {
      const wrapper = new BeacioDevice(rawDevice as unknown as BluetoothDevice);
      minted.push(wrapper);
      return wrapper;
    };
    const ble = {
      getAvailability: vi.fn().mockResolvedValue(true),
      getDevices: vi.fn(async () => [mint(), mint()]),
    } as unknown as Beacio;

    const seen: Array<Array<BeacioDevice>> = [];

    const TestComponent = () => {
      const { getDevices } = useBeacio();

      React.useEffect(() => {
        void getDevices().then((devices) => {
          seen.push(devices);
        });
      }, [getDevices]);

      return <div>Loaded</div>;
    };

    await renderSettled(
      <BeacioProvider ble={ble}>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(seen).toHaveLength(1);
    expect(minted).toHaveLength(2);
    expect(minted[0]).not.toBe(minted[1]);
    expect(seen[0][0]).toBe(minted[0]);
    expect(seen[0][1]).toBe(minted[0]);
  });

it('tracks multiple devices from successive requestDevice calls', async () => {
    const makeRawDevice = (id: string, name: string) => {
      const d = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
      d.id = id;
      d.name = name;
      return d;
    };

    let callCount = 0;
    mockBluetooth.requestDevice = vi.fn().mockImplementation(() => {
      callCount++;
      return Promise.resolve(makeRawDevice(`device-${callCount}`, `Device ${callCount}`));
    });

    const TestComponent = () => {
      const { requestDevice, devices } = useBeacio();

      React.useEffect(() => {
        void (async () => {
          await requestDevice({ acceptAllDevices: true });
          await requestDevice({ acceptAllDevices: true });
        })();
      }, [requestDevice]);

      return <div>Count: {devices.length}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText('Count: 2')).toBeInTheDocument();
  });

it('does not duplicate a device with the same id on repeated requestDevice calls', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-dup';
    rawDevice.name = 'Duplicate';
    mockBluetooth.requestDevice = vi.fn().mockResolvedValue(rawDevice);

    const TestComponent = () => {
      const { requestDevice, devices } = useBeacio();

      React.useEffect(() => {
        void (async () => {
          await requestDevice({ acceptAllDevices: true });
          await requestDevice({ acceptAllDevices: true });
        })();
      }, [requestDevice]);

      return <div>Count: {devices.length}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(mockBluetooth.requestDevice).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Count: 1')).toBeInTheDocument();
  });

it('provides a stable context reference across re-renders', async () => {
    const snapshots: Array<ReturnType<typeof useBeacio>> = [];

    const TestComponent = () => {
      const context = useBeacio();
      snapshots.push(context);
      return <div>Render {snapshots.length}</div>;
    };

    const { rerender } = await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText(/Render/)).toBeInTheDocument();

    rerender(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    // requestDevice callback should be referentially stable between renders
    const last = snapshots.at(-1);
    const prev = snapshots.at(-2);
    if (last === undefined || prev === undefined) {throw new Error('expected two render snapshots');}
    expect(last.requestDevice).toBe(prev.requestDevice);
    expect(last.stopScan).toBe(prev.stopScan);
  });

it('throws when useBeacio is used outside of BeacioProvider', () => {
    const TestComponent = () => {
      useBeacio();
      return <div>Should not render</div>;
    };

    // tests/setup.ts's console.error is already silent; replacing or restoring
    // it would blind the act() guard.
    expect(() => {
      render(<TestComponent />);
    }).toThrow('useBeacio must be used within a BeacioProvider');
  });

it('cleans up event listener on unmount', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const { unmount } = await renderSettled(
      <BeacioProvider>
        <div>Child</div>
      </BeacioProvider>,
    );

    expect(addSpy).toHaveBeenCalledWith('beacio:extension:ready', expect.any(Function));

    unmount();

    expect(removeSpy).toHaveBeenCalledWith('beacio:extension:ready', expect.any(Function));

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

// The action callbacks read the device list from a ref that must be
  // written in step with every devices update. If getDevices() stopped writing
  // it, a later requestDevice() would append to a stale list (dropping the
  // fetched devices) and a failed getDevices() would fall back to a stale list.
  it('requestDevice and the getDevices fallback build on the latest fetched list', async () => {
    const makeRawDevice = (id: string) => {
      const d = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
      d.id = id;
      d.name = id;
      return d;
    };
    const paired = makeRawDevice('device-paired');
    const picked = makeRawDevice('device-picked');
    mockBluetooth.getDevices = vi.fn().mockResolvedValue([paired]);
    mockBluetooth.requestDevice = vi.fn().mockResolvedValue(picked);

    const { result } = await renderHookSettled(() => useBeacio(), { wrapper: BeacioProvider });

    let fetched: Array<BeacioDevice> = [];
    let requested: BeacioDevice | null = null;
    await act(async () => {
      fetched = await result.current.getDevices();
      requested = await result.current.requestDevice({ acceptAllDevices: true });
    });
    expect(fetched.map((d) => d.id)).toEqual(['device-paired']);
    expect(result.current.devices).toEqual([fetched[0], requested]);

    mockBluetooth.getDevices = vi.fn().mockRejectedValue(new Error('Network error'));
    let fallback: Array<BeacioDevice> = [];
    await act(async () => {
      fallback = await result.current.getDevices();
    });
    expect(result.current.error?.message).toMatch(/Network error/);
    expect(fallback).toBe(result.current.devices);
    expect(fallback).toEqual([fetched[0], requested]);
  });
});
