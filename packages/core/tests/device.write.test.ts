import { describe, expect, it, vi } from 'vitest';
import { flushPromises, createConnectedDevice } from './__testsupport__/device-fixture';

describe('BeacioDevice.write', () => {
  it('rejects invalid timeout values', async () => {
    const { device } = createConnectedDevice();

    await device.connect();

    await expect(
      device.write('heart_rate', 'heart_rate_measurement', new Uint8Array([1]), { timeoutMs: 0 }),
    ).rejects.toThrow('Invalid timeoutMs');
  });

  it('writes with response by default', async () => {
    const { device, writeValueWithResponse, writeValueWithoutResponse } = createConnectedDevice();

    await device.connect();

    const value = new Uint8Array([1, 2, 3]);
    await device.write('heart_rate', 'heart_rate_measurement', value);

    expect(writeValueWithResponse).toHaveBeenCalledTimes(1);
    expect(writeValueWithResponse).toHaveBeenCalledWith(value);
    expect(writeValueWithoutResponse).not.toHaveBeenCalled();
  });

  it('times out write with response when timeoutMs elapses first', async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<void>(() => {});
      const { device } = createConnectedDevice({ writeWithResponsePromise: never });

      await device.connect();

      const promise = device.write('heart_rate', 'heart_rate_measurement', new Uint8Array([1]), { timeoutMs: 25 });
      const assertion = expect(promise).rejects.toMatchObject({ code: 'TIMEOUT' });
      await vi.advanceTimersByTimeAsync(25);

      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves native rejection when write fails before timeout', async () => {
    vi.useFakeTimers();
    try {
      const nativeError = new Error('write failed');
      const { device } = createConnectedDevice({ writeWithResponsePromise: Promise.reject(nativeError) });

      await device.connect();

      const promise = device.write('heart_rate', 'heart_rate_measurement', new Uint8Array([1]), { timeoutMs: 50 });
      await Promise.resolve();

      await expect(promise).rejects.toMatchObject({ code: 'GATT_OPERATION_FAILED' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports the unified write API for writes without response', async () => {
    const { device, writeValueWithResponse, writeValueWithoutResponse } = createConnectedDevice();

    await device.connect();

    const value = new Uint8Array([4, 5, 6]);
    await device.write('heart_rate', 'heart_rate_measurement', value, { mode: 'without-response' });

    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(1);
    expect(writeValueWithoutResponse).toHaveBeenCalledWith(value);
    expect(writeValueWithResponse).not.toHaveBeenCalled();
  });

  it('keeps writeWithoutResponse as a backward-compatible alias', async () => {
    const { device, writeValueWithResponse, writeValueWithoutResponse } = createConnectedDevice();

    await device.connect();

    const value = new Uint8Array([7, 8, 9]);
    await device.writeWithoutResponse('heart_rate', 'heart_rate_measurement', value);

    expect(writeValueWithoutResponse).toHaveBeenCalledTimes(1);
    expect(writeValueWithoutResponse).toHaveBeenCalledWith(value);
    expect(writeValueWithResponse).not.toHaveBeenCalled();
  });

  it('supports timeoutMs on writeWithoutResponse alias', async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<void>(() => {});
      const { device } = createConnectedDevice({ writeWithoutResponsePromise: never });

      await device.connect();

      const promise = device.writeWithoutResponse(
        'heart_rate',
        'heart_rate_measurement',
        new Uint8Array([1]),
        { timeoutMs: 30 },
      );
      const assertion = expect(promise).rejects.toMatchObject({ code: 'TIMEOUT' });
      await vi.advanceTimersByTimeAsync(30);

      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes large payloads in chunks and returns transfer metadata', async () => {
    const { device, writeValueWithResponse } = createConnectedDevice({
      getWriteLimits: async () => ({ withResponse: 5 }),
    });

    await device.connect();

    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const result = await device.writeLarge('heart_rate', 'heart_rate_measurement', payload);

    expect(writeValueWithResponse).toHaveBeenCalledTimes(2);
    expect((writeValueWithResponse.mock.calls[0]?.[0] as Uint8Array).byteLength).toBe(5);
    expect((writeValueWithResponse.mock.calls[1]?.[0] as Uint8Array).byteLength).toBe(4);
    expect(result).toEqual({
      bytesWritten: 9,
      totalBytes: 9,
      chunkSize: 5,
      chunkCount: 2,
    });
  });

  it('throws WRITE_INCOMPLETE when a later chunk fails', async () => {
    const { device, writeValueWithResponse } = createConnectedDevice({
      getWriteLimits: async () => ({ withResponse: 4 }),
    });

    await device.connect();

    writeValueWithResponse
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.reject(new Error('link dropped')));

    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
    await expect(
      device.writeLarge('heart_rate', 'heart_rate_measurement', payload),
    ).rejects.toMatchObject({ code: 'WRITE_INCOMPLETE' });
  });
});

