import React from 'react';
import { act } from '@testing-library/react';
import { expectTypeOf } from 'vitest';
import { getBluetoothAPI } from '@beacio/core';
import type { Beacio } from '@beacio/core';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';
import { useScan } from '../../src/hooks/useScan';
import { makeScan } from '../core/__testsupport__/provider-switch';
import { renderSettled } from '../helpers/settle';

function pendingScan() {
  let resolve!: (scan: ReturnType<typeof makeScan> | null) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<ReturnType<typeof makeScan> | null>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// Keep the provider mounted when the scanner leaves, as it would on a route change.
async function setup() {
  const request = vi.fn();
  const core = { requestLEScan: request, getAvailability: async () => true } as unknown as Beacio;
  let scan!: ReturnType<typeof useScan>;
  let provider!: ReturnType<typeof useBeacio>;
  const Scanner = () => {
    scan = useScan();
    return null;
  };
  const Observer = () => {
    provider = useBeacio();
    return null;
  };
  const tree = (visible: boolean) => (
    <React.StrictMode>
      <BeacioProvider ble={core}>
        <Observer />
        {visible && <Scanner />}
      </BeacioProvider>
    </React.StrictMode>
  );
  const view = await renderSettled(tree(true));
  const bluetooth = getBluetoothAPI()!;
  const listeners = () => vi.mocked(bluetooth.addEventListener).mock.calls
    .filter(([type]) => type === 'advertisementreceived')
    .map(([, listener]) => listener as (event: Event) => void);
  return {
    request, listeners, bluetooth,
    get scan() {return scan;},
    get provider() {return provider;},
    hide: () => view.rerender(tree(false)),
    unmount: view.unmount,
  };
}

describe('scan cancellation', () => {
  it('keeps scan ownership internal to the SDK', () => {
    type Request = ReturnType<typeof useBeacio>['requestLEScan'];
    expectTypeOf<Parameters<Request>>().toEqualTypeOf<[options?: BluetoothLEScanOptions]>();
  });

  it.each(['stop', 'hide', 'unmount'] as const)('disposes of a scan granted after %s', async (cancel) => {
    const app = await setup();
    const pending = pendingScan();
    app.request.mockReturnValue(pending.promise);
    let started!: Promise<void>;
    act(() => {
      started = app.scan.start();
      expect(app.request).toHaveBeenCalledTimes(1);
    });
    if (cancel === 'stop') {act(() => app.scan.stop());}
    else {app[cancel]();}

    const late = makeScan();
    await act(async () => {
      pending.resolve(late);
      await started;
    });
    expect(late.stop).toHaveBeenCalledTimes(1);
    expect(app.listeners()).toHaveLength(0);
    expect(app.provider.isScanning).toBe(false);
    if (cancel === 'stop') {expect(app.scan.scanState).toBe('stopped');}
  });

  it.each(['grant', 'deny', 'unsupported'])('ignores a late %s after stop and restart', async (outcome) => {
    const app = await setup();
    const pending = pendingScan();
    const fresh = makeScan();
    app.request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(fresh);
    let first!: Promise<void>;
    await act(async () => {
      first = app.scan.start();
      app.scan.stop();
      await app.scan.start();
    });
    const late = makeScan();
    await act(async () => {
      if (outcome === 'deny') {pending.reject(new Error('permission denied'));}
      else {pending.resolve(outcome === 'grant' ? late : null);}
      await first;
    });
    if (outcome === 'grant') {expect(late.stop).toHaveBeenCalledTimes(1);}
    expect(app.listeners()).toHaveLength(1);
    expect(app.scan.scanState).toBe('scanning');
    expect(app.scan.error).toBeNull();
    expect(app.provider.isScanning).toBe(true);
    expect(app.provider.error).toBeNull();
    expect(fresh.stop).not.toHaveBeenCalled();
    act(() => app.scan.stop());
    expect(fresh.stop).toHaveBeenCalledTimes(1);
    expect(app.provider.isScanning).toBe(false);
  });

  it('detaches an active listener and ignores its queued advertisements after a restart', async () => {
    const app = await setup();
    const first = makeScan();
    app.request.mockResolvedValueOnce(first).mockResolvedValueOnce(makeScan());
    await act(async () => app.scan.start());
    const [old] = app.listeners();
    act(() => app.scan.stop());
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(app.bluetooth.removeEventListener).toHaveBeenCalledWith('advertisementreceived', old);
    await act(async () => app.scan.start());
    act(() => {
      old({ device: { id: 'old' } } as unknown as Event);
      app.listeners()[1]({ device: { id: 'fresh' } } as unknown as Event);
    });
    expect(app.scan.devices.map((device) => device.id)).toEqual(['fresh']);
    app.hide();
    expect(app.provider.isScanning).toBe(false);
  });

  it('leaves a replacement scan alone when its predecessor unmounts', async () => {
    const app = await setup();
    const first = makeScan();
    const fresh = makeScan();
    app.request.mockResolvedValueOnce(first).mockResolvedValueOnce(fresh);
    await act(async () => app.scan.start());
    await act(async () => {await app.provider.requestLEScan();});
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(app.scan.scanState).toBe('stopped');
    app.hide();
    expect(fresh.stop).not.toHaveBeenCalled();
    expect(app.provider.isScanning).toBe(true);
    app.unmount();
    expect(fresh.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores callbacks retained by a scanner that has left the page', async () => {
    const app = await setup();
    const stale = app.scan;
    app.hide();
    const fresh = makeScan();
    app.request.mockResolvedValueOnce(fresh);
    await act(async () => {await app.provider.requestLEScan();});
    await act(async () => {
      await stale.start();
      stale.stop();
    });
    expect(app.request).toHaveBeenCalledTimes(1);
    expect(fresh.stop).not.toHaveBeenCalled();
    expect(app.provider.isScanning).toBe(true);
  });

  it('lets a second consumer replace a pending scan and keep control after a late grant', async () => {
    const app = await setup();
    const pending = pendingScan();
    const late = makeScan();
    const fresh = makeScan();
    app.request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(fresh);
    let first!: Promise<void>;
    await act(async () => {
      first = app.scan.start();
      await app.provider.requestLEScan();
    });
    expect(app.scan.scanState).toBe('stopped');
    app.hide();
    await act(async () => {
      pending.resolve(late);
      await first;
    });
    expect(late.stop).toHaveBeenCalledTimes(1);
    expect(app.listeners()).toHaveLength(0);
    expect(fresh.stop).not.toHaveBeenCalled();
    expect(app.provider.isScanning).toBe(true);
    act(() => app.provider.stopScan());
    expect(fresh.stop).toHaveBeenCalledTimes(1);
  });
});
