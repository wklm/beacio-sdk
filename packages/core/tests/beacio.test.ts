
import { describe, expect, it, vi } from 'vitest';
import { Beacio } from '../src/beacio';
import { DEFAULT_BEACIO_OPTIONS } from '../src/types';

type MockBluetooth = {
  requestDevice: ReturnType<typeof vi.fn>;
  getAvailability: ReturnType<typeof vi.fn>;
  getDevices?: ReturnType<typeof vi.fn>;
};

/** Shape of the options object forwarded to navigator.bluetooth.requestDevice. */
type RequestForward = {
  filters?: Array<{ services?: Array<string>; namePrefix?: string; name?: string }>;
  exclusionFilters?: Array<{ services?: Array<string>; namePrefix?: string; name?: string }>;
  optionalServices?: Array<string>;
  acceptAllDevices?: boolean;
};

function setNavigatorBluetooth(bluetooth: MockBluetooth) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { bluetooth },
  });
}

describe('Beacio.requestDevice', () => {
  it('normalizes service UUID fields before forwarding request options', async () => {
    const requestDevice = vi.fn(async () => ({ id: 'device-1', addEventListener: vi.fn(), gatt: { connect: vi.fn() } }));
    setNavigatorBluetooth({ requestDevice, getAvailability: vi.fn() });

    const ble = new Beacio();
    await ble.requestDevice({
      filters: [{ services: ['heart_rate', '180F'], namePrefix: 'HR' }],
      exclusionFilters: [{ services: ['0000180D', '12345678-1234-1234-1234-ABCDEFABCDEF'], name: 'Skip' }],
      optionalServices: ['battery_service', '12345678-1234-1234-1234-ABCDEFABCDEF'],
      optionalManufacturerData: [0x00_4C],
    });

    const firstCall = requestDevice.mock.calls[0] as unknown as [unknown] | undefined;
    expect(firstCall?.[0]).toEqual({
      filters: [{
        services: [
          '0000180d-0000-1000-8000-00805f9b34fb',
          '0000180f-0000-1000-8000-00805f9b34fb',
        ],
        namePrefix: 'HR',
      }],
      exclusionFilters: [{
        services: [
          '0000180d-0000-1000-8000-00805f9b34fb',
          '12345678-1234-1234-1234-abcdefabcdef',
        ],
        name: 'Skip',
      }],
      optionalServices: [
        '0000180f-0000-1000-8000-00805f9b34fb',
        '12345678-1234-1234-1234-abcdefabcdef',
      ],
      optionalManufacturerData: [0x00_4C],
    });
  });

  it('keeps default acceptAllDevices behavior when options are omitted', async () => {
    const requestDevice = vi.fn(async () => ({ id: 'device-2', addEventListener: vi.fn(), gatt: { connect: vi.fn() } }));
    setNavigatorBluetooth({ requestDevice, getAvailability: vi.fn() });

    const ble = new Beacio();
    await ble.requestDevice();

    const firstCall = requestDevice.mock.calls[0] as unknown as [unknown] | undefined;
    expect(firstCall?.[0]).toEqual({ acceptAllDevices: true });
  });
});

