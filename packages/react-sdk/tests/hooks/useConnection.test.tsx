import { useCallback, useEffect } from 'react';
import { renderHook, act } from '@testing-library/react';

import { useConnection } from '../../src/hooks/useConnection';

import { renderHookSettled } from '../helpers/settle';
import { connectionFixture, createDevice, connectAndSettle } from './__testsupport__/connection';
vi.mock('../../src/hooks/useBluetooth');
vi.mock('../../src/hooks/useDevice');

describe("useConnection", () => {
  const { mockRequestDevice, mockDeviceConnect, mockDeviceDisconnect, mockUseDevice, setMockConnected, useMockConnected, deviceState } = connectionFixture();

// The two-scope connect helpers must leave no update
  // outside act(). tests/setup.ts now fails any react-sdk test that logs an
  // act() warning, so this file no longer carries its own guard.

  it('requests a device and then connects through useDevice', async () => {
    const selectedDevice = createDevice();
    mockRequestDevice.mockResolvedValue(selectedDevice);

    const { result } = renderHook(() => useConnection({ filters: [{ services: ['heart_rate'] }] }));

    await connectAndSettle(result);
    expect(result.current.device).toBe(selectedDevice);

    expect(mockRequestDevice).toHaveBeenCalledWith({
      filters: [{ services: ['heart_rate'] }],
      optionalServices: undefined,
      acceptAllDevices: false,
    });
    expect(mockDeviceConnect).toHaveBeenCalledTimes(1);
  });

it('reuses useDevice.connect for an already selected device', async () => {
    const selectedDevice = createDevice();
    mockRequestDevice.mockResolvedValue(selectedDevice);

    const { result } = renderHook(() => useConnection());

    await connectAndSettle(result);
    expect(result.current.device).toBe(selectedDevice);

    expect(mockRequestDevice).toHaveBeenCalledTimes(1);
    expect(mockDeviceConnect).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.connect();
    });

    expect(mockRequestDevice).toHaveBeenCalledTimes(1);
    expect(mockDeviceConnect).toHaveBeenCalledTimes(2);
  });

it('maps useDevice state into connected status and services', async () => {
    const selectedDevice = createDevice();
    mockRequestDevice.mockResolvedValue(selectedDevice);
    // RSSI-02: deferred timing (reads mockConnected) + services override. The
    // default mock returns services: [], so this test overrides services while
    // keeping the production-faithful isConnected phase.
    mockUseDevice.mockImplementation((device) => {
      const connected = useMockConnected();
      return deviceState(device, connected, {
        services: connected ? [{ uuid: '180d' } as BluetoothRemoteGATTService] : [],
      });
    });

    const { result } = renderHook(() => useConnection());

    await connectAndSettle(result);
    expect(result.current.device).toBe(selectedDevice);

    expect(result.current.status).toBe('connected');
    expect(result.current.isConnected).toBe(true);
    expect(result.current.services).toEqual([{ uuid: '180d' }]);
  });

