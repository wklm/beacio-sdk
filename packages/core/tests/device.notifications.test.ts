import { describe, expect, it, vi } from 'vitest';
import { BeacioDevice } from '../src/device';
import { deferred, flushPromises, createConnectedDevice } from './__testsupport__/device-fixture';
import type { MockCharacteristic } from './__testsupport__/device-fixture';

describe('BeacioDevice.subscribe', () => {
  it('does not keep a stale callback when unsubscribed before characteristic resolution completes', async () => {
    const characteristicDeferred = deferred<MockCharacteristic>();
    const { device, characteristic, addEventListener, startNotifications } = createConnectedDevice({
      characteristicPromise: characteristicDeferred.promise,
    });

    await device.connect();

    const staleCallback = vi.fn();
    const activeCallback = vi.fn();

    const unsubscribeStale = device.subscribe('heart_rate', 'heart_rate_measurement', staleCallback);
    unsubscribeStale();

    characteristicDeferred.resolve(characteristic);
    await flushPromises();

    expect(startNotifications).not.toHaveBeenCalled();
    expect(addEventListener).not.toHaveBeenCalled();

    device.subscribe('heart_rate', 'heart_rate_measurement', activeCallback);
    await flushPromises();

    expect(startNotifications).toHaveBeenCalledTimes(1);
    expect(addEventListener).toHaveBeenCalledTimes(1);

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([72]).buffer);
    listener({ target: characteristic } as unknown as Event);

    expect(staleCallback).not.toHaveBeenCalled();
    expect(activeCallback).toHaveBeenCalledTimes(1);
  });

  it('cleans up notification startup when unsubscribe happens before startup settles', async () => {
    const startupDeferred = deferred<MockCharacteristic>();
    const { device, characteristic, addEventListener, removeEventListener, startNotifications, stopNotifications } = createConnectedDevice({
      startNotificationsPromise: startupDeferred.promise,
    });

    await device.connect();

    const callback = vi.fn();
    const unsubscribe = device.subscribe('heart_rate', 'heart_rate_measurement', callback);
    await flushPromises();

    expect(startNotifications).toHaveBeenCalledTimes(1);

    unsubscribe();
    unsubscribe();

    startupDeferred.resolve(characteristic);
    await flushPromises(12);

    expect(addEventListener).toHaveBeenCalledTimes(1);
    expect(removeEventListener).toHaveBeenCalledTimes(1);
    expect(stopNotifications).toHaveBeenCalledTimes(1);

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([91]).buffer);
    listener({ target: characteristic } as unknown as Event);
    expect(callback).not.toHaveBeenCalled();
  });

  it('shares one native notification lifecycle between subscribe and notifications', async () => {
    const { device, characteristic, addEventListener, removeEventListener, startNotifications, stopNotifications } = createConnectedDevice();

    await device.connect();

    const callback = vi.fn();
    const unsubscribe = device.subscribe('heart_rate', 'heart_rate_measurement', callback);
    const iterator = device.notifications('heart_rate', 'heart_rate_measurement', { maxQueueSize: 16 })[Symbol.asyncIterator]();

    await flushPromises();

    expect(startNotifications).toHaveBeenCalledTimes(1);
    expect(addEventListener).toHaveBeenCalledTimes(1);

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    const firstValue = new DataView(new Uint8Array([72]).buffer);
    const firstNext = iterator.next();

    characteristic.value = firstValue;
    listener({ target: characteristic } as unknown as Event);

    await expect(firstNext).resolves.toEqual({ value: firstValue, done: false });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenLastCalledWith(firstValue);

    unsubscribe();
    await flushPromises();

    expect(removeEventListener).not.toHaveBeenCalled();
    expect(stopNotifications).not.toHaveBeenCalled();

    const secondValue = new DataView(new Uint8Array([73]).buffer);
    const secondNext = iterator.next();

    characteristic.value = secondValue;
    listener({ target: characteristic } as unknown as Event);

    await expect(secondNext).resolves.toEqual({ value: secondValue, done: false });
    expect(callback).toHaveBeenCalledTimes(1);

    if (!iterator.return) {throw new Error('Async iterator is missing return()');}
    await iterator.return(undefined);
    await flushPromises(12);

    expect(removeEventListener).toHaveBeenCalledTimes(1);
    expect(stopNotifications).toHaveBeenCalledTimes(1);
  });

  it('does not duplicate delivery after re-subscribing to the same characteristic', async () => {
    const { device, characteristic, addEventListener, removeEventListener, startNotifications, stopNotifications } = createConnectedDevice();

    await device.connect();

    const firstCallback = vi.fn();
    const unsubscribeFirst = device.subscribe('heart_rate', 'heart_rate_measurement', firstCallback);
    await flushPromises();

    expect(startNotifications).toHaveBeenCalledTimes(1);
    expect(addEventListener).toHaveBeenCalledTimes(1);

    const firstListener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([80]).buffer);
    firstListener({ target: characteristic } as unknown as Event);
    expect(firstCallback).toHaveBeenCalledTimes(1);

    unsubscribeFirst();
    await flushPromises();

    expect(removeEventListener).toHaveBeenCalledTimes(1);
    expect(stopNotifications).toHaveBeenCalledTimes(1);

    const secondCallback = vi.fn();
    device.subscribe('heart_rate', 'heart_rate_measurement', secondCallback);
    await flushPromises();

    expect(startNotifications).toHaveBeenCalledTimes(2);
    expect(addEventListener).toHaveBeenCalledTimes(2);

    const secondListener = addEventListener.mock.calls[1]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([81]).buffer);
    secondListener({ target: characteristic } as unknown as Event);

    expect(firstCallback).toHaveBeenCalledTimes(1);
    expect(secondCallback).toHaveBeenCalledTimes(1);
  });

  it('enables autoRecover by default', async () => {
    const { device } = createConnectedDevice();
    await device.connect();

    const unsubscribe = device.subscribe('heart_rate', 'heart_rate_measurement', vi.fn());
    const registrySize = (device as unknown as { recoveryRegistry: Map<string, unknown> }).recoveryRegistry.size;

    expect(registrySize).toBe(1);
    unsubscribe();
  });

  it('surfaces subscribe startup errors via onError callback', async () => {
    const startupError = new Error('start failed');
    const { device } = createConnectedDevice({
      startNotificationsPromise: Promise.reject(startupError),
    });

    await device.connect();

    const onError = vi.fn();
    device.subscribe('heart_rate', 'heart_rate_measurement', vi.fn(), { onError });
    await flushPromises(12);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ code: 'GATT_OPERATION_FAILED' });
  });
});

