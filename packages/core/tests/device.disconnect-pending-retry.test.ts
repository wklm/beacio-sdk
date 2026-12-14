import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises } from './__testsupport__/device-fixture';
import { outcomeOf, rig, track } from './__testsupport__/pending-connect-rig';

afterEach(() => {
  vi.useRealTimers();
});

const retryOptions = { maxAttempts: 3, delayMs: 10, backoffMultiplier: 1 };

describe('BeacioDevice.connectWithRetry() and disconnect()', () => {
  it('D6: disconnect() during an attempt rejects with AbortError and starts no retry', async () => {
    vi.useFakeTimers();
    const { server, device, hold } = rig();
    const raw = hold();
    const retry = track(device.connectWithRetry(retryOptions));
    device.disconnect();
    raw.succeed();
    await flushPromises(20);
    expect({ outcome: retry.state(), rawConnects: server.connect.mock.calls.length, timers: vi.getTimerCount() })
      .toEqual({ outcome: 'AbortError', rawConnects: 1, timers: 0 });
  });

  it('D7: disconnect() during the backoff wait rejects with AbortError at once and leaves no timer', async () => {
    vi.useFakeTimers();
    const { server, device } = rig();
    server.connect.mockRejectedValueOnce(new Error('offline'));
    const retry = track(device.connectWithRetry(retryOptions));
    await vi.advanceTimersByTimeAsync(0);
    const timersInWait = vi.getTimerCount();
    device.disconnect();
    await flushPromises();
    const atDisconnect = { outcome: retry.state(), timers: vi.getTimerCount() };
    await vi.advanceTimersByTimeAsync(1000);
    expect({ timersInWait, atDisconnect, rawConnects: server.connect.mock.calls.length, wrapperConnected: device.connected })
      .toEqual({ timersInWait: 1, atDisconnect: { outcome: 'AbortError', timers: 0 }, rawConnects: 1, wrapperConnected: false });
  });

  it('D17: with no disconnect(), a raw AbortError leaves connect() unchanged and connectWithRetry() does not retry it', async () => {
    const { server, device } = rig();
    const abort = new DOMException('The GATT connect attempt was cancelled.', 'AbortError');
    server.connect.mockRejectedValueOnce(abort);
    const connectError = await device.connect().then(() => undefined, (error: unknown) => error);
    server.connect.mockClear();
    server.connect.mockRejectedValue(abort);
    const retryError = await device.connectWithRetry({ maxAttempts: 3, delayMs: 0, backoffMultiplier: 1 })
      .then(() => undefined, (error: unknown) => error);
    expect({
      connect: outcomeOf({ error: connectError }), retry: outcomeOf({ error: retryError }),
      retryRawConnects: server.connect.mock.calls.length,
    }).toEqual({ connect: 'AbortError', retry: 'AbortError', retryRawConnects: 1 });
    expect(connectError).toBe(abort);
    expect(retryError).toBe(abort);
  });
});
