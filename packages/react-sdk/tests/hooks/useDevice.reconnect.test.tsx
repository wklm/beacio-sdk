import { renderHook, act } from '@testing-library/react';

import { useDevice } from '../../src/hooks/useDevice';
import type { BeacioDevice } from '@beacio/core';
import { renderHookSettled } from '../helpers/settle';
import type { createMockDevice} from './__testsupport__/device';
import { deviceFixture, wrapper } from './__testsupport__/device';

describe("useDevice Hook", () => {
  const fixture = deviceFixture();

// Behavioural checks for the four UseDeviceReturn members that had no
  // result.current read here. Each test asserts what the member DOES, so dropping
  // the member from the hook's return literal (or breaking its behaviour) reds a
  // test that is not the member-list probe.
  describe('Connection state and auto-reconnect', () => {
    // Capture the LATEST device.on() handlers. The sync effect re-subscribes
    // whenever autoReconnect changes, so a stale handler would hide the toggle.
    function captureDeviceEvents(device: ReturnType<typeof createMockDevice>) {
      const handlers: Partial<Record<'disconnected' | 'reconnected', () => void>> = {};
      device.on.mockImplementation((event: 'disconnected' | 'reconnected', fn: () => void) => {
        handlers[event] = fn;
        return vi.fn();
      });
      return {
        fire(event: 'disconnected' | 'reconnected') {
          const handler = handlers[event];
          if (!handler) {throw new Error(`useDevice never subscribed to '${event}'`);}
          handler();
        },
      };
    }

    // Simulate the link dropping: the GATT flag clears, then the event fires.
    function dropLink(device: ReturnType<typeof createMockDevice>, events: ReturnType<typeof captureDeviceEvents>) {
      act(() => {
        device.connected = false;
        events.fire('disconnected');
      });
    }

    // One stable options object per test: a fresh literal each render would
    // re-run the options sync effect and reset autoReconnect on every render.
    const reconnectOptions = {
      autoReconnect: true,
      reconnectAttempts: 3,
      reconnectDelay: 100,
      reconnectBackoffMultiplier: 2,
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('connectionState walks disconnected -> connecting -> connected -> disconnected', async () => {
      let finishConnect!: () => void;
      fixture.mockDevice.connect.mockImplementation(() => new Promise<void>((resolve) => {
        finishConnect = () => {
          fixture.mockDevice.connected = true;
          resolve();
        };
      }));

      const { result } = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });
      expect(result.current.connectionState).toBe('disconnected');

      let connecting!: Promise<void>;
      act(() => {
        connecting = result.current.connect();
      });
      expect(result.current.connectionState).toBe('connecting');

      await act(async () => {
        finishConnect();
        await connecting;
      });
      expect(result.current.connectionState).toBe('connected');

      act(() => {
        result.current.disconnect();
      });
      expect(fixture.mockDevice.disconnect).toHaveBeenCalledTimes(1);
      expect(result.current.connectionState).toBe('disconnected');
    });

    it('connectionState starts connected for an already-connected device and drops on a disconnected event', async () => {
      fixture.mockDevice.connected = true;
      const events = captureDeviceEvents(fixture.mockDevice);

      const { result } = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });
      expect(result.current.connectionState).toBe('connected');

      dropLink(fixture.mockDevice, events);
      expect(result.current.connectionState).toBe('disconnected');

      // 'reconnected' also reloads services (a mocked promise), so settle it inside act().
      await act(async () => {
        fixture.mockDevice.connected = true;
        events.fire('reconnected');
      });
      expect(result.current.connectionState).toBe('connected');
    });

    it('connectionState falls back to disconnected when connect() rejects', async () => {
      fixture.mockDevice.connect.mockRejectedValue(new Error('Connection failed'));

      const { result } = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        await result.current.connect();
      });
      expect(result.current.connectionState).toBe('disconnected');
    });

    it('autoReconnect defaults to false and follows options.autoReconnect', async () => {
      const off = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });
      expect(off.result.current.autoReconnect).toBe(false);

      const on = await renderHookSettled(
        () => useDevice(fixture.mockDevice as unknown as BeacioDevice, reconnectOptions),
        { wrapper },
      );
      expect(on.result.current.autoReconnect).toBe(true);
    });

    it('autoReconnect off: a dropped link is not retried', async () => {
      vi.useFakeTimers();
      const events = captureDeviceEvents(fixture.mockDevice);
      const options = { ...reconnectOptions, autoReconnect: false };

      const { result } = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice, options), { wrapper });
      await act(async () => {
        await result.current.connect();
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(1);

      dropLink(fixture.mockDevice, events);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(1);
      expect(result.current.reconnectAttempt).toBe(0);
      expect(result.current.connectionState).toBe('disconnected');
    });

    it('setAutoReconnect(true) flips autoReconnect and makes a dropped link reconnect', async () => {
      vi.useFakeTimers();
      const events = captureDeviceEvents(fixture.mockDevice);
      const options = { ...reconnectOptions, autoReconnect: false };

      const { result } = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice, options), { wrapper });
      await act(async () => {
        await result.current.connect();
      });

      act(() => {
        result.current.setAutoReconnect(true);
      });
      expect(result.current.autoReconnect).toBe(true);

      dropLink(fixture.mockDevice, events);
      expect(result.current.connectionState).toBe('disconnected');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(reconnectOptions.reconnectDelay);
      });

      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(2);
      expect(result.current.connectionState).toBe('connected');
    });

    it('setAutoReconnect(false) flips autoReconnect, cancels the pending retry and resets reconnectAttempt', async () => {
      vi.useFakeTimers();
      const events = captureDeviceEvents(fixture.mockDevice);

      const { result } = await renderHookSettled(
        () => useDevice(fixture.mockDevice as unknown as BeacioDevice, reconnectOptions),
        { wrapper },
      );
      await act(async () => {
        await result.current.connect();
      });

      dropLink(fixture.mockDevice, events);
      expect(result.current.reconnectAttempt).toBe(1);

      act(() => {
        result.current.setAutoReconnect(false);
      });
      expect(result.current.autoReconnect).toBe(false);
      expect(result.current.reconnectAttempt).toBe(0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(1);
      expect(result.current.connectionState).toBe('disconnected');

      // And a later drop stays down too: the toggle governs behaviour, not just the flag.
      // 'reconnected' also reloads services (a mocked promise), so settle it inside act().
      await act(async () => {
        fixture.mockDevice.connected = true;
        events.fire('reconnected');
      });
      dropLink(fixture.mockDevice, events);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(1);
      expect(result.current.reconnectAttempt).toBe(0);
    });

    it('reconnectAttempt counts 0 -> 1 -> 2 across a failed retry and returns to 0 on success', async () => {
      vi.useFakeTimers();
      const events = captureDeviceEvents(fixture.mockDevice);

      const { result } = await renderHookSettled(
        () => useDevice(fixture.mockDevice as unknown as BeacioDevice, reconnectOptions),
        { wrapper },
      );
      await act(async () => {
        await result.current.connect();
      });
      expect(result.current.reconnectAttempt).toBe(0);

      // First retry fails, second succeeds (the default mock implementation).
      fixture.mockDevice.connect.mockImplementationOnce(async () => {
        throw new Error('still out of range');
      });

      dropLink(fixture.mockDevice, events);
      expect(result.current.reconnectAttempt).toBe(1);
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(1);

      // Attempt 1 fires after reconnectDelay (100 ms) and fails -> attempt 2 is scheduled.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(2);
      expect(result.current.reconnectAttempt).toBe(2);
      expect(result.current.connectionState).toBe('disconnected');

      // Attempt 2 backs off to 200 ms; it has not fired 199 ms in.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(199);
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(2);
      expect(result.current.reconnectAttempt).toBe(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(3);
      expect(result.current.reconnectAttempt).toBe(0);
      expect(result.current.connectionState).toBe('connected');
      expect(result.current.error).toBeNull();
    });

    it('a manual disconnect() cancels auto-reconnect: the pending retry, the attempt count, and the disconnected event it causes', async () => {
      vi.useFakeTimers();
      const events = captureDeviceEvents(fixture.mockDevice);

      const { result } = await renderHookSettled(
        () => useDevice(fixture.mockDevice as unknown as BeacioDevice, reconnectOptions),
        { wrapper },
      );
      await act(async () => {
        await result.current.connect();
      });

      dropLink(fixture.mockDevice, events);
      expect(result.current.reconnectAttempt).toBe(1);

      // The user gives up on the link while a retry is pending. A real GATT
      // teardown then fires 'disconnected', which must not re-arm a retry.
      act(() => {
        result.current.disconnect();
      });
      expect(result.current.reconnectAttempt).toBe(0);
      act(() => {
        events.fire('disconnected');
      });
      expect(result.current.reconnectAttempt).toBe(0);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(fixture.mockDevice.connect).toHaveBeenCalledTimes(1);
      expect(result.current.reconnectAttempt).toBe(0);
      expect(result.current.connectionState).toBe('disconnected');
    });

    it('a reconnected event resets reconnectAttempt to 0', async () => {
      vi.useFakeTimers();
      const events = captureDeviceEvents(fixture.mockDevice);

      const { result } = await renderHookSettled(
        () => useDevice(fixture.mockDevice as unknown as BeacioDevice, reconnectOptions),
        { wrapper },
      );
      await act(async () => {
        await result.current.connect();
      });

      dropLink(fixture.mockDevice, events);
      expect(result.current.reconnectAttempt).toBe(1);

      // The link comes back on its own before the hook's retry fires.
      // 'reconnected' also reloads services (a mocked promise), so settle it inside act().
      await act(async () => {
        fixture.mockDevice.connected = true;
        events.fire('reconnected');
      });
      expect(result.current.reconnectAttempt).toBe(0);
      expect(result.current.connectionState).toBe('connected');

      // Drain the still-armed retry timer inside act() so nothing fires after the test.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(result.current.connectionState).toBe('connected');
    });
  });

