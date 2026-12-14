import type { Mock } from 'vitest';
import { useEffect } from 'react';
import { renderHook, act } from '@testing-library/react';
import { useScan } from '../../src/hooks/useScan';
import { useBeacioContext } from '../../src/core/BeacioProvider';
import type { ScanOwner } from '../../src/core/BeacioContext';
import { BeacioDevice } from '@beacio/core';
import { renderHookSettled } from '../helpers/settle';

// The provider owns the handle. The hook receives cancellation for its request.
vi.mock('../../src/core/BeacioProvider', () => ({
  useBeacioContext: vi.fn()
}));

describe('useScan', () => {
  let mockRequestLEScan: Mock;
  let mockStopScan: Mock;
  let mockScan: { active: boolean; stop: Mock };

  beforeEach(() => {
    mockRequestLEScan = vi.fn();
    mockStopScan = vi.fn();
    mockScan = {
      active: false,
      stop: mockStopScan
    };

    (useBeacioContext as Mock).mockReturnValue({
      requestLEScan: (options: BluetoothLEScanOptions | undefined, owner: ScanOwner) => {
        owner.cancel = () => {
          if (mockScan.active) {mockScan.stop();}
        };
        return mockRequestLEScan(options);
      }
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Initial State', () => {
    it('should have idle scan state initially', () => {
      const { result } = renderHook(() => useScan());
      
      expect(result.current.scanState).toBe('idle');
      expect(result.current.devices).toEqual([]);
      expect(result.current.error).toBeNull();
    });
  });

  describe('Start Scanning', () => {
    it('should start scanning with filters', async () => {
      mockRequestLEScan.mockResolvedValue(mockScan);
      const { result } = renderHook(() => useScan());
      
      const filters = [{ services: ['heart_rate'] }];
      
      await act(async () => {
        await result.current.start({ filters });
      });
      
      expect(mockRequestLEScan).toHaveBeenCalledWith({ filters });
      expect(result.current.scanState).toBe('scanning');
    });

    it('should start scanning without filters', async () => {
      mockRequestLEScan.mockResolvedValue(mockScan);
      const { result } = renderHook(() => useScan());
      
      await act(async () => {
        await result.current.start();
      });
      
      expect(mockRequestLEScan).toHaveBeenCalledWith(undefined);
      expect(result.current.scanState).toBe('scanning');
    });

    it('should handle scan start errors', async () => {
      const error = new Error('Bluetooth not available');
      mockRequestLEScan.mockRejectedValue(error);
      const { result } = renderHook(() => useScan());
      
      await act(async () => {
        await result.current.start();
      });

      expect(result.current.scanState).toBe('idle');
      expect(result.current.error).toBeInstanceOf(Error);
      expect(result.current.error?.message).toBe(error.message);
    });

    it('should not start if already scanning', async () => {
      mockRequestLEScan.mockResolvedValue(mockScan);
      const { result } = renderHook(() => useScan());
      
      // Start scanning
      await act(async () => {
        await result.current.start();
      });
      
      // Try to start again
      await act(async () => {
        await result.current.start();
      });
      
      expect(mockRequestLEScan).toHaveBeenCalledTimes(1);
    });

    // start() was keyed on scanState, which it sets, so it changed
    // identity on every call. An effect keyed on start() re-ran it, and when no
    // scan started (requestLEScan() -> null) scanState went back to 'idle' and
    // the effect started another one, forever.
    it('an effect keyed on start() runs it once when no scan starts', async () => {
      mockRequestLEScan.mockResolvedValue(null);
      // Safety cap only: with the bug the effect loops, and the cap turns that
      // into a fast count mismatch instead of a hang.
      const CAP = 20;
      let effectRuns = 0;

      const { result } = await renderHookSettled(() => {
        const scan = useScan();
        const { start } = scan;
        useEffect(() => {
          effectRuns += 1;
          if (effectRuns > CAP) {return;}
          void start();
        }, [start]);
        return scan;
      });

      expect(effectRuns).toBe(1);
      expect(mockRequestLEScan).toHaveBeenCalledTimes(1);
      expect(result.current.scanState).toBe('idle');

      // A scan that never started does not block the next start(), whether
      // requestLEScan() returned null or threw.
      mockRequestLEScan.mockRejectedValueOnce(new Error('Bluetooth not available'));
      await act(async () => {
        await result.current.start();
      });
      expect(result.current.scanState).toBe('idle');
      await act(async () => {
        await result.current.start();
      });
      expect(mockRequestLEScan).toHaveBeenCalledTimes(3);
    });

    it('start() keeps its identity, and a second start() in the same tick does not request a second scan', async () => {
      mockRequestLEScan.mockResolvedValue(mockScan);
      const { result } = renderHook(() => useScan());
      const { start } = result.current;

      await act(async () => {
        await Promise.all([start(), start()]);
      });

      expect(mockRequestLEScan).toHaveBeenCalledTimes(1);
      expect(result.current.scanState).toBe('scanning');
      expect(result.current.start).toBe(start);

      act(() => {
        result.current.stop();
      });
      await act(async () => {
        await result.current.start();
      });
      expect(mockRequestLEScan).toHaveBeenCalledTimes(2);
      expect(result.current.start).toBe(start);
    });

    it('should accept additional scan options', async () => {
      mockRequestLEScan.mockResolvedValue(mockScan);
      const { result } = renderHook(() => useScan());
      
      const options = {
        filters: [{ name: 'My Device' }],
        keepRepeatedDevices: true,
        acceptAllAdvertisements: false
      };
      
      await act(async () => {
        await result.current.start(options);
      });
      
      expect(mockRequestLEScan).toHaveBeenCalledWith(options);
    });
  });

  describe('Stop Scanning', () => {
    it('should stop active scan', async () => {
      mockScan.active = true;
      mockRequestLEScan.mockResolvedValue(mockScan);
      
      const { result } = renderHook(() => useScan());
      
      // Start scanning first
      await act(async () => {
        await result.current.start();
      });
      
      // Stop scanning
      act(() => {
        result.current.stop();
      });
      
      expect(mockStopScan).toHaveBeenCalled();
      expect(result.current.scanState).toBe('stopped');
    });

    it('should handle stop when not scanning', () => {
      const { result } = renderHook(() => useScan());
      
      act(() => {
        result.current.stop();
      });
      
      expect(result.current.scanState).toBe('stopped');
      expect(mockStopScan).not.toHaveBeenCalled();
    });
  });

  describe('Device Discovery', () => {
    it('should add discovered devices', async () => {
      const mockDevice = {
        id: 'device-1',
        name: 'Test Device',
        gatt: { connected: false }
      };

      let advertisementCallback: ((event: { device: object; rssi?: number; uuids?: Array<string> }) => void) | undefined;
      mockRequestLEScan.mockImplementation(async (_options) => {
        // Capture the event listener
        setTimeout(() => {
          if (advertisementCallback) {
            advertisementCallback({
              device: mockDevice,
              uuids: ['heart_rate'],
              rssi: -50
            });
          }
        }, 10);
        return mockScan;
      });

      const { result } = renderHook(() => useScan());
      
      // Set up listener
      (navigator as unknown as { bluetooth?: { addEventListener: Mock; removeEventListener: Mock } }).bluetooth?.addEventListener.mockImplementation((event: string, callback: (event: { device: object; rssi?: number; uuids?: Array<string> }) => void) => {
        if (event === 'advertisementreceived') {
          advertisementCallback = callback;
        }
      });

      await act(async () => {
        await result.current.start();
      });

      // Wait for advertisement
      await act(async () => {
        await new Promise(resolve => { setTimeout(resolve, 20); });
      });

      expect(result.current.devices).toHaveLength(1);
      expect(result.current.devices[0]).toBeInstanceOf(BeacioDevice);
      expect((result.current.devices[0]).raw).toBe(mockDevice);
    });

    it('should prevent duplicate devices', async () => {
      const mockDevice = {
        id: 'device-1',
        name: 'Test Device',
        gatt: { connected: false }
      };

      let advertisementCallback: ((event: { device: object; rssi?: number; uuids?: Array<string> }) => void) | undefined;
      mockRequestLEScan.mockImplementation(async () => mockScan);

      const { result } = renderHook(() => useScan());
      
      (navigator as unknown as { bluetooth?: { addEventListener: Mock; removeEventListener: Mock } }).bluetooth?.addEventListener.mockImplementation((event: string, callback: (event: { device: object; rssi?: number; uuids?: Array<string> }) => void) => {
        if (event === 'advertisementreceived') {
          advertisementCallback = callback;
        }
      });

      await act(async () => {
        await result.current.start();
      });

      // Simulate multiple advertisements from same device
      act(() => {
        advertisementCallback?.({ device: mockDevice, rssi: -50 });
        advertisementCallback?.({ device: mockDevice, rssi: -48 });
        advertisementCallback?.({ device: mockDevice, rssi: -52 });
      });

      expect(result.current.devices).toHaveLength(1);
    });
  });

  describe('Clear Devices', () => {
    it('should clear all discovered devices', async () => {
      const devices = [
        { id: '1', name: 'Device 1' },
        { id: '2', name: 'Device 2' }
      ];

      mockRequestLEScan.mockResolvedValue(mockScan);
      const { result } = renderHook(() => useScan());
      
      // Add some devices first
      let advertisementCallback: ((event: { device: object; rssi?: number; uuids?: Array<string> }) => void) | undefined;
      (navigator as unknown as { bluetooth?: { addEventListener: Mock; removeEventListener: Mock } }).bluetooth?.addEventListener.mockImplementation((event: string, callback: (event: { device: object; rssi?: number; uuids?: Array<string> }) => void) => {
        if (event === 'advertisementreceived') {
          advertisementCallback = callback;
        }
      });

      await act(async () => {
        await result.current.start();
      });

      act(() => {
        devices.forEach(device => {
          advertisementCallback?.({ device, rssi: -50 });
        });
      });

      expect(result.current.devices).toHaveLength(2);

      // Clear devices
      act(() => {
        result.current.clear();
      });

      expect(result.current.devices).toEqual([]);
    });

    it('should clear error when clearing devices', async () => {
      const error = new Error('Test error');
      mockRequestLEScan.mockRejectedValueOnce(error);
      const { result } = renderHook(() => useScan());

      await act(async () => {
        await result.current.start();
      });

      expect(result.current.error).toBeInstanceOf(Error);

      act(() => {
        result.current.clear();
      });

      expect(result.current.error).toBeNull();
    });
  });

  describe('Cleanup', () => {
    it('should cleanup on unmount', async () => {
      mockScan.active = true;
      mockRequestLEScan.mockResolvedValue(mockScan);
      
      const { result, unmount } = renderHook(() => useScan());
      
      await act(async () => {
        await result.current.start();
      });

      unmount();

      expect(mockStopScan).toHaveBeenCalled();
      expect((navigator as unknown as { bluetooth?: { addEventListener: Mock; removeEventListener: Mock } }).bluetooth?.removeEventListener).toHaveBeenCalled();
    });
  });
});
