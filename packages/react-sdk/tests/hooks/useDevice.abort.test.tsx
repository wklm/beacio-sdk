// A connect that disconnect() cancels is a cancel, not an error, in the React hooks.
//
// Since U2 of the abort-on-disconnect fix, BeacioDevice.disconnect() rejects a pending connect() with a raw AbortError
// DOMException (packages/core/src/device-link.ts). These rows drive that rejection, or a
// service discovery that a Disconnect cuts short, into useDevice, useProfile and useConnection,
// and expect no error state, no onReconnectFailure and no new reconnect timer. R6b and R7 also
// pin that a connect() begun after the Disconnect keeps its own state, R8 that a device change
// keeps the new device's state, and R9 that the cancel branch reads device.connected. R2b and R2c
// pin reconnectAttempt after a cancelled attempt.
// R5 runs over the real core BeacioDevice, which the vitest alias resolves to
// ../core/src/index.ts; every other row uses the mock device of __testsupport__/device.tsx.
// The static half is beacio-react/connect-abort-first (eslint/guard-rules/react-connect-abort.mjs).
import type { Mock } from 'vitest';
import { act } from '@testing-library/react';

import { BeacioDevice } from '@beacio/core';
import { useDevice } from '../../src/hooks/useDevice';
import { useProfile } from '../../src/hooks/useProfile';
import { useConnection } from '../../src/hooks/useConnection';
import { useBluetooth } from '../../src/hooks/useBluetooth';
import { renderHookSettled } from '../helpers/settle';
import { createMockDevice } from './__testsupport__/device';

// R4 runs the real useDevice under useConnection; of the hooks, only useBluetooth (the picker) is mocked.
vi.mock('../../src/hooks/useBluetooth');

// The rejection U2's DeviceLink.end() gives a pending connect (device-link.ts).
const cancelled = () => new DOMException('The GATT connect attempt was cancelled.', 'AbortError');
// What service discovery rejects with once the link is gone.
const linkGone = () => new DOMException('GATT Server is disconnected. Cannot retrieve services.', 'NetworkError');

type MockDevice = ReturnType<typeof createMockDevice>;
const asDevice = (d: MockDevice) => d as unknown as BeacioDevice;

// A mock device whose connect() stays pending until disconnect() rejects it with the AbortError,
// as U2's BeacioDevice does.
function cancellableDevice(): MockDevice {
  const d = createMockDevice();
  let rejectPending: ((reason: unknown) => void) | null = null;
  d.connect.mockImplementation(() => new Promise<void>((_resolve, reject) => {
    rejectPending = reject;
  }));
  d.disconnect.mockImplementation(() => {
    d.connected = false;
    const reject = rejectPending;
    rejectPending = null;
    reject?.(cancelled());
  });
  return d;
}

// Captures the hook's 'disconnected' listener, so a row can fire the link drop itself.
function captureDisconnected(d: MockDevice): () => void {
  let handler: (() => void) | undefined;
  d.on.mockImplementation((event: string, fn: () => void) => {
    if (event === 'disconnected') {handler = fn;}
    return vi.fn();
  });
  return () => {
    if (!handler) {throw new Error("useDevice never subscribed to 'disconnected'");}
    handler();
  };
}

const outcome = (r: { current: { connectionState: string; error: { code: string } | null } }) => ({
  state: r.current.connectionState,
  error: r.current.error?.code ?? null,
});
const failures = (onReconnectFailure: Mock) =>
  onReconnectFailure.mock.calls.map(([e, attempt, willRetry]) => [e?.code, attempt, willRetry]);

