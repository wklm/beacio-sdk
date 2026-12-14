import type { MockedFunction } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { DeviceScanner } from '../../src/components/DeviceScanner';
import { useScan } from '../../src/hooks/useScan';
import { useDevice } from '../../src/hooks/useDevice';

// Mock the hooks
vi.mock('../../src/hooks/useScan');
vi.mock('../../src/hooks/useDevice');

const mockUseScan = useScan as MockedFunction<typeof useScan>;
const mockUseDevice = useDevice as MockedFunction<typeof useDevice>;

describe('DeviceScanner', () => {
  const mockStart = vi.fn();
  const mockStop = vi.fn();
  const mockClear = vi.fn();
  const mockConnect = vi.fn();
  const mockOnDeviceSelected = vi.fn();

  const mockDevice1 = {
    id: 'device-1',
    name: 'Test Device 1',
    gatt: {}
  };

  const mockDevice2 = {
    id: 'device-2',
    name: 'Test Device 2',
    gatt: {}
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mockUseScan.mockReturnValue({
      scanState: 'idle',
      devices: [],
      start: mockStart,
      stop: mockStop,
      clear: mockClear,
      error: null
    } as unknown as ReturnType<typeof useScan>);

    mockUseDevice.mockReturnValue({
      connectionState: 'disconnected',
      connect: mockConnect,
      disconnect: vi.fn(),
      error: null
    } as unknown as ReturnType<typeof useDevice>);
  });

  describe('Rendering', () => {
    it('should render with default props', () => {
      render(<DeviceScanner />);
      
      expect(screen.getByText('Bluetooth Device Scanner')).toBeInTheDocument();
      expect(screen.getByText('Start Scan')).toBeInTheDocument();
    });

    it('should render with custom className', () => {
      const { container } = render(<DeviceScanner className="custom-scanner" />);
      
      expect(container.querySelector('.device-scanner.custom-scanner')).toBeInTheDocument();
    });

    it('should show scanning state', () => {
      mockUseScan.mockReturnValue({
        scanState: 'scanning',
        devices: [],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      expect(screen.getByText('Stop Scan')).toBeInTheDocument();
      expect(screen.getByText('Searching for devices...')).toBeInTheDocument();
      expect(screen.queryByText(/●/)).toBeNull();
      expect(screen.queryByText(/^Scanning$/)).toBeNull();
    });

    it('announces the scan through one always-mounted status region', () => {
      const { rerender } = render(<DeviceScanner />);

      // The region exists (empty) before the scan, so its later text is announced.
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('');

      mockUseScan.mockReturnValue({
        scanState: 'scanning',
        devices: [],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);
      rerender(<DeviceScanner />);

      expect(screen.getAllByRole('status')).toHaveLength(1);
      expect(screen.getByRole('status')).toBe(status);
      expect(status).toHaveTextContent('Searching for devices...');
      // The pulse dots are decoration, not a second announced signal.
      expect(status.querySelector('[data-beacio-scanner-animation]')).toHaveAttribute('aria-hidden', 'true');
    });

    it('offers Start Scan and Clear again after a scan is stopped', () => {
      // useScan.stop() leaves scanState 'stopped', not 'idle'.
      mockUseScan.mockReturnValue({
        scanState: 'stopped',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);

      expect(screen.getByText('Start Scan')).toBeInTheDocument();
      expect(screen.getByText('Clear')).toBeInTheDocument();
      expect(screen.queryByText('Stop Scan')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('');
    });

    it('should not claim "no devices" before any scan has run', () => {
      render(<DeviceScanner />);

      expect(screen.getByText('Start Scan')).toBeInTheDocument();
      expect(screen.queryByText(/No devices found/)).toBeNull();
      expect(screen.queryByText(/Click/)).toBeNull();
    });

    it('should show error state', () => {
      const error = new Error('Bluetooth not available');
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      expect(screen.getByText('Bluetooth not available')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });

  describe('Device List', () => {
    it('should display discovered devices', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1, mockDevice2],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      expect(screen.getByText('Test Device 1')).toBeInTheDocument();
      expect(screen.getByText('Test Device 2')).toBeInTheDocument();
      expect(screen.queryByText(/Found \d+ device/)).toBeNull();
    });

    it('should handle devices without names', () => {
      const deviceWithoutName = { ...mockDevice1, name: null };

      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [deviceWithoutName],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      expect(screen.getByText('Unknown Device')).toBeInTheDocument();
    });

    it('should limit number of displayed devices', () => {
      const devices = [];
      for (let i = 1; i <= 15; i++) {
        devices.push({
          id: `device-${i}`,
          name: `Device ${i}`,
          gatt: {}
        });
      }

      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices,
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner maxDevices={5} />);
      
      const deviceButtons = screen.getAllByRole('button', { name: /Device \d+/ });
      expect(deviceButtons).toHaveLength(5);
    });
  });

  describe('Scanning Controls', () => {
    it('should start scanning when start button is clicked', async () => {
      mockStart.mockResolvedValue(undefined);
      
      render(<DeviceScanner filters={[{ services: ['heart_rate'] }]} />);
      
      const startButton = screen.getByText('Start Scan');
      // The click handler awaits start(); settle it inside act().
      await act(async () => {
        fireEvent.click(startButton);
      });
      
      expect(mockClear).toHaveBeenCalled();
      expect(mockStart).toHaveBeenCalledWith({ filters: [{ services: ['heart_rate'] }] });
    });

    it('should stop scanning when stop button is clicked', () => {
      mockUseScan.mockReturnValue({
        scanState: 'scanning',
        devices: [],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      const stopButton = screen.getByText('Stop Scan');
      fireEvent.click(stopButton);
      
      expect(mockStop).toHaveBeenCalled();
    });

    it('should clear devices when clear button is clicked', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      const clearButton = screen.getByText('Clear');
      fireEvent.click(clearButton);
      
      expect(mockClear).toHaveBeenCalled();
    });

    it('should auto-stop after scan duration', async () => {
      vi.useFakeTimers();
      mockStart.mockResolvedValue(undefined);
      
      render(<DeviceScanner scanDuration={5000} />);
      
      const startButton = screen.getByText('Start Scan');
      // The handler arms the timer only after start() resolves; settle it inside act().
      await act(async () => {
        fireEvent.click(startButton);
      });
      expect(mockStart).toHaveBeenCalled();
      
      act(() => {
        vi.advanceTimersByTime(5001);
      });
      
      expect(mockStop).toHaveBeenCalled();
      
      vi.useRealTimers();
    });
  });

  describe('Scan duration timer', () => {
    const scanReturn = (scanState: 'idle' | 'scanning' | 'stopped') => ({
      scanState,
      devices: [],
      start: mockStart,
      stop: mockStop,
      clear: mockClear,
      error: null
    } as unknown as ReturnType<typeof useScan>);

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not arm a stopped scan’s timer when permission arrives during the next request', async () => {
      vi.useFakeTimers();
      let first!: () => void;
      let second!: () => void;
      mockStart
        .mockImplementationOnce(() => new Promise<void>((resolve) => {first = resolve;}))
        .mockImplementationOnce(() => new Promise<void>((resolve) => {second = resolve;}));
      const { rerender } = render(<DeviceScanner scanDuration={5000} />);
      fireEvent.click(screen.getByText('Start Scan'));
      mockUseScan.mockReturnValue(scanReturn('scanning'));
      rerender(<DeviceScanner scanDuration={5000} />);
      fireEvent.click(screen.getByText('Stop Scan'));
      mockUseScan.mockReturnValue(scanReturn('stopped'));
      rerender(<DeviceScanner scanDuration={5000} />);
      fireEvent.click(screen.getByText('Start Scan'));

      await act(async () => {first();});
      act(() => {vi.advanceTimersByTime(5001);});
      expect(mockStop).toHaveBeenCalledTimes(1);
      await act(async () => {second();});
      act(() => {vi.advanceTimersByTime(5001);});
      expect(mockStop).toHaveBeenCalledTimes(2);
    });

    it('a stopped scan\'s timer does not stop the restarted scan early', async () => {
      vi.useFakeTimers();
      mockStart.mockResolvedValue(undefined);

      const { rerender } = render(<DeviceScanner scanDuration={5000} />);

      // t=0: first scan, its timer is due at t=5000.
      await act(async () => {
        fireEvent.click(screen.getByText('Start Scan'));
      });
      expect(mockStart).toHaveBeenCalledTimes(1);

      // t=2000: the user stops it by hand.
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      mockUseScan.mockReturnValue(scanReturn('scanning'));
      rerender(<DeviceScanner scanDuration={5000} />);
      fireEvent.click(screen.getByText('Stop Scan'));
      expect(mockStop).toHaveBeenCalledTimes(1);

      // Then restarts: the new timer is due at t=7000.
      mockUseScan.mockReturnValue(scanReturn('stopped'));
      rerender(<DeviceScanner scanDuration={5000} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Start Scan'));
      });
      expect(mockStart).toHaveBeenCalledTimes(2);

      // t=6000: past the first scan's deadline, the restarted scan is still running.
      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(mockStop).toHaveBeenCalledTimes(1);

      // t=7001: the restarted scan's own deadline stops it.
      act(() => {
        vi.advanceTimersByTime(1001);
      });
      expect(mockStop).toHaveBeenCalledTimes(2);
    });

    it('clears a pending scan timer on unmount', async () => {
      vi.useFakeTimers();
      mockStart.mockResolvedValue(undefined);

      const { unmount } = render(<DeviceScanner scanDuration={5000} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Start Scan'));
      });
      unmount();

      act(() => {
        vi.advanceTimersByTime(5001);
      });
      expect(mockStop).not.toHaveBeenCalled();
    });
  });

  describe('Scan duration timer, unmount mid-start', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not arm a timer when the scanner unmounts while start() is pending', async () => {
      vi.useFakeTimers();
      let resolveStart: () => void = () => {};
      mockStart.mockImplementation(() => new Promise<void>((resolve) => { resolveStart = resolve; }));

      const { unmount } = render(<DeviceScanner scanDuration={5000} />);
      fireEvent.click(screen.getByText('Start Scan'));
      unmount();
      await act(async () => {
        resolveStart();
      });

      act(() => {
        vi.advanceTimersByTime(5001);
      });
      expect(mockStop).not.toHaveBeenCalled();
    });
  });

  describe('Device Selection', () => {
    it('should call onDeviceSelected when device is clicked', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner onDeviceSelected={mockOnDeviceSelected} />);
      
      const deviceButton = screen.getByRole('button', { name: /Test Device 1/ });
      fireEvent.click(deviceButton);
      
      expect(mockOnDeviceSelected).toHaveBeenCalledWith(mockDevice1);
    });

    it('should auto-connect when autoConnect is true', async () => {
      mockConnect.mockResolvedValue(undefined);

      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner autoConnect={true} />);
      
      const deviceButton = screen.getByRole('button', { name: /Test Device 1/ });
      // Selection defers connect() to an effect; act() flushes it and the mocked promise.
      await act(async () => {
        fireEvent.click(deviceButton);
      });
      
      expect(mockConnect).toHaveBeenCalled();
    });

    it('should show connection status', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      // First render as connecting
      mockUseDevice.mockReturnValue({
        connectionState: 'connecting',
        connect: mockConnect,
        disconnect: vi.fn(),
        error: null
      } as unknown as ReturnType<typeof useDevice>);

      const { rerender } = render(<DeviceScanner />);
      
      const deviceButton = screen.getByRole('button', { name: /Test Device 1/ });
      fireEvent.click(deviceButton);
      
      expect(screen.getByText('Connecting...')).toBeInTheDocument();
      expect(deviceButton).toBeDisabled();
      
      // Then update to connected
      mockUseDevice.mockReturnValue({
        connectionState: 'connected',
        connect: mockConnect,
        disconnect: vi.fn(),
        error: null
      } as unknown as ReturnType<typeof useDevice>);
      
      rerender(<DeviceScanner />);
      
      expect(screen.getByText('Connected')).toBeInTheDocument();
    });
  });

  describe('RSSI Display', () => {
    it('should show RSSI indicator when showRssi is true', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner showRssi={true} />);
      
      // RSSI display components should be present even if value is not set
      const deviceItem = screen.getByRole('button', { name: /Test Device 1/ });
      expect(deviceItem).toBeInTheDocument();
    });

    it('should not show RSSI when showRssi is false', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner showRssi={false} />);
      
      expect(screen.queryByText(/dBm/)).not.toBeInTheDocument();
    });
  });

  describe('Accessibility', () => {
    it('should have proper ARIA labels', () => {
      render(<DeviceScanner />);
      
      expect(screen.getByLabelText('Start scanning for Bluetooth devices')).toBeInTheDocument();
    });

    it('should have proper ARIA roles', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [mockDevice1],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: null
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      expect(screen.getByRole('list')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Select Test Device 1/ })).toBeInTheDocument();
    });

    it('should show error with alert role', () => {
      mockUseScan.mockReturnValue({
        scanState: 'idle',
        devices: [],
        start: mockStart,
        stop: mockStop,
        clear: mockClear,
        error: new Error('Test error')
      } as unknown as ReturnType<typeof useScan>);

      render(<DeviceScanner />);
      
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Test error');
      expect(alert.querySelector('svg')).toBeNull();
    });
  });
});