describe('BeacioDevice.notifications', () => {
  it('throws on queue overflow by default', async () => {
    const { device, characteristic, addEventListener } = createConnectedDevice();
    await device.connect();

    const iterator = device.notifications('heart_rate', 'heart_rate_measurement', { maxQueueSize: 1 })[Symbol.asyncIterator]();
    const bootstrap = iterator.next();
    await flushPromises();

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([1]).buffer);
    listener({ target: characteristic } as unknown as Event);
    await expect(bootstrap).resolves.toEqual({ value: characteristic.value, done: false });

    characteristic.value = new DataView(new Uint8Array([2]).buffer);
    listener({ target: characteristic } as unknown as Event);
    characteristic.value = new DataView(new Uint8Array([3]).buffer);
    listener({ target: characteristic } as unknown as Event);

    await expect(iterator.next()).rejects.toMatchObject({
      message: expect.stringContaining('Notification queue overflowed'),
    });

    if (!iterator.return) {throw new Error('Async iterator is missing return()');}
    await iterator.return(undefined);
  });

  it('supports drop-oldest overflow strategy with callback', async () => {
    const { device, characteristic, addEventListener } = createConnectedDevice();
    await device.connect();

    const onOverflow = vi.fn();
    const iterator = device.notifications('heart_rate', 'heart_rate_measurement', {
      maxQueueSize: 1,
      overflowStrategy: 'drop-oldest',
      onOverflow,
    })[Symbol.asyncIterator]();
    const bootstrap = iterator.next();
    await flushPromises();

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    const first = new DataView(new Uint8Array([1]).buffer);
    const second = new DataView(new Uint8Array([2]).buffer);
    const third = new DataView(new Uint8Array([3]).buffer);

    characteristic.value = first;
    listener({ target: characteristic } as unknown as Event);
    await expect(bootstrap).resolves.toEqual({ value: first, done: false });

    characteristic.value = second;
    listener({ target: characteristic } as unknown as Event);
    characteristic.value = third;
    listener({ target: characteristic } as unknown as Event);

    await expect(iterator.next()).resolves.toEqual({ value: third, done: false });
    expect(onOverflow).toHaveBeenCalledTimes(1);

    if (!iterator.return) {throw new Error('Async iterator is missing return()');}
    await iterator.return(undefined);
  });

  it('defaults notifications() to a bounded queue when maxQueueSize is omitted', async () => {
    const { device, characteristic, addEventListener } = createConnectedDevice();
    await device.connect();

    const iterator = device.notifications('heart_rate', 'heart_rate_measurement')[Symbol.asyncIterator]();
    const pending = iterator.next();
    await flushPromises();

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([55]).buffer);
    listener({ target: characteristic } as unknown as Event);

    await expect(pending).resolves.toEqual({ value: characteristic.value, done: false });
    if (!iterator.return) {throw new Error('Async iterator is missing return()');}
    await iterator.return(undefined);
  });

  it('emits queue-overflow and rejects the next iterator pull after overflow', async () => {
    const { device, characteristic, addEventListener } = createConnectedDevice();
    await device.connect();

    const overflowListener = vi.fn();
    device.on('queue-overflow', overflowListener);

    const iterator = device.notifications('heart_rate', 'heart_rate_measurement', { maxQueueSize: 1 })[Symbol.asyncIterator]();
    const bootstrap = iterator.next();
    await flushPromises();

    const listener = addEventListener.mock.calls[0]?.[1] as (event: Event) => void;
    characteristic.value = new DataView(new Uint8Array([1]).buffer);
    listener({ target: characteristic } as unknown as Event);
    await expect(bootstrap).resolves.toEqual({ value: characteristic.value, done: false });

    characteristic.value = new DataView(new Uint8Array([2]).buffer);
    listener({ target: characteristic } as unknown as Event);
    characteristic.value = new DataView(new Uint8Array([3]).buffer);
    listener({ target: characteristic } as unknown as Event);
    characteristic.value = new DataView(new Uint8Array([4]).buffer);
    listener({ target: characteristic } as unknown as Event);

    await expect(iterator.next()).rejects.toMatchObject({
      message: expect.stringContaining('Notification queue overflowed'),
    });
    expect(overflowListener).toHaveBeenCalledTimes(1);

    if (!iterator.return) {throw new Error('Async iterator is missing return()');}
    await iterator.return(undefined);
  });
});

