import React from 'react';
import { act, fireEvent, screen } from '@testing-library/react';
import { DeviceScanner } from '../../src/components/DeviceScanner';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';
import { useScan } from '../../src/hooks/useScan';
import { providerBluetoothFixture } from '../core/__testsupport__/provider';
import { makeScan } from '../core/__testsupport__/provider-switch';
import { renderHookSettled, renderSettled } from '../helpers/settle';

// Keep the real provider and core in the loop. Only the browser answers the prompt.
describe('scan requests through BeacioProvider', () => {
  const bluetooth = providerBluetoothFixture();
  const denied = new DOMException('Bluetooth permission denied', 'NotAllowedError');

  it('uses the provider default when start has no options', async () => {
    bluetooth.requestLEScan.mockResolvedValueOnce(makeScan());
    const { result } = await renderHookSettled(useScan, { wrapper: BeacioProvider });
    await act(async () => result.current.start());
    expect(bluetooth.requestLEScan.mock.calls).toStrictEqual([[{ acceptAllAdvertisements: true }]]);
    expect(result.current.scanState).toBe('scanning');
  });

  it('passes a filtered request and its repeat setting to the browser unchanged', async () => {
    bluetooth.requestLEScan.mockResolvedValueOnce(makeScan());
    const { result } = await renderHookSettled(useScan, { wrapper: BeacioProvider });
    const options = { filters: [{ namePrefix: 'Lamp' }], keepRepeatedDevices: true };
    await act(async () => result.current.start(options));
    expect(bluetooth.requestLEScan.mock.calls).toStrictEqual([[
      { filters: [{ namePrefix: 'Lamp' }], keepRepeatedDevices: true },
    ]]);
  });

  it.each([
    { filters: [] },
    { acceptAllAdvertisements: false },
    { filters: [{ name: 'Lamp' }], acceptAllAdvertisements: true },
  ])('reports invalid options %j without retrying a broader scan', async (options) => {
    bluetooth.requestLEScan.mockRejectedValueOnce(new TypeError('Invalid scan options'));
    const { result } = await renderHookSettled(useScan, { wrapper: BeacioProvider });
    await act(async () => result.current.start({ ...options }));
    expect(bluetooth.requestLEScan.mock.calls).toStrictEqual([[options]]);
    expect(result.current.error?.code).toBe('INVALID_PARAMETER');
    expect(result.current.scanState).toBe('idle');
  });

  it('reports a denial only to the requesting hook and clears the error on retry', async () => {
    bluetooth.requestLEScan.mockRejectedValueOnce(denied).mockResolvedValueOnce(makeScan());
    const { result } = await renderHookSettled(() => ({
      provider: useBeacio(), scan: useScan(), other: useScan(),
    }), { wrapper: BeacioProvider });

    await act(async () => result.current.scan.start());
    expect(result.current.scan.scanState).toBe('idle');
    expect(result.current.provider.error?.code).toBe('PERMISSION_DENIED');
    expect(result.current.scan.error).toBe(result.current.provider.error);
    expect(result.current.other.error).toBeNull();
    expect(result.current.provider.isScanning).toBe(false);

    await act(async () => result.current.scan.start());
    expect(result.current.scan.scanState).toBe('scanning');
    expect(result.current.scan.error).toBeNull();
    expect(result.current.provider.error).toBeNull();
  });

  it('keeps a direct provider request nullable and its error out of idle hooks', async () => {
    bluetooth.requestLEScan.mockRejectedValueOnce(denied);
    const { result } = await renderHookSettled(() => ({
      provider: useBeacio(), scan: useScan(),
    }), { wrapper: BeacioProvider });
    await act(async () => {
      expect(await result.current.provider.requestLEScan()).toBeNull();
    });
    expect(result.current.provider.error?.code).toBe('PERMISSION_DENIED');
    expect(result.current.scan.error).toBeNull();
  });

  it('leaves the hook idle without an error when scanning is unsupported', async () => {
    const request = bluetooth.requestLEScan;
    try {
      Reflect.deleteProperty(bluetooth, 'requestLEScan');
      const { result } = await renderHookSettled(useScan, { wrapper: BeacioProvider });
      await act(async () => result.current.start());
      expect(result.current.scanState).toBe('idle');
      expect(result.current.error).toBeNull();
    } finally {
      bluetooth.requestLEScan = request;
    }
  });

  it('starts DeviceScanner without filters, shows a denial and allows a retry', async () => {
    bluetooth.requestLEScan.mockRejectedValueOnce(denied).mockResolvedValueOnce(makeScan());
    await renderSettled(<BeacioProvider><DeviceScanner /></BeacioProvider>);
    const start = () => fireEvent.click(screen.getByText('Start Scan'));
    await act(async () => {start();});
    expect(bluetooth.requestLEScan.mock.calls).toStrictEqual([[{ acceptAllAdvertisements: true }]]);
    expect(screen.getByRole('alert')).toHaveTextContent(/permission/i);
    await act(async () => {start();});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Stop Scan')).toBeEnabled();
  });

  it.each([{ filters: [{ namePrefix: 'Lamp' }] }, { filters: [] }])(
    'keeps explicit DeviceScanner filters %j',
    async ({ filters }) => {
      await renderSettled(<BeacioProvider><DeviceScanner filters={filters} /></BeacioProvider>);
      await act(async () => {fireEvent.click(screen.getByText('Start Scan'));});
      expect(bluetooth.requestLEScan.mock.calls).toStrictEqual([[{ filters }]]);
    },
  );
});
