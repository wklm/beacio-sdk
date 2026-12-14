import type { MockedFunction } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ServiceExplorer } from '../../src/components/ServiceExplorer';
import { useDevice } from '../../src/hooks/useDevice';
import { useCharacteristic } from '../../src/hooks/useCharacteristic';
import { BeacioError } from '@beacio/core';
import type { BeacioDevice } from '@beacio/core';
import { renderSettled } from '../helpers/settle';

// Expanding a service starts the mocked getCharacteristics() and the
// Read/Write/Notify handlers await mocked hook calls. Click inside an async
// act() so those promises and the updates they trigger settle before the next
// assertion, instead of racing waitFor's clock.
async function clickSettled(element: Element): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
}

// Smoke suite: one test per major branch (no-device / disconnected / connecting /
// connected+services / expanded characteristics / read / write / notify / errors /
// empty & unknown-UUID fallbacks). Exhaustive per-permutation cases were removed
// deliberately (simplification T1-I1) — this file is a smoke net, not a spec.

vi.mock('../../src/hooks/useDevice');
vi.mock('../../src/hooks/useCharacteristic');

const mockUseDevice = useDevice as MockedFunction<typeof useDevice>;
const mockUseCharacteristic = useCharacteristic as MockedFunction<typeof useCharacteristic>;

