import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';
import { NordicUARTProfile } from '../../src/profiles/nordic-uart';
import type { BeacioDevice, WriteLimits } from '../../src/index';

const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // host -> device (write)
const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // device -> host (notify)

// Descriptors / characteristics the profile must NEVER touch directly.
// The native layer owns notification enablement (startNotifications covers
// both CCCD 0x2902 notify and SCCD 0x2903 indicate). A W3C-pure profile
// must never write these handles itself.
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

/** Collect every (service, characteristic) pair passed to any write/subscribe call. */
function collectHandleCalls(device: BeacioDevice): Array<[string, string]> {
  const calls: Array<[string, string]> = [];
  for (const fn of [device.write, device.writeWithoutResponse, device.writeFragmented, device.subscribe]) {
    for (const call of (fn as Mock).mock.calls) {
      calls.push([call[0] as string, call[1] as string]);
    }
  }
  return calls;
}

describe('NordicUARTProfile', () => {
  describe('connect', () => {
    it('delegates connect to device', async () => {
      const device = createMockDevice();
      const nus = new NordicUARTProfile(device);
      await nus.connect();
      expect(device.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe('onReceive', () => {
    it('subscribes to the TX (0x...0003 notify) characteristic via device.subscribe', () => {
      const device = createMockDevice();
      const nus = new NordicUARTProfile(device);
      nus.onReceive(vi.fn());
      expect(device.subscribe).toHaveBeenCalledWith(
        NUS_SERVICE,
        NUS_TX,
        expect.any(Function),
      );
    });

    it('subscribes to TX, NOT the RX write characteristic (no swap)', () => {
      const device = createMockDevice();
      const nus = new NordicUARTProfile(device);
      nus.onReceive(vi.fn());
      const [, characteristic] = (device.subscribe as Mock).mock.calls[0];
      expect(characteristic).toBe(NUS_TX);
      expect(characteristic).not.toBe(NUS_RX);
    });

    it('forwards the golden notification DataView to the consumer callback', () => {
      const device = createMockDevice();
      const nus = new NordicUARTProfile(device);
      const received: Array<DataView> = [];
      nus.onReceive((chunk: DataView) => received.push(chunk));

      const registeredCb = (device.subscribe as Mock).mock.calls[0][2] as (
        dv: DataView,
      ) => void;
      const golden = makeDataView([0x68, 0x69]); // "hi"
      registeredCb(golden);

      expect(received).toHaveLength(1);
      expect(received[0]).toBe(golden);
      expect(received[0].getUint8(0)).toBe(0x68);
      expect(received[0].getUint8(1)).toBe(0x69);
    });

    it('NEVER writes a CCCD/SCCD descriptor to enable notifications', () => {
      const device = createMockDevice();
      const nus = new NordicUARTProfile(device);
      nus.onReceive(vi.fn());
      // Enabling notifications must go through device.subscribe ONLY.
      expect(device.write).not.toHaveBeenCalled();
      expect(device.writeWithoutResponse).not.toHaveBeenCalled();
    });
  });

  describe('send', () => {
    it('awaits writeFragmented on the RX (0x...0002 write) characteristic, without-response, with the caller view as-is', async () => {
      const device = createMockDevice();
      let release: () => void = () => undefined;
      (device.writeFragmented as Mock).mockImplementation(
        () => new Promise<void>((resolve) => { release = () => resolve(); }),
      );
      const nus = new NordicUARTProfile(device);
      const view = new Uint8Array(new ArrayBuffer(64), 2, 50); // a window wider than one 20-byte default chunk
      let settled = false;
      const sending = nus.send(view).then(() => { settled = true; });
      for (let turn = 0; turn < 10; turn += 1) {await Promise.resolve();}

      expect(settled).toBe(false);
      expect(device.writeFragmented).toHaveBeenCalledTimes(1);
      expect(device.writeFragmented).toHaveBeenCalledWith(
        NUS_SERVICE,
        NUS_RX,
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
      const nus = new NordicUARTProfile(device);
      const buffer = new ArrayBuffer(50); // wider than one 20-byte default chunk
      await nus.send(buffer);
      expect(device.writeFragmented).toHaveBeenCalledTimes(1);
      const forwarded = (device.writeFragmented as Mock).mock.calls[0][2];
      // toBeInstanceOf first: Vitest 30's failing toBe throws a TypeError, not a diff, when either side is an ArrayBuffer.
      expect(forwarded).toBeInstanceOf(ArrayBuffer);
      expect(forwarded).toBe(buffer);
    });
  });

  describe('W3C blocklist invariant', () => {
    it('never passes a forbidden descriptor/characteristic handle to any write or subscribe', async () => {
      const device = createMockDevice({
        writeLimits: { withResponse: null, withoutResponse: 20, mtu: 23 },
      });
      const nus = new NordicUARTProfile(device);
      nus.onReceive(vi.fn());
      await nus.send(new Uint8Array(40));

      const handles = collectHandleCalls(device).flat();
      for (const forbidden of FORBIDDEN_HANDLES) {
        expect(handles).not.toContain(forbidden);
      }
    });

    it('only ever touches the NUS service UUID', async () => {
      const device = createMockDevice({
        writeLimits: { withResponse: null, withoutResponse: 20, mtu: 23 },
      });
      const nus = new NordicUARTProfile(device);
      nus.onReceive(vi.fn());
      await nus.send(new Uint8Array(40));

      for (const [service] of collectHandleCalls(device)) {
        expect(service).toBe(NUS_SERVICE);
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
      const nus = new NordicUARTProfile(device);
      nus.onReceive(vi.fn());
      nus.stop();
      expect(unsub).toHaveBeenCalledTimes(1);
    });

    it('unsubscribe() returned by onReceive invokes the underlying unsubscribe once', () => {
      const unsub = vi.fn();
      const device = {
        ...createMockDevice(),
        subscribe: vi.fn().mockReturnValue(unsub),
      } as unknown as BeacioDevice;
      const nus = new NordicUARTProfile(device);
      const off = nus.onReceive(vi.fn());
      off();
      expect(unsub).toHaveBeenCalledTimes(1);
    });
  });
});
