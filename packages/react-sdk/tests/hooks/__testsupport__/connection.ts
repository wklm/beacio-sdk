import type { Mock, MockedFunction } from 'vitest';
import { useSyncExternalStore } from 'react';
import { act } from '@testing-library/react';

import { useBluetooth } from '../../../src/hooks/useBluetooth';
import { useDevice } from '../../../src/hooks/useDevice';

import { beforeEach, vi } from 'vitest';

export type MockDevice = { id: string; name: string; watchAdvertisements: Mock; unwatchAdvertisements?: Mock; raw: { addEventListener: Mock; removeEventListener: Mock } };

export function createDevice(id = 'device-1') {
  return {
    id,
    name: `Device ${id}`,
  };
}

export type ConnectHandle = { current: { connect: () => Promise<void> } };

export async function startConnect(result: ConnectHandle): Promise<{ pending: Promise<void> }> {
  let pending!: Promise<void>;
  await act(async () => { pending = result.current.connect(); });
  return { pending };
}

export async function connectAndSettle(result: ConnectHandle): Promise<void> {
  const { pending } = await startConnect(result);
  await act(async () => { await pending; });
}

/** React reads a per-suite external store; a connected flip must schedule a render. */
export function connectionFixture() {
const mockUseBluetooth = useBluetooth as MockedFunction<typeof useBluetooth>;

const mockUseDevice = useDevice as MockedFunction<typeof useDevice>;

let mockConnected = false;

const mockConnectedListeners = new Set<() => void>();

function setMockConnected(next: boolean): void {
  mockConnected = next;
  mockConnectedListeners.forEach((listener) => listener());
}

function useMockConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      mockConnectedListeners.add(listener);
      return () => { mockConnectedListeners.delete(listener); };
    },
    () => mockConnected,
  );
}
const mockRequestDevice = vi.fn();

const mockDeviceConnect = vi.fn();

const mockDeviceDisconnect = vi.fn();

function deviceState(
  device: Parameters<typeof useDevice>[0],
  connected: boolean,
  overrides: Partial<ReturnType<typeof useDevice>> = {},
): ReturnType<typeof useDevice> {
  return {
    device,
    connectionState: connected ? 'connected' : 'disconnected',
    isConnected: connected && device != null,
    isConnecting: false,
    services: [],
    error: null,
    connect: mockDeviceConnect,
    disconnect: mockDeviceDisconnect,
    watchAdvertisements: vi.fn().mockResolvedValue(undefined),
    unwatchAdvertisements: vi.fn().mockResolvedValue(undefined),
    isWatchingAdvertisements: false,
    forget: vi.fn().mockResolvedValue(undefined),
    connectionPriority: null,
    setConnectionPriority: vi.fn().mockResolvedValue(undefined),
    autoReconnect: false,
    setAutoReconnect: vi.fn(),
    reconnectAttempt: 0,
    ...overrides,
  };
}

beforeEach(() => {
    vi.clearAllMocks();
    setMockConnected(false);

    mockUseBluetooth.mockReturnValue({
      isAvailable: true,
      isExtensionInstalled: false,
      extensionInstallState: 'not-installed',
      isSupported: true,
      ble: {} as ReturnType<typeof useBluetooth>['ble'],
      backgroundSync: {} as ReturnType<typeof useBluetooth>['backgroundSync'],
      peripheral: {} as ReturnType<typeof useBluetooth>['peripheral'],
      requestDevice: mockRequestDevice,
      getDevices: vi.fn(),
      error: null,
    });

    // Deferred isConnected: false until mockDeviceConnect() resolves, then true.
    // Mirrors production useDevice timing so the auto-start RSSI effect arms at
    // the same phase (post-GATT-connect) as it would in real code.
    mockUseDevice.mockImplementation((device) => {
      const connected = useMockConnected();
      return deviceState(device, connected);
    });
    mockDeviceConnect.mockImplementation(async () => { setMockConnected(true); });
    mockDeviceDisconnect.mockImplementation(() => { setMockConnected(false); });
  });
return { mockRequestDevice, mockDeviceConnect, mockDeviceDisconnect, mockUseBluetooth, mockUseDevice, setMockConnected, useMockConnected, deviceState };
}
