
import { vi } from 'vitest';
import type { Mock } from 'vitest';
import { BeacioDevice } from '../../src/device';

type AsyncMock<T> = Mock<(...args: Array<unknown>) => Promise<T>>;

export type MockCharacteristic = {
  value: DataView | null;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  readValue: AsyncMock<DataView | null>;
  startNotifications: AsyncMock<MockCharacteristic>;
  stopNotifications: AsyncMock<void>;
  writeValueWithResponse: AsyncMock<void>;
  writeValueWithoutResponse: AsyncMock<void>;
};

type MockService = {
  uuid: string;
  getCharacteristic: AsyncMock<MockCharacteristic>;
};

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export async function flushPromises(turns = 6): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await Promise.resolve();
  }
}

export function createConnectedDevice(options?: {
  characteristicPromise?: Promise<MockCharacteristic>;
  startNotificationsPromise?: Promise<MockCharacteristic>;
  writeWithResponsePromise?: Promise<void>;
  writeWithoutResponsePromise?: Promise<void>;
  getMtu?: () => Promise<number | null>;
  getWriteLimits?: () => Promise<{ withResponse?: number | null; withoutResponse?: number | null; mtu?: number | null } | null>;
  getPrimaryServices?: () => Promise<Array<MockService>>;
}) {
  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();

  const characteristic: MockCharacteristic = {
    value: null,
    addEventListener,
    removeEventListener,
    readValue: vi.fn(() => Promise.resolve(characteristic.value)),
    startNotifications: vi.fn(() => options?.startNotificationsPromise ?? Promise.resolve(characteristic)),
    stopNotifications: vi.fn(() => Promise.resolve()),
    writeValueWithResponse: vi.fn(() => options?.writeWithResponsePromise ?? Promise.resolve()),
    writeValueWithoutResponse: vi.fn(() => options?.writeWithoutResponsePromise ?? Promise.resolve()),
  };

  const service: MockService = {
    uuid: '0000180d-0000-1000-8000-00805f9b34fb',
    getCharacteristic: vi.fn(() => options?.characteristicPromise ?? Promise.resolve(characteristic)),
  };

  const server = {
    connected: true,
    disconnect: vi.fn(),
    getPrimaryService: vi.fn(() => Promise.resolve(service)),
    getPrimaryServices: vi.fn(() => options?.getPrimaryServices?.() ?? Promise.resolve([service])),
  };

  // The raw device's gatt and the server its connect() resolves with are different objects here.
  const gatt = {
    connect: vi.fn(() => Promise.resolve(server)),
    disconnect: vi.fn(),
    getMtu: options?.getMtu,
    getWriteLimits: options?.getWriteLimits,
  };

  const rawDevice = {
    id: 'device-1',
    name: 'Test Device',
    gatt,
    addEventListener: vi.fn(),
  } as unknown as ConstructorParameters<typeof BeacioDevice>[0];

  const device = new BeacioDevice(rawDevice);

  return {
    device,
    characteristic,
    addEventListener,
    removeEventListener,
    stopNotifications: characteristic.stopNotifications,
    startNotifications: characteristic.startNotifications,
    writeValueWithResponse: characteristic.writeValueWithResponse,
    writeValueWithoutResponse: characteristic.writeValueWithoutResponse,
    getPrimaryService: server.getPrimaryService,
    getPrimaryServices: server.getPrimaryServices,
    service,
    server,
    gatt,
  };
}