describe('Hook return values', () => {
    // The 17-line toHaveProperty member probe that stood here was
    // deleted. Dropping ANY member from useDevice's return literal now reds at
    // least one behavioural test in this file (mutation evidence in its pull request),
    // so the probe no longer guarded anything the behaviour tests do not.

    it('should delegate advertisement watching to the device', async () => {
      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        await result.current.watchAdvertisements();
      });

      expect(fixture.mockDevice.watchAdvertisements).toHaveBeenCalled();
      expect(result.current.isWatchingAdvertisements).toBe(true);

      await act(async () => {
        await result.current.unwatchAdvertisements();
      });

      expect(fixture.mockDevice.unwatchAdvertisements).toHaveBeenCalled();
      expect(result.current.isWatchingAdvertisements).toBe(false);
    });

    it('should initialize advertisement watching state from the raw device', async () => {
      fixture.mockDevice.raw.watchingAdvertisements = true;

      const { result } = await renderHookSettled(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      expect(result.current.isWatchingAdvertisements).toBe(true);
    });

    it('should delegate forget to the device', async () => {
      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        await result.current.forget();
      });

      expect(fixture.mockDevice.forget).toHaveBeenCalled();
      expect(result.current.isWatchingAdvertisements).toBe(false);
      expect(result.current.connectionPriority).toBeNull();
    });

    it('should report GATT_OPERATION_FAILED when watchAdvertisements is not supported', async () => {
      fixture.mockDevice.raw.watchAdvertisements = undefined;

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        try {
          await result.current.watchAdvertisements();
        } catch { /* error surfaces via result.current.error, asserted below */ }
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.code).toBe('GATT_OPERATION_FAILED');
    });

    it('should report GATT_OPERATION_FAILED when unwatchAdvertisements is not supported', async () => {
      fixture.mockDevice.raw.unwatchAdvertisements = undefined;

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        try {
          await result.current.unwatchAdvertisements();
        } catch { /* error surfaces via result.current.error, asserted below */ }
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.code).toBe('GATT_OPERATION_FAILED');
    });

    it('should report GATT_OPERATION_FAILED when forget is not supported', async () => {
      fixture.mockDevice.raw.forget = undefined;

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        try {
          await result.current.forget();
        } catch { /* error surfaces via result.current.error, asserted below */ }
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.code).toBe('GATT_OPERATION_FAILED');
    });

    it('should delegate connection priority requests to raw GATT', async () => {
      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        await result.current.setConnectionPriority('high');
      });

      expect(fixture.mockDevice.raw.gatt.requestConnectionPriority).toHaveBeenCalledWith('high');
      expect(result.current.connectionPriority).toBe('high');
    });

    it('should handle null device gracefully', async () => {
      const { result } = await renderHookSettled(() => useDevice(null), { wrapper });

      expect(result.current.device).toBeNull();
      expect(result.current.isConnected).toBe(false);
      expect(result.current.isWatchingAdvertisements).toBe(false);
      expect(result.current.connectionPriority).toBeNull();
      expect(result.current.services).toEqual([]);
    });
  });
});