// `current_time` names both the Current Time service (0x1805) and the
// Current Time characteristic (0x2A2B). The characteristic argument must reach
// the GATT layer as 0x2A2B, not as the service UUID 0x1805.
describe('BeacioDevice resolves the characteristic argument as a characteristic', () => {
  const CTS = '00001805-0000-1000-8000-00805f9b34fb';
  const CURRENT_TIME = '00002a2b-0000-1000-8000-00805f9b34fb';

  it('read asks the Current Time service for characteristic 0x2A2B', async () => {
    const { device, characteristic, getPrimaryService, service } = createConnectedDevice({
      getPrimaryServices: () => Promise.resolve([]),
    });
    characteristic.value = new DataView(new Uint8Array([1]).buffer);
    await device.connect();

    await device.read('current_time', 'current_time');

    expect((getPrimaryService.mock.calls as Array<Array<unknown>>).map((call) => call[0])).toEqual([CTS]);
    expect(service.getCharacteristic).toHaveBeenCalledWith(CURRENT_TIME);
  });

  it('subscribe asks for characteristic 0x2A2B and keys it apart from 0x1805', async () => {
    const { device, service, startNotifications } = createConnectedDevice({
      getPrimaryServices: () => Promise.resolve([]),
    });
    await device.connect();

    const unsubscribe = device.subscribe('current_time', 'current_time', vi.fn());
    await flushPromises();

    expect(service.getCharacteristic).toHaveBeenCalledWith(CURRENT_TIME);
    expect(service.getCharacteristic).not.toHaveBeenCalledWith(CTS);
    expect(startNotifications).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  // The cache keys must resolve the characteristic as a characteristic too, or the
  // name ('<CTS>:<CTS>') and the UUID ('<CTS>:<0x2A2B>') of one characteristic get
  // two entries (and the name collides with a characteristic literally named 0x1805).
  it('caches the characteristic under one key whether it is named or given by UUID', async () => {
    const { device, characteristic, service } = createConnectedDevice({
      getPrimaryServices: () => Promise.resolve([]),
    });
    characteristic.value = new DataView(new Uint8Array([1]).buffer);
    await device.connect();

    await device.read('current_time', 'current_time');
    await device.read('current_time', CURRENT_TIME);

    expect(service.getCharacteristic).toHaveBeenCalledTimes(1);
  });

  it('shares one notification start between the named and the UUID subscription', async () => {
    const { device, startNotifications } = createConnectedDevice({
      getPrimaryServices: () => Promise.resolve([]),
    });
    await device.connect();

    const unsubscribeByName = device.subscribe('current_time', 'current_time', vi.fn());
    const unsubscribeByUUID = device.subscribe('current_time', CURRENT_TIME, vi.fn());
    await flushPromises(12);

    expect(startNotifications).toHaveBeenCalledTimes(1);
    unsubscribeByName();
    unsubscribeByUUID();
  });
});

describe('BeacioDevice.getWriteLimits', () => {
  it('returns null limits when the underlying platform exposes no transport metadata', async () => {
    const { device } = createConnectedDevice();

    await device.connect();

    await expect(device.getWriteLimits()).resolves.toEqual({
      withResponse: null,
      withoutResponse: null,
      mtu: null,
    });
    await expect(device.getMtu()).resolves.toBeNull();
  });

  it('uses platform-reported write limits when available', async () => {
    const { device } = createConnectedDevice({
      getWriteLimits: async () => ({ withResponse: 185, withoutResponse: 182, mtu: 185 }),
    });

    await device.connect();

    await expect(device.getWriteLimits()).resolves.toEqual({
      withResponse: 185,
      withoutResponse: 182,
      mtu: 185,
    });
    await expect(device.getMtu()).resolves.toBe(185);
  });

  it('falls back to getMtu when only MTU is exposed', async () => {
    const { device } = createConnectedDevice({ getMtu: async () => 247 });

    await device.connect();

    await expect(device.getWriteLimits()).resolves.toEqual({
      withResponse: null,
      withoutResponse: null,
      mtu: 247,
    });
  });

  it('requires an active connection', async () => {
    const { device } = createConnectedDevice();

    await expect(device.getWriteLimits()).rejects.toMatchObject({ code: 'DEVICE_DISCONNECTED' });
  });
});
