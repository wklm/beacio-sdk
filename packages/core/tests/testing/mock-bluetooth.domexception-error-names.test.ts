import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { createMockBluetooth, MockBleDevice, BLE_UUIDS, devices } from '../../src/testing';
import { BeacioDevice } from '../../src/device';

describe('DOMException error names', () => {
  let mock: ReturnType<typeof createMockBluetooth>;
  beforeEach(() => {
    mock = createMockBluetooth();
  });
  afterEach(() => {
    mock.reset();
  });
  test('GATT operations throw NetworkError when disconnected', async () => {
    const device = mock.addDevice(devices.heartRate());
    const btDevice = device.asBluetoothDevice();
    try {
      await btDevice.gatt!.getPrimaryService(BLE_UUIDS.services.HEART_RATE);
      throw new Error('Expected DOMException to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe('NetworkError');
    }
  });
  test('missing service throws NotFoundError', async () => {
    const device = mock.addDevice(devices.heartRate());
    const btDevice = device.asBluetoothDevice();
    await btDevice.gatt!.connect();
    try {
      await btDevice.gatt!.getPrimaryService('nonexistent');
      throw new Error('Expected DOMException to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe('NotFoundError');
    }
  });
  test('missing characteristic throws NotFoundError', async () => {
    const device = mock.addDevice(devices.heartRate());
    const btDevice = device.asBluetoothDevice();
    await btDevice.gatt!.connect();
    const service = await btDevice.gatt!.getPrimaryService(BLE_UUIDS.services.HEART_RATE);
    try {
      await service.getCharacteristic('nonexistent');
      throw new Error('Expected DOMException to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe('NotFoundError');
    }
  });
  test('read on non-readable throws NotSupportedError', async () => {
    const device = mock.addDevice({
      name: 'No Read',
      serviceUUIDs: ['svc'],
      services: [{
        uuid: 'svc',
        characteristics: [{
          uuid: 'chr',
          properties: {
            read: false,
            write: true
          }
        }]
      }]
    });
    const btDevice = device.asBluetoothDevice();
    await btDevice.gatt!.connect();
    const service = await btDevice.gatt!.getPrimaryService('svc');
    const char = await service.getCharacteristic('chr');
    try {
      await char.readValue();
      throw new Error('Expected DOMException to be thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe('NotSupportedError');
    }
  });
});

describe('device factories', () => {
  test('heartRate factory produces valid config', () => {
    const config = devices.heartRate();
    expect(config.name).toBe('Mock HR Sensor');
    expect(config.serviceUUIDs).toContain(BLE_UUIDS.services.HEART_RATE);
    expect(config.services![0].characteristics).toHaveLength(2);
  });
  test('battery factory produces valid config', () => {
    const config = devices.battery();
    expect(config.name).toBe('Mock Battery Device');
    expect(config.services![0].characteristics).toHaveLength(1);
  });
  test('full factory has multiple services', () => {
    const config = devices.full();
    expect(config.services).toHaveLength(3);
    expect(config.serviceUUIDs).toHaveLength(3);
  });
});

// The mock's `name` must have the real `BeacioDevice.name` shape
// (`string | null`, WebIDL `DOMString?`), so a consumer test that branches on
// `=== null` behaves the same under the mock as in production.

// The mock's `name` must have the real `BeacioDevice.name` shape
// (`string | null`, WebIDL `DOMString?`), so a consumer test that branches on
// `=== null` behaves the same under the mock as in production.
describe('MockBleDevice name shape', () => {
  test('an unnamed device reads null, not undefined, on every view', () => {
    const device = new MockBleDevice({
      id: 'unnamed'
    });
    // Type-level pin: native TypeScript checks this file, so a `string | undefined`
    // property would fail to compile here.
    const name: string | null = device.name;
    expect(name).toBeNull();
    expect(device.asBluetoothDevice().name).toBeNull();
    const event = device.createAdvertisementEvent(device.asBluetoothDevice()) as Event & {
      name?: string | null;
    };
    expect(event.name).toBeNull();
  });
  test('an unnamed device matches BeacioDevice.name', () => {
    const device = new MockBleDevice({
      id: 'unnamed'
    });
    expect(device.name).toBe(new BeacioDevice(device.asBluetoothDevice()).name);
  });
  test('a named device carries the same string on every view', () => {
    const device = new MockBleDevice({
      id: 'named',
      name: 'Polar H10'
    });
    expect(device.name).toBe('Polar H10');
    expect(device.asBluetoothDevice().name).toBe('Polar H10');
    const event = device.createAdvertisementEvent(device.asBluetoothDevice()) as Event & {
      name?: string | null;
    };
    expect(event.name).toBe('Polar H10');
    expect(new BeacioDevice(device.asBluetoothDevice()).name).toBe('Polar H10');
  });
  test('an unnamed device reads null through requestDevice and both advertisement dispatch paths', async () => {
    // The tests above build the event directly; this pins what a consumer
    // actually receives from the navigator.bluetooth surface: requestDevice(),
    // the requestLEScan() listener and the per-device watchAdvertisements()
    // listener.
    const mock = createMockBluetooth();
    try {
      const device = mock.addDevice({
        id: 'unnamed',
        serviceUUIDs: [BLE_UUIDS.services.HEART_RATE]
      });
      const picked = await mock.requestDevice({
        acceptAllDevices: true
      });
      expect(picked.name).toBeNull();
      type AdvEvent = Event & {
        device?: BluetoothDevice;
        name?: string | null;
      };
      const scanSeen: Array<{
        eventName: string | null | undefined;
        deviceName: string | null | undefined;
      }> = [];
      const watchSeen: Array<string | null | undefined> = [];
      mock.addEventListener('advertisementreceived', ((event: Event) => {
        const adv = event as AdvEvent;
        scanSeen.push({
          eventName: adv.name,
          deviceName: adv.device?.name
        });
      }));
      await mock.requestLEScan({
        acceptAllAdvertisements: true
      });
      const btDevice = device.asBluetoothDevice();
      btDevice.addEventListener('advertisementreceived', ((event: Event) => {
        watchSeen.push((event as AdvEvent).name);
      }) as EventListener);
      await btDevice.watchAdvertisements();
      device.emitAdvertisement({
        rssi: -50
      });
      expect(scanSeen).toEqual([{
        eventName: null,
        deviceName: null
      }]);
      expect(watchSeen).toEqual([null]);
    } finally {
      mock.reset();
    }
  });
  test('an unnamed device fails name and namePrefix filters', () => {
    const device = new MockBleDevice({
      id: 'unnamed'
    });
    expect(device.matchesFilter({
      name: 'Polar H10'
    })).toBe(false);
    expect(device.matchesFilter({
      namePrefix: 'Polar'
    })).toBe(false);
  });
});

describe('MockBleDevice empty-string name filters', () => {
  // Web Bluetooth "canonicalizing an LE scan filter": `name` may be the empty
  // string (it then matches only a device whose complete name is exactly ''),
  // but an empty `namePrefix` is a TypeError. Chromium's CanonicalizeFilter
  // (blink/modules/bluetooth/bluetooth.cc) throws exactly this message, from
  // both requestDevice() and requestLEScan().
  const EMPTY_PREFIX = "'namePrefix', if present, must be non-empty.";
  test("name: '' matches only a device named exactly ''", () => {
    expect(new MockBleDevice({
      id: 'empty',
      name: ''
    }).matchesFilter({
      name: ''
    })).toBe(true);
    expect(new MockBleDevice({
      id: 'named',
      name: 'Polar H10'
    }).matchesFilter({
      name: ''
    })).toBe(false);
    expect(new MockBleDevice({
      id: 'unnamed'
    }).matchesFilter({
      name: ''
    })).toBe(false);
  });
  test("requestDevice with name: '' picks the empty-named device, not the first one", async () => {
    const mock = createMockBluetooth({
      devices: [{
        id: 'named',
        name: 'Polar H10'
      }, {
        id: 'unnamed'
      }, {
        id: 'empty',
        name: ''
      }]
    });
    const device = await mock.requestDevice({
      filters: [{
        name: ''
      }]
    });
    expect(device.id).toBe('empty');
  });
  test("requestDevice with name: '' finds nothing when no device is named ''", async () => {
    const mock = createMockBluetooth({
      devices: [{
        id: 'named',
        name: 'Polar H10'
      }, {
        id: 'unnamed'
      }]
    });
    await expect(mock.requestDevice({
      filters: [{
        name: ''
      }]
    })).rejects.toMatchObject({
      name: 'NotFoundError'
    });
  });
  test("matchesFilter rejects namePrefix: '' with a TypeError", () => {
    const device = new MockBleDevice({
      id: 'named',
      name: 'Polar H10'
    });
    expect(() => device.matchesFilter({
      namePrefix: ''
    })).toThrow(TypeError);
    expect(() => device.matchesFilter({
      namePrefix: ''
    })).toThrow(EMPTY_PREFIX);
  });
  test("requestDevice rejects namePrefix: '' with a TypeError, even with no devices registered", async () => {
    const withDevice = createMockBluetooth({
      devices: [{
        id: 'named',
        name: 'Polar H10'
      }]
    });
    const err = await withDevice.requestDevice({
      filters: [{
        namePrefix: ''
      }]
    }).catch((error: unknown) => error);
    expect(err).toBeInstanceOf(TypeError);
    expect((err as Error).message).toBe(EMPTY_PREFIX);

    // Validation runs before matching, so an empty registry still sees the
    // TypeError rather than the NotFoundError of an unmatched filter.
    const empty = createMockBluetooth();
    await expect(empty.requestDevice({
      filters: [{
        namePrefix: ''
      }]
    })).rejects.toThrow(TypeError);

    // Any filter in the list being invalid rejects the whole call.
    await expect(withDevice.requestDevice({
      filters: [{
        name: 'Polar H10'
      }, {
        namePrefix: ''
      }]
    })).rejects.toThrow(EMPTY_PREFIX);
  });
  test("requestLEScan rejects namePrefix: '' with a TypeError and leaves no scan active", async () => {
    const mock = createMockBluetooth({
      devices: [{
        id: 'named',
        name: 'Polar H10'
      }]
    });
    await expect(mock.requestLEScan({
      filters: [{
        namePrefix: ''
      }]
    })).rejects.toThrow(EMPTY_PREFIX);
    // The rejected call must not wedge the mock in "Scan already in progress".
    const scan = await mock.requestLEScan({
      filters: [{
        namePrefix: 'Polar'
      }]
    });
    expect(scan.active).toBe(true);
    scan.stop();
  });
  test("an LE scan with name: '' delivers only the empty-named device's advertisements", async () => {
    const mock = createMockBluetooth({
      devices: [{
        id: 'named',
        name: 'Polar H10'
      }, {
        id: 'empty',
        name: ''
      }]
    });
    const seen: Array<string> = [];
    mock.addEventListener('advertisementreceived', ((event: Event) => {
      const id = (event as Event & {
        device?: BluetoothDevice;
      }).device?.id;
      if (id) {seen.push(id);}
    }));
    const scan = await mock.requestLEScan({
      filters: [{
        name: ''
      }]
    });
    mock.emitAdvertisement('named');
    mock.emitAdvertisement('empty');
    scan.stop();
    expect(seen).toEqual(['empty']);
  });
  test('requestLEScan snapshots its filters, so a mid-scan mutation neither throws nor changes delivery', async () => {
    const mock = createMockBluetooth({
      devices: [{
        id: 'polar',
        name: 'Polar H10',
        serviceUUIDs: ['heart_rate']
      }, {
        id: 'other',
        name: 'Other',
        serviceUUIDs: ['battery_service']
      }]
    });
    const seen: Array<string> = [];
    mock.addEventListener('advertisementreceived', ((event: Event) => {
      const id = (event as Event & {
        device?: BluetoothDevice;
      }).device?.id;
      if (id) {seen.push(id);}
    }));
    const filters: Array<BluetoothLEScanFilter> = [{
      services: ['heart_rate']
    }, {
      namePrefix: 'Polar'
    }];
    const scan = await mock.requestLEScan({
      filters
    });
    // Each of these would either throw from emitAdvertisement() or widen the
    // scan if the mock read the caller's live objects.
    (filters[1] as {
      namePrefix?: string;
    }).namePrefix = '';
    (filters[0].services as Array<BluetoothServiceUUID>).push('battery_service');
    filters.push({
      name: 'Other'
    });
    expect(() => mock.emitAdvertisement('polar')).not.toThrow();
    mock.emitAdvertisement('other');
    scan.stop();
    expect(seen).toEqual(['polar']);
  });
});