describe('U4: a cancelled connect is not an error in the hooks', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('R1: useDevice.connect() pending, then disconnect(): disconnected, error null', async () => {
    const d = cancellableDevice();
    const { result } = await renderHookSettled(() => useDevice(asDevice(d)));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.connect();
    });
    expect(result.current.connectionState).toBe('connecting');

    await act(async () => {
      result.current.disconnect();
      await pending;
    });
    expect(outcome(result)).toEqual({ state: 'disconnected', error: null });
  });

  describe('the reconnect timer', () => {
    // One stable options object per row, so the options effect does not re-run each render.
    const reconnecting = (onReconnectFailure: Mock) => ({
      autoReconnect: true,
      reconnectAttempts: 3,
      reconnectDelay: 100,
      reconnectBackoffMultiplier: 2,
      onReconnectFailure,
    });

    // Renders with autoReconnect, drops the link, and lets attempt 1 start its connect().
    async function attemptInFlight() {
      vi.useFakeTimers();
      const d = cancellableDevice();
      const dropLink = captureDisconnected(d);
      const onReconnectFailure = vi.fn();
      const options = reconnecting(onReconnectFailure);
      const { result } = await renderHookSettled(() => useDevice(asDevice(d), options));
      act(() => {
        dropLink();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(d.connect).toHaveBeenCalledTimes(1);
      return { d, result, onReconnectFailure };
    }

    it("R2a: the hook's disconnect() cancels attempt 1: no onReconnectFailure, no timer, error null", async () => {
      const { result, onReconnectFailure } = await attemptInFlight();

      await act(async () => {
        result.current.disconnect();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect({ failures: failures(onReconnectFailure), timers: vi.getTimerCount(), ...outcome(result) })
        .toEqual({ failures: [], timers: 0, state: 'disconnected', error: null });
    });

    it('R2b: device.disconnect() called outside the hook cancels attempt 1: no reschedule, no second connect', async () => {
      const { d, result, onReconnectFailure } = await attemptInFlight();

      await act(async () => {
        d.disconnect();
        await vi.advanceTimersByTimeAsync(0);
      });
      const timersAfterCancel = vi.getTimerCount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect({
        failures: failures(onReconnectFailure),
        timersAfterCancel,
        connects: d.connect.mock.calls.length,
        error: result.current.error?.code ?? null,
        attempt: result.current.reconnectAttempt,
      }).toEqual({ failures: [], timersAfterCancel: 0, connects: 1, error: null, attempt: 0 });
    });

    it("R2c: a later link drop schedules attempt 1 again, then device.disconnect() cancels the first: the later schedule's count stays", async () => {
      vi.useFakeTimers();
      const d = cancellableDevice();
      const dropLink = captureDisconnected(d);
      const onReconnectFailure = vi.fn();
      const options = reconnecting(onReconnectFailure);
      const { result } = await renderHookSettled(() => useDevice(asDevice(d), options));
      act(() => {
        dropLink();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(d.connect).toHaveBeenCalledTimes(1);

      act(() => {
        dropLink();
      });
      await act(async () => {
        d.disconnect();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect({ failures: failures(onReconnectFailure), timers: vi.getTimerCount(), attempt: result.current.reconnectAttempt })
        .toEqual({ failures: [], timers: 1, attempt: 1 });
    });
  });

  it('R3: useProfile.connect() whose profile connect rejects with the AbortError: error null', async () => {
    const d = createMockDevice();
    class CancelledProfile {
      constructor(_device: BeacioDevice) {}
      connect = vi.fn().mockRejectedValue(cancelled());
      stop = vi.fn();
    }
    const { result } = await renderHookSettled(() => useProfile(CancelledProfile, asDevice(d)));
    expect(result.current.profile).not.toBeNull();

    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.error?.code ?? null).toBe(null);
  });

  it("R4: useConnection's disconnect() while its device connects, in a sync act like a click: error null", async () => {
    const d = cancellableDevice();
    (useBluetooth as Mock).mockReturnValue({ requestDevice: vi.fn().mockResolvedValue(d) });
    const { result } = await renderHookSettled(() => useConnection());

    await act(async () => {
      void result.current.connect();
    });
    expect(d.connect).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.disconnect();
    });
    await act(async () => {});
    // This row pins the error only; useConnection's status after this sequence is not pinned here.
    expect(result.current.error?.code ?? null).toBe(null);
  });

  it('R5: the real BeacioDevice, connect() pending, then disconnect(): disconnected, error null, one raw disconnect', async () => {
    const gatt: Record<string, unknown> = { connected: false };
    // The raw connect stays pending. Had it resolved after the Disconnect, core would close that
    // late link with a second raw disconnect(), so this row counts one.
    gatt.connect = vi.fn(() => new Promise(() => {}));
    gatt.disconnect = vi.fn(() => {
      gatt.connected = false;
    });
    gatt.getPrimaryServices = vi.fn().mockResolvedValue([]);
    const raw = { id: 'r5', name: 'R5', gatt, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    gatt.device = raw;
    const device = new BeacioDevice(raw as unknown as BluetoothDevice);
    const { result } = await renderHookSettled(() => useDevice(device));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.connect();
    });
    await act(async () => {
      result.current.disconnect();
      await pending;
    });
    expect({ ...outcome(result), rawDisconnects: (gatt.disconnect as Mock).mock.calls.length, connected: device.connected })
      .toEqual({ state: 'disconnected', error: null, rawDisconnects: 1, connected: false });
  });

  describe('service discovery that a Disconnect cuts short', () => {
    function servicesPending(d: MockDevice) {
      const rejects: Array<(reason: unknown) => void> = [];
      d.getPrimaryServices.mockImplementation(() => new Promise((_resolve, reject) => {
        rejects.push(reject);
      }));
      return rejects;
    }

    it('R6: connect() resolved, services pending, disconnect(), then they reject: error null', async () => {
      const d = createMockDevice();
      const rejects = servicesPending(d);
      const { result } = await renderHookSettled(() => useDevice(asDevice(d)));

      let pending!: Promise<void>;
      await act(async () => {
        pending = result.current.connect();
      });
      expect(d.getPrimaryServices).toHaveBeenCalledTimes(1);

      act(() => {
        result.current.disconnect();
      });
      await act(async () => {
        rejects[0](linkGone());
        await pending;
      });
      expect(outcome(result)).toEqual({ state: 'disconnected', error: null });
    });

    it("R6b: A's services pending, disconnect() and connect() B in one handler, then A's reject: error null", async () => {
      const d = createMockDevice();
      const rejects = servicesPending(d);
      const { result } = await renderHookSettled(() => useDevice(asDevice(d)));

      await act(async () => {
        void result.current.connect();
      });
      act(() => {
        result.current.disconnect();
        void result.current.connect();
      });
      await act(async () => {
        rejects[0](linkGone());
      });
      expect({ error: result.current.error?.code ?? null, discoveries: d.getPrimaryServices.mock.calls.length })
        .toEqual({ error: null, discoveries: 2 });
    });
  });

  it('R7: connect() A pending, disconnect() and connect() B in one handler: B stays connecting, error null', async () => {
    const d = cancellableDevice();
    const { result } = await renderHookSettled(() => useDevice(asDevice(d)));

    let a!: Promise<void>;
    act(() => {
      a = result.current.connect();
    });
    await act(async () => {
      result.current.disconnect();
      void result.current.connect();
      await a;
    });
    expect({ ...outcome(result), connects: d.connect.mock.calls.length })
      .toEqual({ state: 'connecting', error: null, connects: 2 });
  });

  it('R8: connect() on device A pending, then the device prop becomes B, which is connected: connected, error null', async () => {
    const a = cancellableDevice();
    const b = createMockDevice({ id: 'b', connected: true });
    const { result, rerender } = await renderHookSettled(
      ({ dev }: { dev: MockDevice }) => useDevice(asDevice(dev)),
      { initialProps: { dev: a } },
    );

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.connect();
    });
    // On the device change the hook's unmount effect calls A's disconnect(), which rejects A's connect.
    // act() runs that effect when its callback returns, so the await is in a second act().
    act(() => {
      rerender({ dev: b });
    });
    await act(async () => {
      await pending;
    });
    expect({ ...outcome(result), aDisconnects: a.disconnect.mock.calls.length })
      .toEqual({ state: 'connected', error: null, aDisconnects: 1 });
  });

  it('R9: connect() A pending, connect() B connects, then A rejects with an AbortError: connected, error null', async () => {
    const d = createMockDevice();
    let rejectA!: (reason: unknown) => void;
    d.connect.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
      rejectA = reject;
    }));
    const { result } = await renderHookSettled(() => useDevice(asDevice(d)));

    let a!: Promise<void>;
    act(() => {
      a = result.current.connect();
    });
    await act(async () => {
      await result.current.connect();
    });
    expect(result.current.connectionState).toBe('connected');
    await act(async () => {
      rejectA(cancelled());
      await a;
    });
    expect(outcome(result)).toEqual({ state: 'connected', error: null });
  });
});
