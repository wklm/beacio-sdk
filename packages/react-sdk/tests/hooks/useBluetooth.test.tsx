import type { Mock } from 'vitest';
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { BeacioProvider } from '../../src/core/BeacioProvider';
import { useBluetooth } from '../../src/hooks/useBluetooth';
import { BeacioDevice, BeacioError } from '@beacio/core';
import { renderHookSettled, settle } from '../helpers/settle';

type MockBTDevice = { id: string; name: string; gatt?: { connect: Mock; disconnect?: Mock; getPrimaryService?: Mock; getPrimaryServices?: Mock } };
type MockBTGlobal = { BluetoothDevice: new () => MockBTDevice };

describe('useBluetooth Hook', () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <BeacioProvider>{children}</BeacioProvider>
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Availability checks', () => {
    it('should return availability status', async () => {
      const { result } = renderHook(() => useBluetooth(), { wrapper });
      
      // Initial state should be false
      expect(result.current.isAvailable).toBe(false);

      // Settle the provider's mocked getAvailability() inside act()
      await settle();
      expect(result.current.isAvailable).toBe(true);
      
      expect(navigator.bluetooth.getAvailability).toHaveBeenCalledTimes(1);
    });

    it('should detect extension installation', async () => {
      const originalBeacio = (navigator as { beacio?: object }).beacio;
      Object.defineProperty(navigator, 'beacio', {
        value: { __beacio: true },
        writable: true,
        configurable: true,
      });

      try {
        const { result } = await renderHookSettled(() => useBluetooth(), { wrapper });

        expect(result.current.isExtensionInstalled).toBe(true);

        expect((navigator as { beacio?: { __beacio?: boolean } }).beacio?.__beacio).toBe(true);
      } finally {
        Object.defineProperty(navigator, 'beacio', {
          value: originalBeacio,
          writable: true,
          configurable: true,
        });
      }
    });

    it('should determine browser support', async () => {
      // Ensure window.isSecureContext is true in test environment
      Object.defineProperty(window, 'isSecureContext', {
        value: true,
        writable: false
      });
      
      const { result } = await renderHookSettled(() => useBluetooth(), { wrapper });
      
      // Should be true in test environment with mocked navigator.bluetooth
      expect(result.current.isSupported).toBe(true);
    });
  });

  describe('Device management', () => {
    it('should request a device', async () => {
      const mockDevice = new (global as unknown as MockBTGlobal).BluetoothDevice();
      mockDevice.id = 'test-device-123';
      mockDevice.name = 'Test Device';
      
      const mockRequestDevice = vi.fn().mockResolvedValue(mockDevice);
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });

      const selected: { device: BeacioDevice | null } = { device: null };
      
      await act(async () => {
        selected.device = await result.current.requestDevice({
          acceptAllDevices: true
        });
      });

      expect(mockRequestDevice).toHaveBeenCalledWith({
        acceptAllDevices: true
      });
      expect(selected.device).toBeInstanceOf(BeacioDevice);
      expect(selected.device?.raw).toBe(mockDevice);
    });

    it('should handle device request cancellation', async () => {
      const mockRequestDevice = vi.fn().mockRejectedValue(
        new DOMException('User cancelled', 'NotFoundError')
      );
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });

      const selected: { device: BeacioDevice | null } = { device: null };
      
      await act(async () => {
        selected.device = await result.current.requestDevice({
          acceptAllDevices: true
        });
      });

      expect(selected.device).toBeNull();
    });

    it('should handle device request errors', async () => {
      const error = new Error('Bluetooth not available');
      const mockRequestDevice = vi.fn().mockRejectedValue(error);
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });
      
      await act(async () => {
        await result.current.requestDevice({
          acceptAllDevices: true
        });
      });

      expect(result.current.error).toBeInstanceOf(BeacioError);
      expect(result.current.error?.message).toBe(error.message);
    });

    it('should get previously paired devices', async () => {
      const mockDevices = [
      new (global as unknown as MockBTGlobal).BluetoothDevice(),
      new (global as unknown as MockBTGlobal).BluetoothDevice()
      ];
      mockDevices[0].id = 'device-1';
      mockDevices[1].id = 'device-2';
      
      // Update the global mock
      (navigator.bluetooth.getDevices as Mock).mockResolvedValue(mockDevices);

      const { result } = renderHook(() => useBluetooth(), { wrapper });

      let devices: Array<BeacioDevice> = [];
      
      await act(async () => {
        devices = await result.current.getDevices();
      });

      expect(navigator.bluetooth.getDevices).toHaveBeenCalled();
      expect(devices).toHaveLength(2);
      expect(devices[0]).toBeInstanceOf(BeacioDevice);
      expect(devices[1]).toBeInstanceOf(BeacioDevice);
      expect((devices[0] as { raw: object }).raw).toBe(mockDevices[0]);
      expect((devices[1] as { raw: object }).raw).toBe(mockDevices[1]);
    });

    it('should filter devices by service UUID', async () => {
      const mockDevice = new (global as unknown as MockBTGlobal).BluetoothDevice();
      mockDevice.id = 'heart-rate-device';
      
      const mockRequestDevice = vi.fn().mockResolvedValue(mockDevice);
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });
      
      await act(async () => {
        await result.current.requestDevice({
          filters: [{ services: ['heart_rate'] }]
        });
      });

      expect(mockRequestDevice).toHaveBeenCalledWith({
        filters: [{ services: ['0000180d-0000-1000-8000-00805f9b34fb'] }],
        optionalServices: undefined,
        exclusionFilters: undefined,
      });
    });

    it('should filter devices by name', async () => {
      const mockDevice = new (global as unknown as MockBTGlobal).BluetoothDevice();
      mockDevice.name = 'My Device';
      
      const mockRequestDevice = vi.fn().mockResolvedValue(mockDevice);
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });
      
      await act(async () => {
        await result.current.requestDevice({
          filters: [{ name: 'My Device' }]
        });
      });

      expect(mockRequestDevice).toHaveBeenCalledWith({
        filters: [{ name: 'My Device' }]
      });
    });

    it('should handle optional services', async () => {
      const mockDevice = new (global as unknown as MockBTGlobal).BluetoothDevice();
      
      const mockRequestDevice = vi.fn().mockResolvedValue(mockDevice);
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });
      
      await act(async () => {
        await result.current.requestDevice({
          filters: [{ services: ['heart_rate'] }],
          optionalServices: ['battery_service', 'device_information']
        });
      });

      expect(mockRequestDevice).toHaveBeenCalledWith({
        filters: [{ services: ['0000180d-0000-1000-8000-00805f9b34fb'] }],
        optionalServices: [
          '0000180f-0000-1000-8000-00805f9b34fb',
          '0000180a-0000-1000-8000-00805f9b34fb',
        ],
        exclusionFilters: undefined,
      });
    });
  });

  describe('Error handling', () => {
    it('should clear error on successful operation', async () => {
      const error = new Error('Previous error');
      const mockDevice = new (global as unknown as MockBTGlobal).BluetoothDevice();
      
      // First set an error
      const mockRequestDevice = vi.fn()
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce(mockDevice);
      if (navigator.bluetooth) {
        navigator.bluetooth.requestDevice = mockRequestDevice;
      }

      const { result } = renderHook(() => useBluetooth(), { wrapper });
      
      // First request should fail
      await act(async () => {
        await result.current.requestDevice({ acceptAllDevices: true });
      });

      expect(result.current.error).toBeInstanceOf(BeacioError);
      expect(result.current.error?.message).toBe(error.message);
      
      // Second request should succeed and clear error
      await act(async () => {
        await result.current.requestDevice({ acceptAllDevices: true });
      });
      
      expect(result.current.error).toBeNull();
    });
  });

  describe('Hook return values', () => {
    it('should memoize functions properly', async () => {
      const { result, rerender } = await renderHookSettled(() => useBluetooth(), { wrapper });
      
      const firstRequestDevice = result.current.requestDevice;
      const firstGetDevices = result.current.getDevices;
      
      rerender();
      
      expect(result.current.requestDevice).toBe(firstRequestDevice);
      expect(result.current.getDevices).toBe(firstGetDevices);
    });

    // The wrappers were keyed on the whole context, which changes
    // whenever a call updates provider state (devices, error), so an effect
    // keyed on them re-ran after every call.
    it('keeps requestDevice and getDevices identity across calls', async () => {
      const device = new (global as unknown as MockBTGlobal).BluetoothDevice();
      device.id = 'device-stable';
      (navigator.bluetooth.requestDevice as Mock).mockResolvedValueOnce(device);
      (navigator.bluetooth.getDevices as Mock).mockResolvedValueOnce([device]);

      const { result } = await renderHookSettled(() => useBluetooth(), { wrapper });
      const before = result.current;

      await act(async () => {
        await before.requestDevice({ acceptAllDevices: true });
        await before.getDevices();
      });

      expect(navigator.bluetooth.getDevices).toHaveBeenCalledTimes(1);
      expect(result.current.requestDevice).toBe(before.requestDevice);
      expect(result.current.getDevices).toBe(before.getDevices);
    });
  });
});
