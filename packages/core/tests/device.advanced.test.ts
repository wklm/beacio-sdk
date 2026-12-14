import { describe, expect, it, vi } from 'vitest';
import { deferred, flushPromises, createConnectedDevice } from './__testsupport__/device-fixture';
import type { MockCharacteristic } from './__testsupport__/device-fixture';

describe('BeacioDevice advanced APIs', () => {
  it('returns effective MTU from write limits when available', async () => {
    const { device } = createConnectedDevice({
      getWriteLimits: async () => ({ withResponse: 185, withoutResponse: 182, mtu: 188 }),
    });
    await device.connect();

    await expect(device.getEffectiveMtu()).resolves.toBe(188);
  });

  it('falls back to ATT default MTU when transport metadata is unavailable', async () => {
    const { device } = createConnectedDevice();
    await device.connect();

    await expect(device.getEffectiveMtu()).resolves.toBe(23);
  });

  it('returns recovery-only subscriptions from getActiveSubscriptions', async () => {
    const { device } = createConnectedDevice();
    await device.connect();

    const callback = vi.fn();
    device.subscribe('heart_rate', 'heart_rate_measurement', callback);
    await flushPromises();

    const disconnectHandler = (device as unknown as { handleDisconnect: () => void }).handleDisconnect.bind(device);
    (device as unknown as { intentionalDisconnect: boolean }).intentionalDisconnect = false;
    disconnectHandler();

    expect(device.getActiveSubscriptions()).toEqual([
      expect.objectContaining({
        service: '0000180d-0000-1000-8000-00805f9b34fb',
        characteristic: '00002a37-0000-1000-8000-00805f9b34fb',
        callbackCount: 1,
        autoRecovering: true,
        nativeActive: false,
      }),
    ]);
  });

  it('emits subscription-lost when recovery cannot restore a characteristic', async () => {
    const characteristicDeferred = deferred<MockCharacteristic>();
    const { device } = createConnectedDevice({ characteristicPromise: characteristicDeferred.promise });
    await device.connect();

    const lostListener = vi.fn();
    device.on('subscription-lost', lostListener);
    device.subscribe('heart_rate', 'heart_rate_measurement', vi.fn());
    await flushPromises();

    const disconnectHandler = (device as unknown as { handleDisconnect: () => void }).handleDisconnect.bind(device);
    (device as unknown as { intentionalDisconnect: boolean }).intentionalDisconnect = false;
    disconnectHandler();

    const reconnectPromise = device.connect();
    characteristicDeferred.reject(new Error('characteristic not found'));
    await expect(reconnectPromise).resolves.toBeUndefined();

    expect(lostListener).toHaveBeenCalledTimes(1);
    expect(lostListener.mock.calls[0]?.[0]).toMatchObject({
      service: 'heart_rate',
      characteristic: 'heart_rate_measurement',
      error: expect.objectContaining({ code: 'CHARACTERISTIC_NOT_FOUND' }),
    });
  });

  it('routes notification callback failures through addErrorListener', async () => {
    const { device, characteristic, addEventListener } = createConnectedDevice();
    await device.connect();

    const errorListener = vi.fn();
    device.addErrorListener(errorListener);
    device.subscribe('heart_rate', 'heart_rate_measurement', () => {
      throw new Error('callback blew up');
    });
    await flushPromises();

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([7]).buffer);
    listener({ target: characteristic } as unknown as Event);

    expect(errorListener).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'callback blew up' }),
      expect.objectContaining({ operation: 'device.notification-callback' }),
    );
  });

  it('removes error listeners cleanly', async () => {
    const { device, characteristic, addEventListener } = createConnectedDevice();
    await device.connect();

    const errorListener = vi.fn();
    device.addErrorListener(errorListener);
    device.removeErrorListener(errorListener);
    device.subscribe('heart_rate', 'heart_rate_measurement', () => {
      throw new Error('callback blew up');
    });
    await flushPromises();

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([7]).buffer);
    listener({ target: characteristic } as unknown as Event);

    expect(errorListener).not.toHaveBeenCalled();
  });

  it('reuses cached primary services consistently', async () => {
    const primaryService = {
      uuid: '0000180d-0000-1000-8000-00805f9b34fb',
      getCharacteristic: vi.fn(),
    };
    const { device, getPrimaryService, getPrimaryServices } = createConnectedDevice({
      getPrimaryServices: async () => [primaryService],
    });
    await device.connect();

    const services = await device.getPrimaryServices();
    await device.read('heart_rate', 'heart_rate_measurement').catch(() => undefined);

    expect(services[0]).toBe(primaryService);
    expect(getPrimaryServices).toHaveBeenCalledTimes(1);
    expect(getPrimaryService).not.toHaveBeenCalled();
  });

  it('supports async parse functions for typed reads', async () => {
    const { device, characteristic } = createConnectedDevice();
    const rawValue = new DataView(new Uint8Array([42]).buffer);
    characteristic.value = rawValue;

    characteristic.readValue = vi.fn(() => Promise.resolve(rawValue));
    await device.connect();

    const parsed = await device.read('heart_rate', 'heart_rate_measurement', async (value) => ({
      bpm: value.getUint8(0),
    }));

    expect(parsed).toEqual({ bpm: 42 });
  });

  it('returns retry metadata from writeFragmented and preserves WRITE_INCOMPLETE on partial failure', async () => {
    const { device, writeValueWithResponse } = createConnectedDevice({
      getWriteLimits: async () => ({ withResponse: 3 }),
    });
    await device.connect();

    writeValueWithResponse
      .mockImplementationOnce(() => Promise.reject(new Error('busy')))
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.resolve());

    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    const result = await device.writeFragmented('heart_rate', 'heart_rate_measurement', payload, { maxRetries: 1 });

    expect(result).toEqual({
      bytesWritten: 5,
      totalBytes: 5,
      chunkSize: 3,
      chunkCount: 2,
      retryCount: 1,
    });

    writeValueWithResponse.mockReset();
    writeValueWithResponse
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.reject(new Error('link dropped')));

    await expect(
      device.writeFragmented('heart_rate', 'heart_rate_measurement', new Uint8Array([1, 2, 3, 4, 5, 6]), { maxRetries: 0 }),
    ).rejects.toMatchObject({ code: 'WRITE_INCOMPLETE', retryAfterMs: 1000 });
  });
});