it('does not surface an error for user-cancelled picker flows', async () => {
    mockRequestDevice.mockResolvedValue(null);
    const { result } = renderHook(() => useConnection());

    await act(async () => {
      await result.current.connect();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.status).toBe('idle');
  });

// connect() was keyed on isRequesting, which it sets, so it changed
  // identity on every call. An effect keyed on connect() re-ran it, and a
  // cancelled picker (requestDevice() -> null) flipped isRequesting back so the
  // effect opened the picker again, forever.
  it('an effect keyed on connect() opens the picker once when it is cancelled', async () => {
    mockRequestDevice.mockResolvedValue(null);
    // Safety cap only: with the bug the effect loops, and the cap turns that
    // into a fast count mismatch instead of a hang.
    const CAP = 20;
    let effectRuns = 0;

    const { result } = await renderHookSettled(() => {
      const connection = useConnection();
      const { connect } = connection;
      useEffect(() => {
        effectRuns += 1;
        if (effectRuns > CAP) {return;}
        void connect();
      }, [connect]);
      return connection;
    });

    expect(effectRuns).toBe(1);
    expect(mockRequestDevice).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();

    // The cancelled picker does not block the next explicit connect().
    await act(async () => {
      await result.current.connect();
    });
    expect(mockRequestDevice).toHaveBeenCalledTimes(2);
  });

// A code review found: callers usually pass the picker options inline, a
  // new filters array on every render. connect() must not depend on that
  // identity, or each status render re-keys it and the effect reopens the
  // picker after a cancel.
  it('inline picker options do not re-key connect(), and the next connect() uses the latest options', async () => {
    mockRequestDevice.mockResolvedValue(null);
    const CAP = 20;
    let effectRuns = 0;

    const { result, rerender } = await renderHookSettled(
      ({ service }: { service: string }) => {
        const connection = useConnection({ filters: [{ services: [service] }] });
        const { connect } = connection;
        useEffect(() => {
          effectRuns += 1;
          if (effectRuns > CAP) {return;}
          void connect();
        }, [connect]);
        return connection;
      },
      { initialProps: { service: 'heart_rate' } },
    );

    expect(effectRuns).toBe(1);
    expect(mockRequestDevice).toHaveBeenCalledTimes(1);
    expect(mockRequestDevice).toHaveBeenLastCalledWith({
      filters: [{ services: ['heart_rate'] }],
      optionalServices: undefined,
      acceptAllDevices: false,
    });

    await act(async () => {
      rerender({ service: 'battery_service' });
    });
    expect(effectRuns).toBe(1);

    await act(async () => {
      await result.current.connect();
    });
    expect(mockRequestDevice).toHaveBeenCalledTimes(2);
    expect(mockRequestDevice).toHaveBeenLastCalledWith({
      filters: [{ services: ['battery_service'] }],
      optionalServices: undefined,
      acceptAllDevices: false,
    });
  });

// A code review found: selecting a device (and disconnect() clearing it)
  // must not re-key connect() either. useDevice's connect is per-device here,
  // as in production, so connect() must also reach the CURRENT one.
  it('connect() keeps its identity through select, connect, disconnect, and reaches the current device', async () => {
    const selectedDevice = createDevice();
    mockRequestDevice.mockResolvedValue(selectedDevice);
    mockUseDevice.mockImplementation((device) => {
      const connected = useMockConnected();
      const connect = useCallback(async () => { await mockDeviceConnect(device); }, [device]);
      return deviceState(device, connected, { connect });
    });

    let effectRuns = 0;
    const { result } = renderHook(() => {
      const connection = useConnection();
      const { connect } = connection;
      useEffect(() => {
        effectRuns += 1;
      }, [connect]);
      return connection;
    });
    const { connect } = result.current;

    await connectAndSettle(result);
    expect(result.current.device).toBe(selectedDevice);
    expect(result.current.status).toBe('connected');
    expect(mockDeviceConnect).toHaveBeenCalledTimes(1);
    expect(mockDeviceConnect).toHaveBeenLastCalledWith(selectedDevice);
    expect(result.current.connect).toBe(connect);

    // Reconnect through the selected device: the per-device connect, not the
    // one useDevice returned before the selection (bound to no device).
    act(() => { setMockConnected(false); });
    await act(async () => {
      await result.current.connect();
    });
    expect(mockRequestDevice).toHaveBeenCalledTimes(1);
    expect(mockDeviceConnect).toHaveBeenCalledTimes(2);
    expect(mockDeviceConnect).toHaveBeenLastCalledWith(selectedDevice);

    // disconnect() then connect() in one handler: the picker, not a reconnect.
    mockRequestDevice.mockResolvedValue(null);
    await act(async () => {
      result.current.disconnect();
      await result.current.connect();
    });
    expect(result.current.device).toBeNull();
    expect(mockRequestDevice).toHaveBeenCalledTimes(2);
    expect(mockDeviceConnect).toHaveBeenCalledTimes(2);
    expect(result.current.connect).toBe(connect);
    expect(effectRuns).toBe(1);
  });

it('a second connect() while the picker is open does not open another', async () => {
    let resolvePicker!: (device: null) => void;
    mockRequestDevice.mockImplementation(() => new Promise((resolve) => { resolvePicker = resolve; }));
    const { result } = renderHook(() => useConnection());
    const { connect } = result.current;

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = connect();
      second = connect();
    });
    expect(mockRequestDevice).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('requesting');

    await act(async () => {
      resolvePicker(null);
      await Promise.all([first, second]);
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.connect).toBe(connect);
  });

it('disconnects through useDevice and clears the selected device', async () => {
    const selectedDevice = createDevice();
    mockRequestDevice.mockResolvedValue(selectedDevice);
    const { result } = renderHook(() => useConnection());

    await connectAndSettle(result);
    expect(result.current.device).toBe(selectedDevice);

    act(() => {
      result.current.disconnect();
    });

    expect(mockDeviceDisconnect).toHaveBeenCalledTimes(1);
    expect(result.current.device).toBeNull();
    expect(result.current.status).toBe('idle');
  });
});
