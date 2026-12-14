import { beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

export function providerBluetoothFixture() {
const mockBluetooth = (navigator as Navigator & { bluetooth: {
  getAvailability: Mock;
  requestDevice: Mock;
  getDevices: Mock;
  requestLEScan: Mock;
} }).bluetooth;
beforeEach(() => {
    vi.clearAllMocks();
    mockBluetooth.getAvailability = vi.fn().mockResolvedValue(true);
    mockBluetooth.requestDevice = vi.fn();
    mockBluetooth.getDevices = vi.fn().mockResolvedValue([]);
    mockBluetooth.requestLEScan = vi.fn();
  });
  return mockBluetooth;
}