describe('ServiceExplorer', () => {
  const mockConnect = vi.fn().mockResolvedValue(undefined);
  const mockDisconnect = vi.fn().mockResolvedValue(undefined);
  const mockRead = vi.fn().mockResolvedValue(null);
  const mockWrite = vi.fn().mockResolvedValue(undefined);
  const mockStartNotifications = vi.fn().mockResolvedValue(undefined);
  const mockStopNotifications = vi.fn().mockResolvedValue(undefined);

  const mockDevice = { id: 'test-device-1', name: 'Test Device' };

  const charProps = (overrides: Record<string, boolean> = {}) => ({
    read: false,
    write: false,
    writeWithoutResponse: false,
    notify: false,
    indicate: false,
    broadcast: false,
    authenticatedSignedWrites: false,
    reliableWrite: false,
    writableAuxiliaries: false,
    ...overrides
  });

  const makeChar = (uuid: string, propOverrides: Record<string, boolean>) => ({
    uuid,
    properties: charProps(propOverrides),
    service: null as unknown,
    readValue: vi.fn(),
    writeValue: vi.fn(),
    writeValueWithoutResponse: vi.fn(),
    startNotifications: vi.fn(),
    stopNotifications: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getDescriptor: vi.fn(),
    getDescriptors: vi.fn()
  });

  const makeService = (uuid: string, chars: Array<ReturnType<typeof makeChar>>, isPrimary = true) => ({
    uuid,
    isPrimary,
    getCharacteristics: vi.fn().mockImplementation(async function (this: unknown) {
      return chars.map(c => ({ ...c, service: this }));
    })
  });

  const mockServices = [
    makeService('0000180d-0000-1000-8000-00805f9b34fb', [ // Heart Rate
      makeChar('00002a37-0000-1000-8000-00805f9b34fb', { read: true, notify: true }), // HR Measurement
      makeChar('00002a38-0000-1000-8000-00805f9b34fb', { read: true, write: true }) // Body Sensor Location
    ]),
    makeService('0000180f-0000-1000-8000-00805f9b34fb', [ // Battery
      makeChar('00002a19-0000-1000-8000-00805f9b34fb', { read: true, notify: true }) // Battery Level
    ])
  ];

  const deviceState = (overrides: Record<string, unknown> = {}) => ({
    device: mockDevice,
    services: [],
    isConnected: false,
    isConnecting: false,
    connect: mockConnect,
    disconnect: mockDisconnect,
    error: null,
    forget: vi.fn(),
    watchAdvertisements: vi.fn(),
    unwatchAdvertisements: vi.fn(),
    isWatchingAdvertisements: false,
    connectionPriority: null,
    setConnectionPriority: vi.fn(),
    ...overrides
  }) as unknown as ReturnType<typeof useDevice>;

  const charState = (overrides: Partial<ReturnType<typeof useCharacteristic>> = {}): typeof useCharacteristic =>
    (device = null, serviceUUID = null, characteristicUUID = null) => ({
      device,
      serviceUUID,
      characteristicUUID,
      value: null,
      read: mockRead,
      write: mockWrite,
      writeWithoutResponse: vi.fn().mockResolvedValue(undefined),
      subscribe: mockStartNotifications,
      unsubscribe: mockStopNotifications,
      isNotifying: false,
      error: null,
      ...overrides
    });

  const connectedState = (overrides: Record<string, unknown> = {}) =>
    deviceState({ services: mockServices, isConnected: true, ...overrides });

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDevice.mockReturnValue(deviceState());
    mockUseCharacteristic.mockImplementation(charState());
  });

  describe('rendering states', () => {
    it('shows "No device selected" when there is no device', () => {
      mockUseDevice.mockReturnValue(deviceState({ device: null }));
      render(<ServiceExplorer />);
      expect(screen.getByText('No device selected')).toBeInTheDocument();
    });

    it('renders device info', () => {
      const { container } = render(
        <ServiceExplorer device={mockDevice as unknown as BeacioDevice} className="custom-explorer" />
      );
      expect(screen.getByText('Test Device')).toBeInTheDocument();
      expect(screen.queryByText('disconnected')).toBeNull();
      expect(container.querySelector('.service-explorer.custom-explorer')).toBeInTheDocument();
    });

    it('falls back to "Unknown Device" when the device has no name', () => {
      const unnamed = { id: 'test-device-2', name: null };
      mockUseDevice.mockReturnValue(deviceState({ device: unnamed }));
      render(<ServiceExplorer device={unnamed as unknown as BeacioDevice} />);
      expect(screen.getByText('Unknown Device')).toBeInTheDocument();
    });
  });

  describe('connection management', () => {
    it('connects via the connect button and auto-connects with autoConnect', () => {
      const { unmount } = render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      fireEvent.click(screen.getByText('Connect to Device'));
      expect(mockConnect).toHaveBeenCalledTimes(1);
      unmount();

      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} autoConnect={true} />);
      expect(mockConnect).toHaveBeenCalledTimes(2);
    });

    it('shows the connecting state', () => {
      mockUseDevice.mockReturnValue(deviceState({ isConnecting: true }));
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      expect(screen.getByText('Connecting...')).toBeInTheDocument();
    });

    it('disconnects via the disconnect button when connected', () => {
      mockUseDevice.mockReturnValue(connectedState());
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      fireEvent.click(screen.getByText('Disconnect'));
      expect(mockDisconnect).toHaveBeenCalled();
    });

    it('prompts to connect when disconnected without autoConnect', () => {
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} autoConnect={false} />);
      expect(
        screen.getByText('Connect to the device to explore its services and characteristics.')
      ).toBeInTheDocument();
    });
  });

  describe('service display', () => {
    it('lists services when connected and shows discovery message when empty', () => {
      mockUseDevice.mockReturnValue(connectedState());
      const { unmount } = render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      expect(screen.queryByText(/Found \d+ service/)).toBeNull();
      expect(screen.getByText('Heart Rate')).toBeInTheDocument();
      expect(screen.getByText('Battery Service')).toBeInTheDocument();
      expect(screen.getAllByText('Primary')).toHaveLength(2);
      unmount();

      mockUseDevice.mockReturnValue(connectedState({ services: [] }));
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      expect(screen.getByText('Discovering services...')).toBeInTheDocument();
    });

    it('toggles services independently (expand/collapse)', async () => {
      mockUseDevice.mockReturnValue(connectedState());
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);

      await clickSettled(screen.getByLabelText('Expand Heart Rate'));
      expect(screen.getByText('Heart Rate Measurement')).toBeInTheDocument();

      await clickSettled(screen.getByLabelText('Expand Battery Service'));
      expect(screen.getByText('Battery Level')).toBeInTheDocument();

      fireEvent.click(screen.getByLabelText('Collapse Heart Rate'));
      expect(screen.queryByText('Heart Rate Measurement')).not.toBeInTheDocument();
      expect(screen.getByText('Battery Level')).toBeInTheDocument();
    });

    it('swaps the chevron path on expand, with no inline transform, and conveys the state via aria-expanded', async () => {
      mockUseDevice.mockReturnValue(connectedState());
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);

      const collapsedToggle = screen.getByLabelText('Expand Heart Rate');
      expect(collapsedToggle).toHaveAttribute('aria-expanded', 'false');
      const collapsedSvg = collapsedToggle.querySelector('svg') as SVGSVGElement;
      expect(collapsedSvg.style.transform).toBe('');
      expect(collapsedSvg.style.transition).toBe('');
      expect(collapsedSvg.querySelector('path')).toHaveAttribute('d', 'M8 5v14l11-7z');
      // Without the opt-in styles.css, the block svg needs an inline-flex wrapper to stay on the name's line.
      const iconWrapper = collapsedSvg.parentElement as HTMLElement;
      expect(iconWrapper.style.display).toBe('inline-flex');
      expect(iconWrapper.style.alignItems).toBe('center');

      await clickSettled(collapsedToggle);
      const expandedToggle = screen.getByLabelText('Collapse Heart Rate');
      expect(expandedToggle).toHaveAttribute('aria-expanded', 'true');
      const expandedSvg = expandedToggle.querySelector('svg') as SVGSVGElement;
      expect(expandedSvg.style.transform).toBe('');
      expect(expandedSvg.style.transition).toBe('');
      expect(expandedSvg.querySelector('path')).toHaveAttribute('d', 'M5 8h14l-7 11z');
    });

    it('expands all services when expandedByDefault is true', async () => {
      mockUseDevice.mockReturnValue(connectedState());
      await renderSettled(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} expandedByDefault={true} />);
      expect(screen.getByText('Heart Rate Measurement')).toBeInTheDocument();
      expect(screen.getByText('Body Sensor Location')).toBeInTheDocument();
      expect(screen.getByText('Battery Level')).toBeInTheDocument();
    });

    it('falls back to raw UUIDs for unknown services', () => {
      mockUseDevice.mockReturnValue(
        connectedState({ services: [makeService('custom-service-uuid', [], false)] })
      );
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      expect(screen.getByText('custom-service-uuid')).toBeInTheDocument();
      expect(screen.getByText('Secondary')).toBeInTheDocument();
    });
  });

  describe('characteristic interactions', () => {
    beforeEach(() => {
      mockUseDevice.mockReturnValue(connectedState());
    });

    const expandHeartRate = async () => {
      await clickSettled(screen.getByLabelText('Expand Heart Rate'));
      expect(screen.getByText('Heart Rate Measurement')).toBeInTheDocument();
    };

    it('shows property indicators and reports characteristic selection', async () => {
      const onSelect = vi.fn();
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} onCharacteristicSelect={onSelect} />);
      await expandHeartRate();

      expect(screen.getAllByText('R').length).toBeGreaterThan(0);
      expect(screen.getAllByText('N').length).toBeGreaterThan(0);
      expect(screen.getAllByText('W').length).toBeGreaterThan(0);

      fireEvent.click(screen.getByLabelText('Select characteristic Heart Rate Measurement'));
      expect(onSelect).toHaveBeenCalledWith('00002a37-0000-1000-8000-00805f9b34fb');
    });

    it('reads a characteristic and renders its value (hex + sanitized text)', async () => {
      const mockValue = new DataView(new ArrayBuffer(4));
      mockValue.setUint8(0, 0x48); // 'H'
      mockValue.setUint8(1, 0x69); // 'i'
      mockValue.setUint8(2, 0x21); // '!'
      mockValue.setUint8(3, 0x00); // control char -> '.'
      mockUseCharacteristic.mockImplementation(charState({ value: mockValue }));

      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      await expandHeartRate();

      await clickSettled(screen.getAllByText('Read')[0]);
      expect(mockRead).toHaveBeenCalled();
      expect(screen.getByText('Value (4 bytes):')).toBeInTheDocument();
      expect(screen.getByText('Hex: 48 69 21 00')).toBeInTheDocument();
      expect(screen.getByText('Text: Hi!.')).toBeInTheDocument();
    });

    it('writes encoded input and clears the field; empty input is a no-op', async () => {
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      await expandHeartRate();

      // Empty input: write must not fire
      await clickSettled(screen.getAllByText('Write')[0]);
      expect(mockWrite).not.toHaveBeenCalled();

      const input = screen.getByPlaceholderText('Enter value to write') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'Hello' } });
      await clickSettled(screen.getAllByText('Write')[0]);

      expect(mockWrite).toHaveBeenCalled();
      expect(mockWrite.mock.calls[0][0].length).toBe(5); // 'Hello' = 5 bytes
      expect(input.value).toBe('');
    });

    it('starts notifications from the notify button', async () => {
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      await expandHeartRate();
      await clickSettled(screen.getByText('Start Notify'));
      expect(mockStartNotifications).toHaveBeenCalled();
    });

    it('stops notifications when already notifying', async () => {
      mockUseCharacteristic.mockImplementation(charState({ isNotifying: true }));
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      await expandHeartRate();
      await clickSettled(screen.getByText('Stop Notify'));
      expect(mockStopNotifications).toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('renders the device error as an alert', () => {
      mockUseDevice.mockReturnValue(deviceState({ error: new Error('Connection failed') }));
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Connection failed');
      expect(alert.querySelector('svg')).toBeNull();
    });

    it('renders characteristic errors as alerts', async () => {
      mockUseDevice.mockReturnValue(connectedState());
      mockUseCharacteristic.mockImplementation(charState({ error: BeacioError.from(new Error('Read failed')) }));
      render(<ServiceExplorer device={mockDevice as unknown as BeacioDevice} />);
      await clickSettled(screen.getByLabelText('Expand Heart Rate'));
      const errorAlert = screen
        .getAllByRole('alert')
        .find(alert => alert.textContent?.includes('Read failed'));
      expect(errorAlert).toBeInTheDocument();
    });
  });
});
