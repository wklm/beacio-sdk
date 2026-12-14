import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';
import { HM10SerialProfile } from '../../src/profiles/serial-ffe0';
import type { BeacioDevice, WriteLimits } from '../../src/index';

const FFE0_SERVICE = '0000ffe0-0000-1000-8000-00805f9b34fb';
const FFE1_CHAR = '0000ffe1-0000-1000-8000-00805f9b34fb'; // single bidirectional pipe

// Descriptors / characteristics the profile must NEVER touch directly.
// startNotifications() (via BaseProfile.subscribe) owns CCCD 0x2902 / SCCD 0x2903.
const FORBIDDEN_HANDLES = [
  '0x2902',
  '2902',
  '0x2903',
  '2903',
  '0x2A25',
  '2a25',
  '0x2A02',
  '0x2A03',
];

function makeDataView(bytes: Array<number>): DataView {
  return new DataView(new Uint8Array(bytes).buffer);
}

interface MockDeviceOptions {
  writeLimits?: WriteLimits;
}

function createMockDevice(options: MockDeviceOptions = {}): BeacioDevice {
  const writeLimits: WriteLimits = options.writeLimits ?? {
    withResponse: 512,
    withoutResponse: 512,
    mtu: 247,
  };
  const device = {
    connect: vi.fn(async () => undefined),
    read: vi.fn(async () => makeDataView([])),
    write: vi.fn(async () => undefined),
    writeWithoutResponse: vi.fn(async () => undefined),
    writeFragmented: vi.fn(),
    subscribe: vi.fn().mockReturnValue(vi.fn()),
    getWriteLimits: vi.fn(async () => writeLimits),
    getMtu: vi.fn(async () => writeLimits.mtu),
  };
  return device as unknown as BeacioDevice;
}

function collectHandleCalls(device: BeacioDevice): Array<[string, string]> {
  const calls: Array<[string, string]> = [];
  for (const fn of [device.write, device.writeWithoutResponse, device.writeFragmented, device.subscribe]) {
    for (const call of (fn as Mock).mock.calls) {
      calls.push([call[0] as string, call[1] as string]);
    }
  }
  return calls;
}

