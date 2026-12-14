import { renderHook, act } from '@testing-library/react';

import { useDevice } from '../../src/hooks/useDevice';
import type { BeacioDevice } from '@beacio/core';

import { deviceFixture, wrapper } from './__testsupport__/device';

describe("useDevice Hook", () => {
  const fixture = deviceFixture();

describe('Device connection', () => {
    it('should connect to a device', async () => {
      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      expect(result.current.isConnected).toBe(false);
      expect(result.current.isConnecting).toBe(false);

      await act(async () => {
        await result.current.connect();
      });

      expect(fixture.mockDevice.connect).toHaveBeenCalled();
      expect(result.current.isConnected).toBe(true);
      expect(result.current.isConnecting).toBe(false);
    });

    it('should disconnect from a device', async () => {
      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      // First connect
      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.isConnected).toBe(true);

      // Then disconnect
      act(() => {
        result.current.disconnect();
      });

      expect(fixture.mockDevice.disconnect).toHaveBeenCalled();
      expect(result.current.isConnected).toBe(false);
    });

    it('should handle connection errors', async () => {
      const error = new Error('Connection failed');
      fixture.mockDevice.connect.mockRejectedValue(error);

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.message).toBe(error.message);
      expect(result.current.isConnected).toBe(false);
    });

  });

describe('Service discovery', () => {
    it('should get primary services', async () => {
      const mockServices = [
        { uuid: 'service-1', isPrimary: true },
        { uuid: 'service-2', isPrimary: true }
      ];
      fixture.mockDevice.getPrimaryServices.mockResolvedValue(mockServices);

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      // Connect first
      await act(async () => {
        await result.current.connect();
      });

      // connect() awaits service discovery, so the act() above settled it
      expect(result.current.services).toEqual(mockServices);
    });

    it('should handle service discovery errors', async () => {
      const error = new Error('Service discovery failed');
      fixture.mockDevice.getPrimaryServices.mockRejectedValue(error);

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.message).toBe(error.message);
      expect(result.current.services).toEqual([]);
    });
  });

describe('Event handling', () => {
    it('should handle disconnect events', async () => {
      // Capture the disconnect callback passed to device.on('disconnected', fn)
      let disconnectCallback: (() => void) | null = null;
      fixture.mockDevice.on.mockImplementation((event: string, fn: () => void) => {
        if (event === 'disconnected') {disconnectCallback = fn;}
        return vi.fn(); // unsub fn
      });

      const { result } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      // Connect first
      await act(async () => {
        await result.current.connect();
      });

      expect(result.current.isConnected).toBe(true);

      // Simulate disconnect event
      if (disconnectCallback) {
        act(() => {
          disconnectCallback!();
        });
      }

      expect(result.current.isConnected).toBe(false);
    });

    it('should clean up event listeners on unmount', () => {
      const unsubFn = vi.fn();
      fixture.mockDevice.on.mockReturnValue(unsubFn);

      const { unmount } = renderHook(() => useDevice(fixture.mockDevice as unknown as BeacioDevice), { wrapper });

      unmount();

      // The useEffect cleanup calls the unsub function returned by device.on()
      expect(unsubFn).toHaveBeenCalled();
    });
  });
});