// ---------------------------------------------------------------------------
// REQ-SDK-14 — BeacioDevice.onCharacteristicOverflow. The native bounded
// EventQueue surfaces evictions as a `beacio:overflow` CustomEvent dispatched on
// the W3C characteristic; this seam resolves that characteristic (via the same
// cached getCharacteristic lookup) and forwards the raw event to the listener.
// The returned unsubscribe detaches the listener. Uses a REAL EventTarget for
// the characteristic so add/remove/dispatch behave as in the browser.
// ---------------------------------------------------------------------------
describe('REQ-SDK-14 — BeacioDevice.onCharacteristicOverflow', () => {
  function createOverflowDevice() {
    const characteristic = Object.assign(new EventTarget(), {
      uuid: '0000beef-0000-1000-8000-00805f9b34fb',
      readValue: vi.fn(() => Promise.resolve(new DataView(new Uint8Array([0]).buffer))),
    });
    const service = {
      uuid: '0000feed-0000-1000-8000-00805f9b34fb',
      getCharacteristic: vi.fn(() => Promise.resolve(characteristic)),
    };
    const server = {
      connected: true,
      disconnect: vi.fn(),
      getPrimaryService: vi.fn(() => Promise.resolve(service)),
      getPrimaryServices: vi.fn(() => Promise.resolve([service])),
    };
    const rawDevice = {
      id: 'device-overflow',
      name: 'Overflow Device',
      gatt: { connect: vi.fn(() => Promise.resolve(server)) },
      addEventListener: vi.fn(),
    } as unknown as ConstructorParameters<typeof BeacioDevice>[0];
    return { device: new BeacioDevice(rawDevice), characteristic };
  }

  it('forwards a beacio:overflow event on the characteristic to the listener exactly once', async () => {
    const { device, characteristic } = createOverflowDevice();
    await device.connect();

    const listener = vi.fn();
    device.onCharacteristicOverflow('0000feed-0000-1000-8000-00805f9b34fb', '0000beef-0000-1000-8000-00805f9b34fb', listener);
    await flushPromises();

    const event = new CustomEvent('beacio:overflow', { detail: { evictedCount: 7, queueCapacity: 64, seq: 1234, timestamp: 42 } });
    characteristic.dispatchEvent(event);

    expect(listener).toHaveBeenCalledTimes(1);
    const received = listener.mock.calls[0]?.[0] as CustomEvent;
    expect(received.type).toBe('beacio:overflow');
    expect(received.detail).toEqual({ evictedCount: 7, queueCapacity: 64, seq: 1234, timestamp: 42 });
  });

  it('the returned unsubscribe detaches the listener (no further calls)', async () => {
    const { device, characteristic } = createOverflowDevice();
    await device.connect();

    const listener = vi.fn();
    const off = device.onCharacteristicOverflow('0000feed-0000-1000-8000-00805f9b34fb', '0000beef-0000-1000-8000-00805f9b34fb', listener);
    await flushPromises();

    characteristic.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 1 } }));
    off();
    characteristic.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 2 } }));

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('unsubscribing before the characteristic resolves never attaches the listener', async () => {
    const { device, characteristic } = createOverflowDevice();
    await device.connect();

    const listener = vi.fn();
    const off = device.onCharacteristicOverflow('0000feed-0000-1000-8000-00805f9b34fb', '0000beef-0000-1000-8000-00805f9b34fb', listener);
    off(); // cancel before the async getCharacteristic resolves
    await flushPromises();

    characteristic.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 9 } }));

    expect(listener).not.toHaveBeenCalled();
  });
});
