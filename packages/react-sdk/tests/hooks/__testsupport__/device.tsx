import type { Mock } from 'vitest';
import React from 'react';

import { BeacioProvider } from '../../../src/core/BeacioProvider';

import { beforeEach, vi } from 'vitest';

export function createMockDevice(overrides: Record<string, unknown> = {}) {
  const device = {
    id: 'test-device-id',
    name: 'Test Device',
    raw: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      watchingAdvertisements: false,
      // The three capability entries are typed `vi.Mock | undefined` because the
      // GATT_OPERATION_FAILED tests below simulate a raw device that LACKS the
      // capability by assigning `undefined` (matching the hook's runtime probe).
      watchAdvertisements: vi.fn().mockResolvedValue(undefined) as Mock | undefined,
      unwatchAdvertisements: vi.fn().mockResolvedValue(undefined) as Mock | undefined,
      forget: vi.fn().mockResolvedValue(undefined) as Mock | undefined,
      gatt: {
        connected: false,
        requestConnectionPriority: vi.fn().mockResolvedValue(undefined),
      },
    },
    connected: false,
    connect: vi.fn().mockImplementation(async () => {
      device.connected = true;
    }),
    disconnect: vi.fn().mockImplementation(() => {
      device.connected = false;
    }),
    getPrimaryServices: vi.fn().mockResolvedValue([]),
    watchAdvertisements: vi.fn().mockImplementation(async () => {
      device.raw.watchingAdvertisements = true;
    }),
    unwatchAdvertisements: vi.fn().mockImplementation(async () => {
      device.raw.watchingAdvertisements = false;
    }),
    forget: vi.fn().mockResolvedValue(undefined),
    on: vi.fn().mockReturnValue(vi.fn()),
    off: vi.fn(),
    ...overrides,
  };
  return device;
}

export const wrapper = ({ children }: { children: React.ReactNode }) => (
    <BeacioProvider>{children}</BeacioProvider>
  );

export function deviceFixture() {
  let mockDevice: ReturnType<typeof createMockDevice>;
  beforeEach(() => {
    vi.clearAllMocks();
    mockDevice = createMockDevice();
  });
  return { get mockDevice() { return mockDevice; } };
}