describe('Beacio.registerServices / defaultOptionalServices (REQ-SDK-08)', () => {
  // Canonical lowercase 128-bit forms the SDK normalizes these aliases to.
  const HEART_RATE = '0000180d-0000-1000-8000-00805f9b34fb';
  const BATTERY = '0000180f-0000-1000-8000-00805f9b34fb';
  const DEVICE_INFO = '0000180a-0000-1000-8000-00805f9b34fb';
  const VENDOR_SERVICE = '00000001-1234-4abc-8def-0123456789ab';

  function mockBluetooth() {
    const requestDevice = vi.fn(async () => ({ id: 'device-reg', addEventListener: vi.fn(), gatt: { connect: vi.fn() } }));
    setNavigatorBluetooth({ requestDevice, getAvailability: vi.fn() });
    return requestDevice;
  }

  function forwardedOptions(requestDevice: ReturnType<typeof vi.fn>): RequestForward {
    const firstCall = requestDevice.mock.calls[0] as unknown as [RequestForward] | undefined;
    return firstCall?.[0] ?? ({});
  }

  it('(a) empty registry is a no-op: forwarded options are unchanged from today', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();

    await ble.requestDevice({ filters: [{ services: ['heart_rate'] }] });

    const forwarded = forwardedOptions(requestDevice);
    // No optionalServices synthesized when nothing is registered and caller passed none.
    expect(forwarded.optionalServices).toBeUndefined();
    expect(forwarded.filters).toEqual([{ services: [HEART_RATE] }]);
  });

  it('(b) registry-only: registered defaults become optionalServices even when the caller passes filters but no optionalServices', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();
    ble.registerServices(['battery_service', VENDOR_SERVICE]);

    await ble.requestDevice({ filters: [{ services: ['heart_rate'] }] });

    const forwarded = forwardedOptions(requestDevice);
    expect(forwarded.optionalServices).toEqual([BATTERY, VENDOR_SERVICE]);
    // Filters are forwarded untouched (registry must not fold services into the picker).
    expect(forwarded.filters).toEqual([{ services: [HEART_RATE] }]);
  });

  it('(b2) defaultOptionalServices constructor option seeds the registry', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio({ ...DEFAULT_BEACIO_OPTIONS, defaultOptionalServices: ['battery_service'] });

    await ble.requestDevice({ acceptAllDevices: true });

    expect(forwardedOptions(requestDevice).optionalServices).toEqual([BATTERY]);
  });

  it('(c) caller + registry: effective optionalServices is the de-duped UNION (caller entries first), never a replacement', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();
    ble.registerServices(['battery_service', 'device_information']);

    await ble.requestDevice({
      // 'battery_service' overlaps the registry and must NOT be duplicated.
      optionalServices: ['heart_rate', 'battery_service'],
      filters: [{ namePrefix: 'HR' }],
    });

    const forwarded = forwardedOptions(requestDevice);
    expect(forwarded.optionalServices).toEqual([HEART_RATE, BATTERY, DEVICE_INFO]);
  });

  it('(d) name aliases and hex forms in the registry resolve via resolveUUID to canonical lowercase 128-bit', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();
    ble.registerServices(['battery_service', '180D', '0000180A']);

    await ble.requestDevice({ acceptAllDevices: true });

    expect(forwardedOptions(requestDevice).optionalServices).toEqual([BATTERY, HEART_RATE, DEVICE_INFO]);
  });

  it('(e) double registration of the same UUID (by alias or canonical) is idempotent', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();
    ble.registerServices(['battery_service']);
    ble.registerServices(['180F', BATTERY, 'battery_service']);

    await ble.requestDevice({ acceptAllDevices: true });

    expect(forwardedOptions(requestDevice).optionalServices).toEqual([BATTERY]);
  });

  it('(f) PICKER UNTOUCHED: filters / exclusionFilters / acceptAllDevices are forwarded byte-identically; registry never synthesizes acceptAllDevices', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();
    ble.registerServices(['battery_service']);

    await ble.requestDevice({
      filters: [{ services: ['heart_rate'], namePrefix: 'Polar' }],
      exclusionFilters: [{ name: 'Skip' }],
    });

    const forwarded = forwardedOptions(requestDevice);
    expect(forwarded.filters).toEqual([{ services: [HEART_RATE], namePrefix: 'Polar' }]);
    expect(forwarded.exclusionFilters).toEqual([{ name: 'Skip', services: undefined }]);
    // The registry must NOT widen the picker by inventing acceptAllDevices.
    expect(forwarded.acceptAllDevices).toBeUndefined();
    // optionalServices carries the registered set only.
    expect(forwarded.optionalServices).toEqual([BATTERY]);
  });

  it('(g) NO-SWIFT-CHANGE boundary: a broad merged list reaches navigator.bluetooth.requestDevice already canonicalized + de-duped by the SDK', async () => {
    const requestDevice = mockBluetooth();
    const ble = new Beacio();
    // Mixed aliases/hex/canonical across caller + registry, with overlaps.
    ble.registerServices(['battery_service', VENDOR_SERVICE]);

    await ble.requestDevice({
      acceptAllDevices: true,
      optionalServices: ['heart_rate', '180F', VENDOR_SERVICE],
    });

    const forwarded = forwardedOptions(requestDevice);
    // Every entry is a canonical lowercase 128-bit UUID (the Swift blocklist
    // filter then applies to this exact list, unchanged — no Swift edit needed).
    for (const uuid of forwarded.optionalServices ?? []) {
      expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
    // No duplicates survived the merge.
    const set = new Set(forwarded.optionalServices);
    expect(set.size).toBe((forwarded.optionalServices ?? []).length);
    expect(forwarded.optionalServices).toEqual([HEART_RATE, BATTERY, VENDOR_SERVICE]);
  });
});