describe('HM10SerialProfile', () => {
  describe('connect', () => {
    it('delegates connect to device', async () => {
      const device = createMockDevice();
      const hm10 = new HM10SerialProfile(device);
      await hm10.connect();
      expect(device.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe('onReceive', () => {
    it('subscribes to the FFE1 characteristic via device.subscribe', () => {
      const device = createMockDevice();
      const hm10 = new HM10SerialProfile(device);
      hm10.onReceive(vi.fn());
      expect(device.subscribe).toHaveBeenCalledWith(
        FFE0_SERVICE,
        FFE1_CHAR,
        expect.any(Function),
      );
    });

    it('forwards the golden notification DataView to the consumer callback', () => {
      const device = createMockDevice();
      const hm10 = new HM10SerialProfile(device);
      const received: Array<DataView> = [];
      hm10.onReceive((chunk: DataView) => received.push(chunk));

      const registeredCb = (device.subscribe as Mock).mock.calls[0][2] as (
        dv: DataView,
      ) => void;
      const golden = makeDataView([0x4f, 0x4b]); // "OK"
      registeredCb(golden);

      expect(received).toHaveLength(1);
      expect(received[0]).toBe(golden);
      expect(received[0].getUint8(0)).toBe(0x4f);
      expect(received[0].getUint8(1)).toBe(0x4b);
    });

    it('NEVER writes a CCCD/SCCD descriptor to enable notifications', () => {
      const device = createMockDevice();
      const hm10 = new HM10SerialProfile(device);
      hm10.onReceive(vi.fn());
      expect(device.write).not.toHaveBeenCalled();
      expect(device.writeWithoutResponse).not.toHaveBeenCalled();
    });
  });

  describe('send', () => {
    it('awaits writeFragmented on the SAME FFE1 handle used for notify, without-response, with the caller view as-is', async () => {
      const device = createMockDevice();
      let release: () => void = () => undefined;
      (device.writeFragmented as Mock).mockImplementation(
        () => new Promise<void>((resolve) => { release = () => resolve(); }),
      );
      const hm10 = new HM10SerialProfile(device);
      const view = new Uint8Array(new ArrayBuffer(64), 2, 50); // a window wider than one 20-byte default chunk
      let settled = false;
      const sending = hm10.send(view).then(() => { settled = true; });
      for (let turn = 0; turn < 10; turn += 1) {await Promise.resolve();}

      expect(settled).toBe(false);
      expect(device.writeFragmented).toHaveBeenCalledTimes(1);
      expect(device.writeFragmented).toHaveBeenCalledWith(
        FFE0_SERVICE,
        FFE1_CHAR,
        view,
        expect.objectContaining({ mode: 'without-response' }),
      );
      expect((device.writeFragmented as Mock).mock.calls[0][2]).toBe(view);
      expect(device.write).not.toHaveBeenCalled();

      release();
      await sending;
      expect(settled).toBe(true);
    });

    it('forwards a raw ArrayBuffer payload to writeFragmented as-is', async () => {
      const device = createMockDevice();
      const hm10 = new HM10SerialProfile(device);
      const buffer = new ArrayBuffer(50); // wider than one 20-byte default chunk
      await hm10.send(buffer);
      expect(device.writeFragmented).toHaveBeenCalledTimes(1);
      const forwarded = (device.writeFragmented as Mock).mock.calls[0][2];
      // toBeInstanceOf first: Vitest 30's failing toBe throws a TypeError, not a diff, when either side is an ArrayBuffer.
      expect(forwarded).toBeInstanceOf(ArrayBuffer);
      expect(forwarded).toBe(buffer);
    });

    it('uses the same characteristic for both send and receive (single bidirectional pipe)', async () => {
      const device = createMockDevice({
        writeLimits: { withResponse: null, withoutResponse: 20, mtu: 23 },
      });
      const hm10 = new HM10SerialProfile(device);
      hm10.onReceive(vi.fn());
      await hm10.send(new Uint8Array([7]));

      const subscribeChar = (device.subscribe as Mock).mock.calls[0][1];
      const writeChar = (device.writeFragmented as Mock).mock.calls[0][1];
      expect(subscribeChar).toBe(FFE1_CHAR);
      expect(writeChar).toBe(FFE1_CHAR);
      expect(writeChar).toBe(subscribeChar);
    });
  });

  describe('W3C blocklist invariant', () => {
    it('never passes a forbidden descriptor/characteristic handle to any write or subscribe', async () => {
      const device = createMockDevice({
        writeLimits: { withResponse: null, withoutResponse: 20, mtu: 23 },
      });
      const hm10 = new HM10SerialProfile(device);
      hm10.onReceive(vi.fn());
      await hm10.send(new Uint8Array(40));

      const handles = collectHandleCalls(device).flat();
      for (const forbidden of FORBIDDEN_HANDLES) {
        expect(handles).not.toContain(forbidden);
      }
    });

    it('only ever touches the FFE0 service UUID', async () => {
      const device = createMockDevice({
        writeLimits: { withResponse: null, withoutResponse: 20, mtu: 23 },
      });
      const hm10 = new HM10SerialProfile(device);
      hm10.onReceive(vi.fn());
      await hm10.send(new Uint8Array(40));

      for (const [service] of collectHandleCalls(device)) {
        expect(service).toBe(FFE0_SERVICE);
      }
    });
  });

  describe('stop / unsubscribe lifecycle', () => {
    it('invokes the registered unsubscribe exactly once on stop()', () => {
      const unsub = vi.fn();
      const device = {
        ...createMockDevice(),
        subscribe: vi.fn().mockReturnValue(unsub),
      } as unknown as BeacioDevice;
      const hm10 = new HM10SerialProfile(device);
      hm10.onReceive(vi.fn());
      hm10.stop();
      expect(unsub).toHaveBeenCalledTimes(1);
    });

    it('unsubscribe() returned by onReceive invokes the underlying unsubscribe once', () => {
      const unsub = vi.fn();
      const device = {
        ...createMockDevice(),
        subscribe: vi.fn().mockReturnValue(unsub),
      } as unknown as BeacioDevice;
      const hm10 = new HM10SerialProfile(device);
      const off = hm10.onReceive(vi.fn());
      off();
      expect(unsub).toHaveBeenCalledTimes(1);
    });
  });
});
