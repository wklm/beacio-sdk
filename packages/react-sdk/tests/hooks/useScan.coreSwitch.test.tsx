import type { Mock } from 'vitest';
import React from 'react';
import { act } from '@testing-library/react';
import { BeacioProvider } from '../../src/core/BeacioProvider';
import { useScan } from '../../src/hooks/useScan';
import { getBluetoothAPI } from '@beacio/core';
import type { Beacio } from '@beacio/core';
import { renderHookSettled, renderSettled } from '../helpers/settle';

// useScan, under a REAL provider, across a change of the provider's
// `ble` core. The provider stops the old core's scan on the switch, so useScan
// must not keep reporting it as live, keep its devices, or refuse to start a
// scan on the new core.
describe.each([
  ['', false],
  [' (StrictMode)', true],
])('useScan: provider core switch%s', (_label, strict) => {
  type FakeScan = { active: boolean; stop: Mock };
  const makeScan = (): FakeScan => {
    const scan: FakeScan = { active: true, stop: vi.fn(() => { scan.active = false; }) };
    return scan;
  };
  const makeCore = (requestLEScan: Mock) => ({
    getAvailability: vi.fn().mockResolvedValue(true),
    requestLEScan,
  }) as unknown as Beacio;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const setup = async (coreA: Beacio) => {
    let ble = coreA;
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      strict
        ? <React.StrictMode><BeacioProvider ble={ble}>{children}</BeacioProvider></React.StrictMode>
        : <BeacioProvider ble={ble}>{children}</BeacioProvider>
    );
    const hook = await renderHookSettled(() => useScan(), { wrapper });
    const switchTo = async (next: Beacio) => {
      ble = next;
      await act(async () => {
        hook.rerender();
      });
    };
    return { ...hook, switchTo };
  };

  it('resets to idle on a core switch and can start a scan on the new core', async () => {
    const scanA = makeScan();
    const scanB = makeScan();
    const coreA = makeCore(vi.fn().mockResolvedValue(scanA));
    const requestB = vi.fn().mockResolvedValue(scanB);
    const coreB = makeCore(requestB);

    const { result, switchTo } = await setup(coreA);
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.scanState).toBe('scanning');

    // Core A's scan discovers a device.
    const bluetooth = getBluetoothAPI() as unknown as { addEventListener: Mock; removeEventListener: Mock };
    const listener = bluetooth.addEventListener.mock.calls
      .filter(([type]) => type === 'advertisementreceived')
      .map(([, cb]) => cb as (event: Event) => void)
      .pop();
    expect(listener).toBeDefined();
    act(() => {
      listener!({ device: { id: 'a-ad', name: 'A' } } as unknown as Event);
    });
    expect(result.current.devices.map((d) => d.id)).toEqual(['a-ad']);

    await switchTo(coreB);
    expect(scanA.stop).toHaveBeenCalled();
    expect(bluetooth.removeEventListener).toHaveBeenCalledWith('advertisementreceived', listener);
    expect(result.current.scanState).toBe('idle');
    expect(result.current.devices).toEqual([]);

    await act(async () => {
      await result.current.start();
    });
    expect(requestB).toHaveBeenCalledTimes(1);
    expect(result.current.scanState).toBe('scanning');
  });

  it('ignores a start() on the first core that settles after a new-core scan started', async () => {
    let resolveA!: (scan: FakeScan | null) => void;
    const coreA = makeCore(vi.fn(() => new Promise<FakeScan | null>((r) => { resolveA = r; })));
    const scanB = makeScan();
    const coreB = makeCore(vi.fn().mockResolvedValue(scanB));

    const { result, switchTo } = await setup(coreA);
    let staleStart: Promise<void> = Promise.resolve();
    await act(async () => {
      staleStart = result.current.start();
    });
    expect(result.current.scanState).toBe('scanning');

    await switchTo(coreB);
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.scanState).toBe('scanning');

    // Core A's request settles late; the provider drops it (null). That must
    // not flip the new core's live scan back to idle.
    await act(async () => {
      resolveA(makeScan());
      await staleStart;
    });
    expect(result.current.scanState).toBe('scanning');
    expect(scanB.stop).not.toHaveBeenCalled();

    // stop() still reaches the new core's scan.
    act(() => {
      result.current.stop();
    });
    expect(scanB.stop).toHaveBeenCalledTimes(1);
    expect(result.current.scanState).toBe('stopped');
  });

  it('ignores a start() from the first stint on a core that settles after switching back (A -> B -> A)', async () => {
    const pending: Array<(scan: FakeScan | null) => void> = [];
    const coreA = makeCore(vi.fn(() => new Promise<FakeScan | null>((r) => { pending.push(r); })));
    const coreB = makeCore(vi.fn().mockResolvedValue(makeScan()));

    const { result, switchTo } = await setup(coreA);
    let staleStart: Promise<void> = Promise.resolve();
    await act(async () => {
      staleStart = result.current.start();
    });

    await switchTo(coreB);
    await switchTo(coreA);
    expect(result.current.scanState).toBe('idle');

    const scanA2 = makeScan();
    let freshStart: Promise<void> = Promise.resolve();
    await act(async () => {
      freshStart = result.current.start();
    });
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending[1](scanA2);
      await freshStart;
    });
    expect(result.current.scanState).toBe('scanning');

    // The first stint's request settles last. It must neither reset the live
    // scan's state nor replace its handle.
    const scanA1 = makeScan();
    await act(async () => {
      pending[0](scanA1);
      await staleStart;
    });
    expect(result.current.scanState).toBe('scanning');
    expect(scanA1.stop).toHaveBeenCalled();
    expect(scanA2.stop).not.toHaveBeenCalled();
    act(() => {
      result.current.stop();
    });
    expect(scanA2.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores retained start and stop callbacks after switching away and back', async () => {
    const scan = makeScan();
    const request = vi.fn().mockResolvedValue(scan);
    const coreA = makeCore(request);
    const { result, switchTo } = await setup(coreA);
    const stale = result.current;
    await switchTo(makeCore(vi.fn()));
    await switchTo(coreA);
    await act(async () => stale.start());
    expect(request).not.toHaveBeenCalled();
    await act(async () => result.current.start());
    act(() => stale.stop());
    expect(result.current.scanState).toBe('scanning');
    expect(scan.stop).not.toHaveBeenCalled();
  });

  it('keeps a new-core start() made from a child layout effect before the hook resets', async () => {
    const scanA = makeScan();
    const scanB = makeScan();
    const coreA = makeCore(vi.fn().mockResolvedValue(scanA));
    const requestB = vi.fn().mockResolvedValue(scanB);
    const coreB = makeCore(requestB);

    let ble = coreA;
    let latest!: ReturnType<typeof useScan>;
    // Children's layout effects run before their parent's, so the child calls
    // core B's start() while useScan (in the parent) still holds core A's state.
    const Child = ({ start, autoStart }: { start: () => Promise<void>; autoStart: boolean }) => {
      React.useLayoutEffect(() => {
        if (autoStart) {void start();}
      }, [start, autoStart]);
      return null;
    };
    const Parent = ({ autoStart }: { autoStart: boolean }) => {
      const scan = useScan();
      latest = scan;
      return <Child start={scan.start} autoStart={autoStart} />;
    };
    const tree = (autoStart: boolean) => (
      strict
        ? <React.StrictMode><BeacioProvider ble={ble}><Parent autoStart={autoStart} /></BeacioProvider></React.StrictMode>
        : <BeacioProvider ble={ble}><Parent autoStart={autoStart} /></BeacioProvider>
    );
    const view = await renderSettled(tree(false));
    ble = coreB;
    await act(async () => {
      view.rerender(tree(true));
    });

    expect(requestB).toHaveBeenCalledTimes(1);
    expect(scanB.stop).not.toHaveBeenCalled();
    // The scan on core B is live, so the hook must say so and refuse a second start.
    expect(latest.scanState).toBe('scanning');
    await act(async () => {
      await latest.start();
    });
    expect(requestB).toHaveBeenCalledTimes(1);
    act(() => {
      latest.stop();
    });
    expect(scanB.stop).toHaveBeenCalledTimes(1);
  });
});