describe('Beacio.getDevices', () => {
  it('returns wrapped devices when the platform exposes getDevices', async () => {
    const getDevices = vi.fn(async () => ([
      { id: 'device-1', name: 'One', addEventListener: vi.fn(), gatt: { connect: vi.fn() } },
      { id: 'device-2', name: 'Two', addEventListener: vi.fn(), gatt: { connect: vi.fn() } },
    ]));
    setNavigatorBluetooth({ requestDevice: vi.fn(), getAvailability: vi.fn(), getDevices });

    const ble = new Beacio();
    const devices = await ble.getDevices();

    expect(getDevices).toHaveBeenCalledTimes(1);
    expect(devices.map((device) => device.id)).toEqual(['device-1', 'device-2']);
  });

  it('returns an empty list when getDevices is unavailable', async () => {
    setNavigatorBluetooth({ requestDevice: vi.fn(), getAvailability: vi.fn() });

    const ble = new Beacio();

    await expect(ble.getDevices()).resolves.toEqual([]);
  });

  it('exposes unified backgroundSync and peripheral surfaces from the runtime bluetooth object', async () => {
    const backgroundSync = {
      connect: vi.fn(),
      subscribe: vi.fn(),
      scan: vi.fn(),
      list: vi.fn(),
      requestPermission: vi.fn(),
      requestBackgroundConnection: vi.fn(),
      registerCharacteristicNotifications: vi.fn(),
      registerBeaconScanning: vi.fn(),
      getRegistrations: vi.fn(),
      unregister: vi.fn(),
      update: vi.fn(),
      destroy: vi.fn(),
    };
    const peripheral = {
      advertising: false,
      advertise: vi.fn(),
      stopAdvertising: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onwriterequest: null,
      onconnectionstatechange: null,
      onadvertisingstatechange: null,
      destroy: vi.fn(),
    };
    setNavigatorBluetooth({
      requestDevice: vi.fn(),
      getAvailability: vi.fn(),
      getDevices: vi.fn(),
      backgroundSync,
      peripheral,
      __beacio: true,
    } as unknown as MockBluetooth);

    const ble = new Beacio();

    expect(ble.backgroundSync).toBe(backgroundSync);
    expect(ble.peripheral).toBe(peripheral);
  });

  it('provides explicit unsupported proxies for relay-only APIs when unavailable', async () => {
    setNavigatorBluetooth({ requestDevice: vi.fn(), getAvailability: vi.fn() });

    const ble = new Beacio();

    expect(() => ble.backgroundSync.list()).toThrow('This Beacio feature requires the iOS Safari Beacio extension runtime.');
    expect(() => ble.peripheral.advertise({})).toThrow('This Beacio feature requires the iOS Safari Beacio extension runtime.');
  });

  // P1c: a background program runs in the Safari extension's own window, so without the
  // extension's runtime the SDK refuses it like every other runtime-only API.
  it('refuses a background program without the extension runtime', () => {
    setNavigatorBluetooth({ requestDevice: vi.fn(), getAvailability: vi.fn() });

    const ble = new Beacio();

    expect(() =>
      ble.backgroundSync.declareProgram({
        deviceId: 'device-1',
        characteristicId: 'char-1',
        cycle: { frames: [[0x01]], timer: { cadence: 'windowOnly', windowMs: 500 } },
      }),
    ).toThrow('This Beacio feature requires the iOS Safari Beacio extension runtime.');
  });
});
