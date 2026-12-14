import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DisconnectReason } from '../src/types';
import { deferred, flushPromises } from './__testsupport__/device-fixture';
import { rig, track } from './__testsupport__/pending-connect-rig';

afterEach(() => {
  vi.useRealTimers();
});

const abortError = () => new DOMException('The GATT connect attempt was cancelled.', 'AbortError');

// Web Bluetooth: disconnect() aborts the device's pending connect() calls, which reject with an AbortError
// DOMException, and the device stays disconnected. In each row, disconnect() runs while a connect of the
// BeacioDevice has not settled yet. Rows that count raw disconnect() calls count them before a late raw
// success, because closing that late link is part of the contract.
describe('BeacioDevice.disconnect() during a pending connect()', () => {
  it('D1: the first connect rejects with AbortError, and neither the wrapper nor the raw link is up', async () => {
    const { server, device, hold } = rig();
    const raw = hold();
    const connect = track(device.connect());
    device.disconnect();
    raw.succeed();
    await flushPromises(20);
    expect({ outcome: connect.state(), wrapperConnected: device.connected, rawConnected: server.connected })
      .toEqual({ outcome: 'AbortError', wrapperConnected: false, rawConnected: false });
  });

  it('D2: after a drop, a pending connect({ autoReconnect }) rejects with AbortError and leaves no timer', async () => {
    vi.useFakeTimers();
    const { server, device, hold, drop } = rig();
    await device.connect({ autoReconnect: { initialDelayMs: 5, maxDelayMs: 5 } });
    server.connect.mockRejectedValue(new Error('offline'));
    drop();
    await vi.advanceTimersByTimeAsync(7);
    const raw = hold();
    const connect = track(device.connect({ autoReconnect: { initialDelayMs: 1 } }));
    device.disconnect();
    raw.succeed();
    await flushPromises(20);
    expect({ outcome: connect.state(), wrapperConnected: device.connected, rawConnected: server.connected, timers: vi.getTimerCount() })
      .toEqual({ outcome: 'AbortError', wrapperConnected: false, rawConnected: false, timers: 0 });
  });

  it('D3: an explicit connect after a drop rejects with AbortError, and the reason stays intentional', async () => {
    const { server, device, hold, drop } = rig();
    await device.connect();
    drop();
    const raw = hold();
    const connect = track(device.connect());
    device.disconnect();
    raw.succeed();
    await flushPromises(20);
    expect({ outcome: connect.state(), wrapperConnected: device.connected, rawConnected: server.connected, reason: device.getLastDisconnectReason() })
      .toEqual({ outcome: 'AbortError', wrapperConnected: false, rawConnected: false, reason: 'intentional' });
  });

  it('D4: an auto-reconnect attempt in flight is aborted: no reconnected event, no error, no timer, no later attempt', async () => {
    vi.useFakeTimers();
    const { server, device, hold, drop } = rig();
    await device.connect({ autoReconnect: { initialDelayMs: 5, maxDelayMs: 5 } });
    const reconnected = vi.fn();
    const errors = vi.fn();
    device.on('reconnected', reconnected);
    device.addErrorListener(errors);
    const attempt = hold();
    drop();
    await vi.advanceTimersByTimeAsync(5);
    const rawConnectsAtDisconnect = server.connect.mock.calls.length;
    device.disconnect();
    attempt.succeed();
    await vi.advanceTimersByTimeAsync(0);
    const state = {
      rawConnectsAtDisconnect, wrapperConnected: device.connected, rawConnected: server.connected,
      reconnected: reconnected.mock.calls.length, errors: errors.mock.calls.length, timers: vi.getTimerCount(),
    };
    server.connect.mockRejectedValue(new Error('offline'));
    await vi.advanceTimersByTimeAsync(1000);
    expect({ ...state, rawConnectsAfter1000: server.connect.mock.calls.length }).toEqual({
      rawConnectsAtDisconnect: 2, wrapperConnected: false, rawConnected: false, reconnected: 0, errors: 0, timers: 0, rawConnectsAfter1000: 2,
    });
  });

  // The raw connect resolves first; disconnect() runs k microtasks later, so the sweep covers each await of
  // connect() in turn. The plain rig then gets one late raw gattserverdisconnected; the polyfill-like rig
  // dispatches its own from inside the raw disconnect().
  describe.each([{ polyfillLike: false }, { polyfillLike: true }])('D8: disconnect() k microtasks after the raw connect resolves (polyfillLike: $polyfillLike)', ({ polyfillLike }) => {
    it.each(Array.from({ length: 13 }, (_, k) => k))('k = %i', async (k) => {
      const { server, raw, device, hold } = rig({ polyfillLike });
      const log: Array<string> = [];
      const disconnected: Array<DisconnectReason> = [];
      device.on('reconnected', () => { log.push('reconnected'); });
      device.on('disconnected', (reason) => { disconnected.push(reason); });
      const pending = hold();
      const connect = track(device.connect());
      pending.succeed();
      for (let turn = 0; turn < k; turn += 1) {await Promise.resolve();}
      log.push('disconnect');
      device.disconnect();
      await flushPromises(20);
      const settled = { wrapperConnected: device.connected, rawConnected: server.connected, reason: device.getLastDisconnectReason() };
      if (!polyfillLike) {raw.dispatchEvent(new Event('gattserverdisconnected'));}
      const reconnectedFirst = log[0] === 'reconnected';
      expect({
        ...settled,
        reasonAfterLateEvent: device.getLastDisconnectReason(),
        reconnectedAfterDisconnect: log.slice(log.indexOf('disconnect') + 1),
        outcome: connect.state(),
        disconnected: disconnected.length <= 1 && disconnected.every((r) => r === 'intentional') ? 'at most one, intentional' : disconnected,
      }).toEqual({
        wrapperConnected: false,
        rawConnected: false,
        reason: 'intentional',
        reasonAfterLateEvent: 'intentional',
        reconnectedAfterDisconnect: [],
        outcome: reconnectedFirst ? 'resolved' : 'AbortError',
        disconnected: 'at most one, intentional',
      });
    });
  });

  it('D9 (guard): an uninterrupted connect, and two overlapping connects with no disconnect(), behave as before', async () => {
    const run = async (connects: number) => {
      const onConnectionChange = vi.fn();
      const reconnected = vi.fn();
      const { server, device, hold } = rig({ hooks: { onConnectionChange } });
      device.on('reconnected', reconnected);
      const raws = Array.from({ length: connects }, () => hold());
      const tracked = raws.map(() => track(device.connect()));
      for (const raw of raws) {raw.succeed();}
      await flushPromises(20);
      return {
        outcomes: tracked.map((connect) => connect.state()), wrapperConnected: device.connected,
        rawConnects: server.connect.mock.calls.length, reconnected: reconnected.mock.calls.length,
        connectionChanges: onConnectionChange.mock.calls.length,
      };
    };
    expect(await run(1)).toEqual({ outcomes: ['resolved'], wrapperConnected: true, rawConnects: 1, reconnected: 1, connectionChanges: 1 });
    expect(await run(2)).toEqual({ outcomes: ['resolved', 'resolved'], wrapperConnected: true, rawConnects: 2, reconnected: 2, connectionChanges: 2 });
  });

  // ConnectTicket.drop(): a failed connect clears the link and reports a change only when no connect of the
  // same epoch holds a connected server (base semantics; mutation M-c drops the connected test).
  it('D9b (guard): of two overlapping connects with no disconnect(), the one that fails leaves the link of the other up', async () => {
    const onConnectionChange = vi.fn();
    const { server, device, hold } = rig({ hooks: { onConnectionChange } });
    const rawA = hold();
    const rawA2 = hold();
    const a = track(device.connect());
    const a2 = track(device.connect());
    rawA.succeed();
    await flushPromises(20);
    rawA2.fail(new Error('offline'));
    await flushPromises(20);
    expect({
      a: a.state(), a2: a2.state(), wrapperConnected: device.connected, rawConnected: server.connected,
      connectionChanges: onConnectionChange.mock.calls.length,
    }).toEqual({ a: 'resolved', a2: 'BeacioError GATT_OPERATION_FAILED', wrapperConnected: true, rawConnected: true, connectionChanges: 1 });
  });

  // D10b: B is adopted before A's raw succeeds, so no connect is in flight any more when A's late success is
  // collected; the current epoch's server keeps B's link up (mutation M-d drops that test).
  it.each([
    { row: 'D10', order: 'A, then B' },
    { row: 'D10b', order: 'B, then A once B was adopted' },
    { row: 'D20', order: 'B then A, in one synchronous block' },
  ] as const)('$row: a late raw success of interrupted connect A, settled $order, leaves the link of connect B up', async ({ row }) => {
    const { server, device, hold } = rig();
    const rawA = hold();
    const a = track(device.connect());
    device.disconnect();
    const rawB = hold();
    const b = track(device.connect());
    const rawDisconnectsAtB = server.disconnect.mock.calls.length;
    if (row === 'D10') {
      rawA.succeed();
      await flushPromises(20);
      rawB.succeed();
    } else if (row === 'D10b') {
      rawB.succeed();
      await flushPromises(20);
      rawA.succeed();
    } else {
      rawB.succeed();
      rawA.succeed();
    }
    await flushPromises(20);
    expect({
      a: a.state(), b: b.state(), wrapperConnected: device.connected, rawConnected: server.connected,
      rawDisconnectsSinceB: server.disconnect.mock.calls.length - rawDisconnectsAtB,
    }).toEqual({ a: 'AbortError', b: 'resolved', wrapperConnected: true, rawConnected: true, rawDisconnectsSinceB: 0 });
  });

  it('D11: a disconnect() from a reaction on the raw promise, registered before the wrapper\'s, aborts the connect', async () => {
    const { server, device } = rig();
    const pending = deferred<typeof server>();
    server.connect.mockImplementationOnce(() => {
      void pending.promise.then(() => { device.disconnect(); });
      return pending.promise;
    });
    const connect = track(device.connect());
    server.connected = true;
    pending.resolve(server);
    await flushPromises(20);
    expect({ outcome: connect.state(), rawConnected: server.connected }).toEqual({ outcome: 'AbortError', rawConnected: false });
  });

  it('D11b: a disconnect() inside the raw gatt.connect() call rejects the connect before the raw settles', async () => {
    const { server, device } = rig();
    const pending = deferred<typeof server>();
    server.connect.mockImplementationOnce(() => {
      device.disconnect();
      return pending.promise;
    });
    const connect = track(device.connect());
    await flushPromises();
    const beforeRawSettles = connect.state();
    server.connected = true;
    pending.resolve(server);
    await flushPromises(20);
    expect({ beforeRawSettles, rawConnected: server.connected }).toEqual({ beforeRawSettles: 'AbortError', rawConnected: false });
  });

  it('D12a: disconnect() while a connect is pending calls the raw disconnect() once, synchronously', () => {
    const { server, device, hold } = rig();
    hold();
    void device.connect().catch(() => {});
    device.disconnect();
    expect(server.disconnect).toHaveBeenCalledTimes(1);
  });

  it('D12b (guard): disconnect() while idle does not call the raw disconnect()', () => {
    const { server, device } = rig();
    device.disconnect();
    expect(server.disconnect).not.toHaveBeenCalled();
  });

  it('D13: a spec-like raw connect, which rejects with AbortError when disconnected, is aborted and not collected', async () => {
    const { server, device } = rig();
    const rawConnects: Array<Promise<unknown>> = [];
    server.connect.mockImplementationOnce(() => {
      const pending = new Promise<typeof server>((_resolve, reject) => {
        server.disconnect.mockImplementationOnce(() => { reject(abortError()); });
      });
      rawConnects.push(pending);
      return pending;
    });
    const connect = track(device.connect());
    const rawConnect = track(rawConnects[0]);
    device.disconnect();
    await flushPromises(20);
    expect({ outcome: connect.state(), rawOutcome: rawConnect.state(), rawDisconnects: server.disconnect.mock.calls.length })
      .toEqual({ outcome: 'AbortError', rawOutcome: 'AbortError', rawDisconnects: 1 });
  });

  it('D15: a connect whose raw connect never settles rejects with AbortError right after disconnect()', async () => {
    const { server, device } = rig();
    server.connect.mockImplementationOnce(() => new Promise<typeof server>(() => {}));
    const connect = track(device.connect());
    device.disconnect();
    await flushPromises();
    expect(connect.state()).toBe('AbortError');
  });

  // D15b: the raw connect rejects with an error that is not an AbortError, and disconnect() runs k microtasks
  // later. For the k at which connect() has not settled yet, the rejection that reaches its catch is that raw
  // error, and connect() must still reject with AbortError (contract item 1; mutation M-k). The oracle:
  // connect()'s catch runs drop() and the rethrow in one synchronous step. On this rig no server is connected, so
  // drop() reports a change through onConnectionChange exactly when the epoch is still current: a call before
  // disconnect() means connect() has settled.
  it.each(Array.from({ length: 13 }, (_, k) => k))('D15b: the raw connect rejects, then disconnect() k = %i microtasks later', async (k) => {
    const changes: Array<string> = [];
    const { device, hold } = rig({ hooks: { onConnectionChange: () => { changes.push('change'); } } });
    const raw = hold();
    const connect = track(device.connect());
    raw.fail(new Error('offline'));
    for (let turn = 0; turn < k; turn += 1) {await Promise.resolve();}
    const settledBefore = changes.length > 0;
    device.disconnect();
    await flushPromises(20);
    expect({ settledBefore, outcome: connect.state() })
      .toEqual({ settledBefore, outcome: settledBefore ? 'BeacioError GATT_OPERATION_FAILED' : 'AbortError' });
  });

  it('D16 (guard): a connect() from a disconnected listener that disconnect() runs is not aborted by it', async () => {
    const { server, device, hold } = rig({ polyfillLike: true });
    await device.connect();
    const next = hold();
    const reconnects: Array<ReturnType<typeof track>> = [];
    device.on('disconnected', () => {
      if (reconnects.length === 0) {reconnects.push(track(device.connect()));}
    });
    device.disconnect();
    next.succeed();
    await flushPromises(20);
    expect({
      outcomes: reconnects.map((connect) => connect.state()), wrapperConnected: device.connected,
      rawConnects: server.connect.mock.calls.length, rawDisconnects: server.disconnect.mock.calls.length,
    }).toEqual({ outcomes: ['resolved'], wrapperConnected: true, rawConnects: 2, rawDisconnects: 1 });
  });

  // D16b: D16 with a second connect A2 of the ended epoch still pending on the adopted server (the C2 /
  // StrictMode overlap, gatt === server). Step 3 closes the server, its listener's connect() B uses that same
  // gatt, and step 4 skips the adopted server, so it does not close B's link (mutation M-h drops the skip).
  it('D16b: with a second connect pending on the adopted server, a connect() from a disconnected listener keeps its link', async () => {
    const { server, device, hold } = rig({ polyfillLike: true });
    const rawA = hold();
    const rawA2 = hold();
    const a = track(device.connect());
    const a2 = track(device.connect());
    rawA.succeed();
    await flushPromises(20);
    const reconnects: Array<ReturnType<typeof track>> = [];
    device.on('disconnected', () => {
      if (reconnects.length === 0) {reconnects.push(track(device.connect()));}
    });
    device.disconnect();
    await flushPromises(20);
    rawA2.fail(abortError());
    await flushPromises(20);
    expect({
      a: a.state(), a2: a2.state(), outcomes: reconnects.map((connect) => connect.state()), wrapperConnected: device.connected,
      rawConnected: server.connected, rawDisconnects: server.disconnect.mock.calls.length,
    }).toEqual({ a: 'resolved', a2: 'AbortError', outcomes: ['resolved'], wrapperConnected: true, rawConnected: true, rawDisconnects: 1 });
  });

  it('D18: an interrupted connect reports no connection change of its own', async () => {
    const onConnectionChange = vi.fn();
    const { device, hold } = rig({ hooks: { onConnectionChange } });
    const rawA = hold();
    const a = track(device.connect());
    const changesBefore = onConnectionChange.mock.calls.length;
    device.disconnect();
    const rawB = hold();
    const b = track(device.connect());
    rawA.succeed();
    await flushPromises(20);
    const changesBeforeB = onConnectionChange.mock.calls.length - changesBefore;
    rawB.succeed();
    await flushPromises(20);
    expect({
      a: a.state(), changesBeforeB, changesAfterB: onConnectionChange.mock.calls.length - changesBefore,
      b: b.state(), wrapperConnected: device.connected,
    }).toEqual({ a: 'AbortError', changesBeforeB: 1, changesAfterB: 2, b: 'resolved', wrapperConnected: true });
  });
});
