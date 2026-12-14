import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';
import { BatteryProfile } from '../../src/profiles/battery';
import type { BeacioDevice } from '../../src/index';

function makeDataView(bytes: Array<number>): DataView {
  return new DataView(new Uint8Array(bytes).buffer);
}

function createMockDevice(readResult: DataView): BeacioDevice {
  return {
    connect: vi.fn(async () => undefined),
    read: vi.fn(async () => readResult),
    write: vi.fn(async () => undefined),
    writeWithoutResponse: vi.fn(async () => undefined),
    subscribe: vi.fn(() => vi.fn()),
    getWriteLimits: vi.fn(async () => ({ withResponse: 512, withoutResponse: 512 })),
    getMtu: vi.fn(async () => 23),
  } as unknown as BeacioDevice;
}

describe('BatteryProfile', () => {
  describe('readLevel', () => {
    it('reads battery level of 0%', async () => {
      const device = createMockDevice(makeDataView([0]));
      const battery = new BatteryProfile(device);
      const level = await battery.readLevel();
      expect(level).toBe(0);
    });

    it('reads battery level of 100%', async () => {
      const device = createMockDevice(makeDataView([100]));
      const battery = new BatteryProfile(device);
      const level = await battery.readLevel();
      expect(level).toBe(100);
    });

    it('reads mid-range battery level', async () => {
      const device = createMockDevice(makeDataView([57]));
      const battery = new BatteryProfile(device);
      const level = await battery.readLevel();
      expect(level).toBe(57);
    });

    it('reads max uint8 value (255) without error', async () => {
      const device = createMockDevice(makeDataView([255]));
      const battery = new BatteryProfile(device);
      const level = await battery.readLevel();
      expect(level).toBe(255);
    });

    it('calls device.read with correct service and characteristic', async () => {
      const device = createMockDevice(makeDataView([50]));
      const battery = new BatteryProfile(device);
      await battery.readLevel();
      expect(device.read).toHaveBeenCalledWith('battery_service', 'battery_level');
    });
  });

  describe('connect', () => {
    it('delegates connect to device', async () => {
      const device = createMockDevice(makeDataView([0]));
      const battery = new BatteryProfile(device);
      await battery.connect();
      expect(device.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe('onLevelChange', () => {
    it('subscribes to battery_level notifications', () => {
      const device = createMockDevice(makeDataView([0]));
      const battery = new BatteryProfile(device);
      const callback = vi.fn();
      battery.onLevelChange(callback);
      expect(device.subscribe).toHaveBeenCalledWith(
        'battery_service',
        'battery_level',
        expect.any(Function),
      );
    });

    it('the unsubscribe returned by onLevelChange invokes the underlying unsubscribe once', () => {
      const mockUnsub = vi.fn();
      const device = {
        ...createMockDevice(makeDataView([0])),
        subscribe: vi.fn(() => mockUnsub),
      } as unknown as BeacioDevice;
      const battery = new BatteryProfile(device);
      const unsub = battery.onLevelChange(vi.fn());
      unsub();
      expect(mockUnsub).toHaveBeenCalledTimes(1);
    });

    it('parses notification DataView and forwards level to callback', () => {
      const device = createMockDevice(makeDataView([0]));
      const battery = new BatteryProfile(device);
      const callback = vi.fn();
      battery.onLevelChange(callback);

      const subscribeCall = (device.subscribe as Mock).mock.calls[0];
      const internalCb = subscribeCall[2] as (value: DataView) => void;
      internalCb(makeDataView([73]));
      expect(callback).toHaveBeenCalledWith(73);
    });
  });

  describe('stop', () => {
    it('cleans up subscriptions on stop', () => {
      const mockUnsub = vi.fn();
      const device = {
        ...createMockDevice(makeDataView([0])),
        subscribe: vi.fn(() => mockUnsub),
      } as unknown as BeacioDevice;
      const battery = new BatteryProfile(device);
      battery.onLevelChange(vi.fn());
      battery.stop();
      expect(mockUnsub).toHaveBeenCalledTimes(1);
    });
  });
});
