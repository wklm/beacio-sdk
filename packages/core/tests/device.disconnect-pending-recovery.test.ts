import { describe, expect, it, vi } from 'vitest';
import { createConnectedDevice, deferred, flushPromises } from './__testsupport__/device-fixture';
import type { MockCharacteristic } from './__testsupport__/device-fixture';
import { rig, track } from './__testsupport__/pending-connect-rig';

// Let microtasks run until `done()` holds, for at most 50 turns, so that a row acts at a known await.
async function turnsUntil(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 50 && !done(); turn += 1) {await Promise.resolve();}
}

// Two auto-recovering subscriptions on two characteristics, a drop, then a reconnect whose first recovery
// registration waits on `start` (one startNotifications() per characteristic: two before the drop, the third
// is the one in flight when the helper returns).
async function recovering() {
  const fixture = createConnectedDevice();
  const { device, startNotifications } = fixture;
  await device.connect();
  device.subscribe('heart_rate', 'heart_rate_measurement', vi.fn(), { autoRecover: true });
  device.subscribe('heart_rate', 'body_sensor_location', vi.fn(), { autoRecover: true });
  await flushPromises();
  (device as unknown as { handleDisconnect: () => void }).handleDisconnect.call(device);
  const start = deferred<MockCharacteristic>();
  startNotifications.mockImplementationOnce(() => start.promise);
  const reconnected = vi.fn();
  const lost = vi.fn();
  const errors = vi.fn();
  device.on('reconnected', reconnected);
  device.on('subscription-lost', lost);
  device.addErrorListener(errors);
  const connect = track(device.connect());
  await turnsUntil(() => startNotifications.mock.calls.length === 3);
  return { ...fixture, start, reconnected, lost, errors, connect, startsBefore: startNotifications.mock.calls.length };
}

describe('BeacioDevice.disconnect() while connect() recovers subscriptions', () => {
  it('D5a: the connect rejects at disconnect(), and the old snapshot registers no further consumer', async () => {
    const r = await recovering();
    r.device.disconnect();
    await flushPromises();
    const atDisconnect = r.connect.state();
    r.start.resolve(r.characteristic);
    await flushPromises(20);
    expect({
      startsBefore: r.startsBefore, atDisconnect, startsAfter: r.startNotifications.mock.calls.length,
      active: r.device.getActiveSubscriptions(), reconnected: r.reconnected.mock.calls.length,
      serverDisconnects: r.server.disconnect.mock.calls.length, gattDisconnects: r.gatt.disconnect.mock.calls.length,
    }).toEqual({
      startsBefore: 3, atDisconnect: 'AbortError', startsAfter: 3, active: [], reconnected: 0, serverDisconnects: 1, gattDisconnects: 0,
    });
  });

  it('D5b: a recovery registration that fails after disconnect() emits no subscription-lost and no error', async () => {
    const r = await recovering();
    r.device.disconnect();
    r.start.reject(new Error('service changed'));
    await flushPromises(20);
    expect({ outcome: r.connect.state(), lost: r.lost.mock.calls.length, errors: r.errors.mock.calls.length })
      .toEqual({ outcome: 'AbortError', lost: 0, errors: 0 });
  });

  it('D5c: a connect after disconnect() gets no consumer from the interrupted recovery', async () => {
    const r = await recovering();
    r.device.disconnect();
    await r.device.connect();
    const startsAtB = r.startNotifications.mock.calls.length;
    r.start.resolve(r.characteristic);
    await flushPromises(20);
    expect({
      startsAfterRelease: r.startNotifications.mock.calls.length - startsAtB,
      active: r.device.getActiveSubscriptions(), connected: r.device.connected,
    }).toEqual({ startsAfterRelease: 0, active: [], connected: true });
  });
});

describe('BeacioDevice.disconnect() from inside the reconnected fan-out', () => {
  it('D14a: a reconnected listener calls disconnect(): the connect rejects and the next listener is not called', async () => {
    const { server, raw, device } = rig();
    const second = vi.fn();
    const errors = vi.fn();
    device.on('reconnected', () => { device.disconnect(); });
    device.on('reconnected', second);
    device.addErrorListener(errors);
    const connect = track(device.connect());
    await flushPromises(20);
    const state = { outcome: connect.state(), secondCalled: second.mock.calls.length, wrapperConnected: device.connected, rawConnected: server.connected };
    raw.dispatchEvent(new Event('gattserverdisconnected'));
    expect({ ...state, lateEventReason: device.getLastDisconnectReason(), errors: errors.mock.calls.length }).toEqual({
      outcome: 'AbortError', secondCalled: 0, wrapperConnected: false, rawConnected: false, lateEventReason: 'intentional', errors: 0,
    });
  });

  it('D14b: the last reconnected listener calls disconnect(): the connect rejects', async () => {
    const { device } = rig();
    device.on('reconnected', () => { device.disconnect(); });
    const connect = track(device.connect());
    await flushPromises(20);
    expect(connect.state()).toBe('AbortError');
  });

  it('D14c: an error listener that a throwing reconnected listener reaches calls disconnect(): the fan-out stops', async () => {
    const { device } = rig();
    const second = vi.fn();
    device.on('reconnected', () => { throw new Error('listener failed'); });
    device.on('reconnected', second);
    device.addErrorListener(() => { device.disconnect(); });
    const connect = track(device.connect());
    await flushPromises(20);
    expect({ outcome: connect.state(), secondCalled: second.mock.calls.length }).toEqual({ outcome: 'AbortError', secondCalled: 0 });
  });

  it('D14d: a raw drop inside the fan-out of a connect after a disconnect() records unexpected', async () => {
    const { server, device } = rig({ polyfillLike: true });
    await device.connect();
    device.disconnect();
    let dropOnce = true;
    device.on('reconnected', () => {
      if (!dropOnce) {return;}
      dropOnce = false;
      server.disconnect();
    });
    const connect = track(device.connect());
    await flushPromises(20);
    expect({ outcome: connect.state(), reason: device.getLastDisconnectReason() }).toEqual({ outcome: 'resolved', reason: 'unexpected' });
  });
});
