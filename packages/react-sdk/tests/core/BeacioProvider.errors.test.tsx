import React from 'react';
import { act, screen } from '@testing-library/react';
import { BeacioProvider, useBeacio } from '../../src/core/BeacioProvider';
import type { Beacio} from '@beacio/core';
import { BeacioDevice } from '@beacio/core';
import { renderSettled } from '../helpers/settle';
import { providerBluetoothFixture } from './__testsupport__/provider';

describe("BeacioProvider", () => {
  const mockBluetooth = providerBluetoothFixture();

it.each([
    [true, 'Available'],
    [false, 'Unavailable'],
  ])('reports isAvailable from getAvailability() resolving %s', async (available, label) => {
    mockBluetooth.getAvailability = vi.fn().mockResolvedValue(available);

    const TestComponent = () => {
      const { isAvailable, isLoading } = useBeacio();
      if (isLoading) {return <div>Loading</div>;}
      return <div>{isAvailable ? 'Available' : 'Unavailable'}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText(label)).toBeInTheDocument();
  });

it('sets isAvailable to false and isLoading to false when getAvailability rejects', async () => {
    // A real Beacio core swallows the rejection and resolves false (next test),
    // which the it.each above already covers. Stub cores reach the provider's
    // own catch. Start from one that reports true, so "Unavailable" below can
    // only come from the rejection being handled, not from the initial state.
    const availableCore = { getAvailability: vi.fn().mockResolvedValue(true) } as unknown as Beacio;
    const rejectingCore = {
      getAvailability: vi.fn().mockRejectedValue(new Error('Bluetooth unavailable')),
    } as unknown as Beacio;

    const TestComponent = () => {
      const { isAvailable, isLoading, error } = useBeacio();
      if (isLoading) {return <div>Loading</div>;}
      return <div>{isAvailable ? 'Available' : 'Unavailable'}{error ? ' with error' : ''}</div>;
    };

    const { rerender } = await renderSettled(
      <BeacioProvider ble={availableCore}>
        <TestComponent />
      </BeacioProvider>,
    );
    expect(screen.getByText('Available')).toBeInTheDocument();

    await act(async () => {
      rerender(
        <BeacioProvider ble={rejectingCore}>
          <TestComponent />
        </BeacioProvider>,
      );
    });

    expect(rejectingCore.getAvailability).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Unavailable with error')).toBeInTheDocument();
  });

it('does not expose error when getAvailability rejects (core swallows)', async () => {
    // Beacio.getAvailability() catches internally and returns false, so
    // the provider's catch block never fires and error remains null.
    mockBluetooth.getAvailability = vi.fn().mockRejectedValue(new Error('fail'));

    let capturedError: unknown = 'sentinel';
    const TestComponent = () => {
      const { error, isLoading } = useBeacio();
      if (!isLoading) {capturedError = error;}
      return <div>{isLoading ? 'Loading' : 'Done'}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(capturedError).toBeNull();
  });

it('returns null and sets error when requestDevice fails', async () => {
    mockBluetooth.requestDevice = vi.fn().mockRejectedValue(new Error('GATT operation failed'));

    let capturedResult: BeacioDevice | null | undefined;
    const TestComponent = () => {
      const { requestDevice, error } = useBeacio();

      React.useEffect(() => {
        void requestDevice({ acceptAllDevices: true }).then((result) => {
          capturedResult = result;
        });
      }, [requestDevice]);

      return <div>{error ? `Error: ${error.message}` : 'No error'}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText(/Error:/)).toBeInTheDocument();
    expect(capturedResult).toBeNull();
  });

/**
   * Render a provider whose child fires one requestDevice() and reports the
   * provider's `error` as text. Resolves only once the requestDevice promise
   * has SETTLED, so an assertion can never pass by out-racing the setError
   * commit (the initial render also shows "No error").
   */
  const renderRequestDeviceOnce = async () => {
    let settled = false;
    let capturedResult: BeacioDevice | null | undefined;

    const TestComponent = () => {
      const { requestDevice, error } = useBeacio();

      React.useEffect(() => {
        void requestDevice({ acceptAllDevices: true }).then((result) => {
          capturedResult = result;
          settled = true;
        });
      }, [requestDevice]);

      return <div>{error ? `Error(${error.code}): ${error.message}` : 'No error'}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(settled).toBe(true);
    return { getResult: () => capturedResult };
  };

// Web Bluetooth OVERLOADS NotFoundError: Chromium maps CHOOSER_CANCELLED,
  // NO_BLUETOOTH_ADAPTER, CHOSEN_DEVICE_VANISHED and friends all onto
  // NotFoundError (third_party/blink/renderer/modules/bluetooth/bluetooth_error.cc
  // lines 148-178). The ONLY discriminator between "user dismissed the chooser"
  // and a genuine failure is the message, and the beacio polyfill reproduces
  // Chromium's cancellation string verbatim at both emitters —
  // `activationRefusal` in src/extension/page/site-gate.ts and
  // `requestDevice`'s USER_CANCELLED branch in src/beacio/api/bluetooth.ts,
  // cited by SYMBOL because both files move under this note. These two tests pin BOTH sides of that
  // fork, so a suppression fix can never degrade into "swallow every error".
  it('does not set error on user cancellation (NotFoundError)', async () => {
    mockBluetooth.requestDevice = vi.fn().mockRejectedValue(
      new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError'),
    );

    const { getResult } = await renderRequestDeviceOnce();

    expect(mockBluetooth.requestDevice).toHaveBeenCalled();
    expect(getResult()).toBeNull();
    expect(screen.getByText('No error')).toBeInTheDocument();
  });

it('DOES set error when a NotFoundError is a genuine failure, not a cancellation', async () => {
    mockBluetooth.requestDevice = vi.fn().mockRejectedValue(
      new DOMException("User selected a device that doesn't exist anymore.", 'NotFoundError'),
    );

    const { getResult } = await renderRequestDeviceOnce();

    expect(getResult()).toBeNull();
    expect(screen.getByText(/^Error\(DEVICE_NOT_FOUND\):/)).toBeInTheDocument();
  });

it('exposes error from getDevices failure and returns previous devices', async () => {
    const rawDevice = new (((globalThis as unknown) as { BluetoothDevice: new () => { id: string; name: string; gatt?: unknown } }).BluetoothDevice)();
    rawDevice.id = 'device-1';
    rawDevice.name = 'First';
    mockBluetooth.requestDevice = vi.fn().mockResolvedValue(rawDevice);
    let requested: BeacioDevice | null = null;
    let fallback: Array<BeacioDevice> | null = null;

    const TestComponent = () => {
      const { requestDevice, getDevices, devices, error } = useBeacio();

      React.useEffect(() => {
        void (async () => {
          requested = await requestDevice({ acceptAllDevices: true });
          // Now make getDevices fail
          mockBluetooth.getDevices = vi.fn().mockRejectedValue(new Error('Network error'));
          // Should return existing devices as fallback
          fallback = await getDevices();
        })();
      }, [requestDevice, getDevices]);

      return <div>{error ? `Err: ${error.message}` : `Devices: ${devices.length}`}</div>;
    };

    await renderSettled(
      <BeacioProvider>
        <TestComponent />
      </BeacioProvider>,
    );

    expect(screen.getByText(/Err: Network error/)).toBeInTheDocument();
    expect(requested).toBeInstanceOf(BeacioDevice);
    expect(fallback).toEqual([requested]);
    expect(fallback![0]).toBe(requested);
  });
});
