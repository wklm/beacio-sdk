/**
 * (P8bc): the provider's iOS install prompt is switched on by the
 * explicit `installPrompt` setting (default off), calls `initBeacio` without an
 * API key, and the provider reports no events. The server that took keys and
 * events is gone.
 */
import React from 'react';
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';
import { renderSettled } from '../helpers/settle';
import { providerBluetoothFixture } from './__testsupport__/provider';

const detectSpies = vi.hoisted(() => ({
  initBeacio: vi.fn(async () => {}),
}));

vi.mock('@beacio/core/detect', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, initBeacio: detectSpies.initBeacio };
});

describe('BeacioProvider install prompt (installPrompt setting)', () => {
  providerBluetoothFixture();

  it('does not run the prompt by default', async () => {
    await renderSettled(
      <BeacioProvider>
        <div>Child</div>
      </BeacioProvider>,
    );
    expect(detectSpies.initBeacio).not.toHaveBeenCalled();
  });

  it('does not run the prompt with installPrompt: false', async () => {
    await renderSettled(
      <BeacioProvider config={{ installPrompt: false, operatorName: 'FitTracker' }}>
        <div>Child</div>
      </BeacioProvider>,
    );
    expect(detectSpies.initBeacio).not.toHaveBeenCalled();
  });

  it('runs the prompt with installPrompt: true, without a key', async () => {
    await renderSettled(
      <BeacioProvider
        config={{ installPrompt: true, operatorName: 'FitTracker', appStoreUrl: 'https://apps.apple.com/app/id1' }}
      >
        <div>Child</div>
      </BeacioProvider>,
    );
    expect(detectSpies.initBeacio).toHaveBeenCalledTimes(1);
    const [options] = detectSpies.initBeacio.mock.calls[0] as unknown as [Record<string, unknown>];
    expect('key' in options).toBe(false);
    expect(options.operatorName).toBe('FitTracker');
    expect(options.banner).toEqual({ startOnboardingUrl: undefined, appStoreUrl: 'https://apps.apple.com/app/id1' });
  });

  it('sends no request on a Bluetooth request, even when a JS caller still passes an apiKey', async () => {
    // A config built outside a literal (a JS caller, or a widened object) can still
    // carry the removed field at run time; the provider must ignore it. @beacio/core
    // has no event report any more, so the watch is on the network itself:
    // no fetch and no sendBeacon, to /v1/events or anywhere.
    const urls: Array<string> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      urls.push(String(input));
      return new Response('{}');
    });
    const realSendBeacon = (navigator as Navigator & { sendBeacon?: unknown }).sendBeacon;
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      writable: true,
      value: (url: unknown) => {
        urls.push(String(url));
        return true;
      },
    });
    try {
      const legacyConfig = { installPrompt: true, apiKey: 'acme-key' };
      let request: (() => Promise<unknown>) | undefined;
      const Probe = () => {
        const { requestDevice } = useBeacio();
        request = () => requestDevice({ acceptAllDevices: true });
        return null;
      };
      await renderSettled(
        <BeacioProvider config={legacyConfig}>
          <Probe />
        </BeacioProvider>,
      );
      await act(async () => {
        await request?.();
        // The old report ran in a dynamic import's `.then`: give it time to land.
        await new Promise((resolve) => { setTimeout(resolve, 20); });
      });
      expect(urls).toEqual([]);
    } finally {
      fetchSpy.mockRestore();
      Object.defineProperty(navigator, 'sendBeacon', { configurable: true, writable: true, value: realSendBeacon });
    }
  });
});
