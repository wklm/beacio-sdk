import '@testing-library/jest-dom/vitest';
import { TextEncoder, TextDecoder } from 'node:util';
import { rearmActRecorder, suiteConsoleError, takeActWarnings } from './helpers/act-warnings';

// Add TextEncoder/TextDecoder to global
(global as { TextEncoder: typeof TextEncoder; TextDecoder: typeof TextDecoder }).TextEncoder = TextEncoder;
(global as { TextEncoder: typeof TextEncoder; TextDecoder: typeof TextDecoder }).TextDecoder = TextDecoder;

// Mock Web Bluetooth API
const mockBluetooth = {
  __beacio: true, // Marker for ExtensionDetector.isInstalled()
  getAvailability: vi.fn().mockResolvedValue(true),
  requestDevice: vi.fn(),
  getDevices: vi.fn().mockResolvedValue([]),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  requestLEScan: vi.fn()
};

// Mock BluetoothDevice
class MockBluetoothDevice {
  id = 'mock-device-id';
  name = 'Mock Device';
  gatt?: MockBluetoothRemoteGATTServer;
  watchAdvertisements = vi.fn();
  unwatchAdvertisements = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  forget = vi.fn();
}

// Mock BluetoothRemoteGATTServer
class MockBluetoothRemoteGATTServer {
  connected = false;
  device: MockBluetoothDevice;
  
  constructor(device: MockBluetoothDevice) {
    this.device = device;
  }
  
  connect = vi.fn().mockResolvedValue(this);
  disconnect = vi.fn();
  getPrimaryService = vi.fn();
  getPrimaryServices = vi.fn();
}

// Mock BluetoothRemoteGATTService
class MockBluetoothRemoteGATTService {
  uuid = 'mock-service-uuid';
  device: MockBluetoothDevice;
  isPrimary = true;
  
  constructor(device: MockBluetoothDevice) {
    this.device = device;
  }
  
  getCharacteristic = vi.fn();
  getCharacteristics = vi.fn();
  getIncludedService = vi.fn();
  getIncludedServices = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
}

// Mock BluetoothRemoteGATTCharacteristic
class MockBluetoothRemoteGATTCharacteristic {
  uuid = 'mock-characteristic-uuid';
  service: MockBluetoothRemoteGATTService;
  properties = {
    broadcast: false,
    read: true,
    writeWithoutResponse: false,
    write: true,
    notify: true,
    indicate: false,
    authenticatedSignedWrites: false,
    reliableWrite: false,
    writableAuxiliaries: false
  };
  value?: DataView;
  
  constructor(service: MockBluetoothRemoteGATTService) {
    this.service = service;
  }
  
  readValue = vi.fn();
  writeValue = vi.fn();
  writeValueWithResponse = vi.fn();
  writeValueWithoutResponse = vi.fn();
  startNotifications = vi.fn().mockResolvedValue(this);
  stopNotifications = vi.fn().mockResolvedValue(this);
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  getDescriptor = vi.fn();
  getDescriptors = vi.fn();
}

// Expose mocks globally
Object.defineProperty(global.navigator, 'bluetooth', {
  value: mockBluetooth,
  writable: true,
  configurable: true
});

Object.assign(globalThis, { BluetoothDevice: MockBluetoothDevice });
Object.assign(globalThis, { BluetoothRemoteGATTServer: MockBluetoothRemoteGATTServer });
Object.assign(globalThis, { BluetoothRemoteGATTService: MockBluetoothRemoteGATTService });
Object.assign(globalThis, { BluetoothRemoteGATTCharacteristic: MockBluetoothRemoteGATTCharacteristic });

// Keep console.log for debugging during development
// Comment out when tests are passing
// console.error stays silent but records act() warnings; the
// afterEach below fails the test that logged one (see ./helpers/act-warnings).
global.console = {
  ...console,
  error: suiteConsoleError,
  warn: vi.fn(),
  // log: vi.fn(),  // Keep console.log active for debugging
  debug: vi.fn()
};

// Mark as secure context for Web Bluetooth
Object.defineProperty(window, 'isSecureContext', {
  value: true,
  writable: true,
  configurable: true
});

// Reset mocks before each test
beforeEach(() => {
  // Start every test with the act() recorder armed. A test that
  // switched it off already failed in the previous afterEach.
  global.console.error = suiteConsoleError;
  rearmActRecorder();

  // Reset Bluetooth API mocks to defaults
  mockBluetooth.getAvailability.mockResolvedValue(true);
  mockBluetooth.requestDevice.mockReset();
  mockBluetooth.getDevices.mockResolvedValue([]);
  mockBluetooth.addEventListener.mockReset();
  mockBluetooth.removeEventListener.mockReset();
  mockBluetooth.requestLEScan.mockReset();
});

// Cleanup after each test
afterEach(() => {
  // No update may escape act(). A warning logged between two tests
  // (by an update that outlived the previous one) is reported by the next.
  // Taken before clearAllMocks(), so console.error's call history is merged in;
  // throws if the test switched the recorder off (see ./helpers/act-warnings).
  let actWarnings: Array<string>;
  try {
    actWarnings = takeActWarnings();
  } finally {
    // Re-arm for the gap before the next test and for afterAll below.
    global.console.error = suiteConsoleError;
    rearmActRecorder();
    vi.clearAllMocks();
  }
  expect(actWarnings).toEqual([]);
});

// An update that escapes act() after the file's last test.
afterAll(() => {
  expect(takeActWarnings()).toEqual([]);
});
