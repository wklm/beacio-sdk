import { describe, expect, it } from 'vitest';
import { flushPromises } from './__testsupport__/device-fixture';
import { rig, track } from './__testsupport__/pending-connect-rig';

describe.each([
  { mode: 'ordinary', polyfillLike: false },
  { mode: 'polyfill-like', polyfillLike: true },
])('connection-change hooks ($mode)', ({ polyfillLike }) => {
  it('CF1 cancel: disconnect in the connected hook rejects the pending connect', async () => {
    const hookStates: Array<boolean> = [];
    const { device, server } = rig({
      polyfillLike,
      hooks: {
        onConnectionChange(current) {
          hookStates.push(current.connected);
          if (current.connected) {current.disconnect();}
        },
      },
    });
    const connect = track(device.connect());

    try {
      await flushPromises(20);
      expect(connect.state(), 'CF1 cancel A AbortError outcome').toBe('AbortError');
      expect(connect.error()).toBeInstanceOf(DOMException);
      expect(connect.error()).toHaveProperty('name', 'AbortError');
      expect({
        wrapperConnected: device.connected,
        rawConnected: server.connected,
        reason: device.getLastDisconnectReason(),
      }).toEqual({ wrapperConnected: false, rawConnected: false, reason: 'intentional' });
      expect(hookStates).toContain(true);
      expect(hookStates).toContain(false);
    } finally {
      device.disconnect();
    }
  });

  it('CF1 observing hook: an uninterrupted connect resolves and stays connected', async () => {
    const hookStates: Array<boolean> = [];
    const { device, server } = rig({
      polyfillLike,
      hooks: {
        onConnectionChange(current) {
          hookStates.push(current.connected);
        },
      },
    });
    const connect = track(device.connect());

    try {
      await flushPromises(20);
      expect(connect.state()).toBe('resolved');
      expect({
        wrapperConnected: device.connected,
        rawConnected: server.connected,
        reason: device.getLastDisconnectReason(),
      }).toEqual({ wrapperConnected: true, rawConnected: true, reason: null });
      expect(hookStates).toContain(true);
    } finally {
      device.disconnect();
    }
  });

  it('CF1 overlap: cancelling A in its hook leaves the newer held B intact', async () => {
    const hookStates: Array<boolean> = [];
    let cancelledA = false;
    let disconnectsBeforeB = 0;
    let releaseB: (() => void) | undefined;
    let promiseB: Promise<void> | undefined;
    let b: ReturnType<typeof track> | undefined;
    const { device, server, hold } = rig({
      polyfillLike,
      hooks: {
        onConnectionChange(current) {
          hookStates.push(current.connected);
          if (!current.connected || cancelledA) {return;}
          cancelledA = true;
          current.disconnect();
          disconnectsBeforeB = server.disconnect.mock.calls.length;
          releaseB = hold().succeed;
          promiseB = current.connect();
          b = track(promiseB);
        },
      },
    });
    const a = track(device.connect());

    try {
      await flushPromises(20);
      expect(a.state(), 'CF1 overlap A AbortError outcome').toBe('AbortError');
      expect(a.error()).toBeInstanceOf(DOMException);
      expect(a.error()).toHaveProperty('name', 'AbortError');
      expect({
        b: b?.state(),
        wrapperConnected: device.connected,
        rawConnected: server.connected,
      }).toEqual({ b: 'pending', wrapperConnected: false, rawConnected: false });
      expect(server.disconnect).toHaveBeenCalledTimes(disconnectsBeforeB);

      releaseB?.();
      releaseB = undefined;
      await promiseB;
      await flushPromises(20);
      expect({
        b: b?.state(),
        wrapperConnected: device.connected,
        rawConnected: server.connected,
        reason: device.getLastDisconnectReason(),
      }).toEqual({ b: 'resolved', wrapperConnected: true, rawConnected: true, reason: null });
      expect(server.connect).toHaveBeenCalledTimes(2);
      expect(server.disconnect).toHaveBeenCalledTimes(disconnectsBeforeB);
      expect(hookStates.filter(Boolean)).toHaveLength(2);
      expect(hookStates).toContain(false);
    } finally {
      releaseB?.();
      if (promiseB) {await Promise.allSettled([promiseB]);}
      await flushPromises(20);
      device.disconnect();
    }
  });
});
