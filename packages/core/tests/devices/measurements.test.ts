// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeDeviceReading } from '../../src/devices';

const frame = (...values: Array<number>) => new Uint8Array(values);

describe('documented characteristic formats', () => {
  it('uses the existing Heart Rate profile with stricter frame boundaries', () => {
    expect(decodeDeviceReading('heart-rate', frame(0, 72))).toEqual({
      kind: 'heart-rate',
      bpm: 72,
      contact: null,
      energyExpended: null,
      rrIntervals: [],
    });
    const data = frame(0xff, 0x1f, 0x2c, 1, 0x34, 0x12, 0, 4, 0, 2, 0xff);
    const reading = decodeDeviceReading('heart-rate', new DataView(data.buffer, 1, 9));
    expect(reading.bpm).toBe(300);
    expect(reading.contact).toBe(true);
    expect(reading.energyExpended).toBe(0x12_34);
    expect(reading.rrIntervals).toEqual([1, 0.5]);
    for (const packet of [
      frame(),
      frame(1, 0x2c),
      frame(8, 70, 1),
      frame(16, 70),
      frame(16, 70, 0, 2, 0),
      frame(0, 70, 1),
      frame(0x20, 72),
    ]) {
      expect(() => decodeDeviceReading('heart-rate', packet)).toThrow(RangeError);
    }
  });

  it('checks one-byte Battery Level values including both endpoints', () => {
    for (const value of [0, 87, 100]) {
      expect(decodeDeviceReading('battery', frame(value)).percent).toBe(value);
    }
    for (const packet of [frame(), frame(0, 1), frame(101), frame(255)]) {
      expect(() => decodeDeviceReading('battery', packet)).toThrow(RangeError);
    }
  });

  it('uses flags and little-endian event counters without estimating speed', () => {
    const wheel = [0x78, 0x56, 0x34, 0x12, 0xff, 0xff];
    const crank = [0x34, 0x12, 0, 4];
    const kind = 'cycling-speed-and-cadence';
    const wheelSample = { revolutions: 0x12_34_56_78, eventTicks: 65_535 };
    const crankSample = { revolutions: 0x12_34, eventTicks: 1024 };
    expect(decodeDeviceReading(kind, frame(1, ...wheel))).toEqual({
      kind,
      wheel: wheelSample,
      crank: null,
    });
    expect(decodeDeviceReading(kind, frame(2, ...crank))).toEqual({
      kind,
      wheel: null,
      crank: crankSample,
    });
    expect(decodeDeviceReading(kind, frame(3, ...wheel, ...crank))).toEqual({
      kind,
      wheel: wheelSample,
      crank: crankSample,
    });
    for (const value of [
      frame(),
      frame(1, ...crank),
      frame(3, ...wheel),
      frame(3, ...wheel, ...crank, 0),
      frame(4),
      frame(0x82, ...crank),
    ]) {
      expect(() => decodeDeviceReading(kind, value)).toThrow(RangeError);
    }
  });

  it('preserves unknown environmental values and rejects prohibited ranges', () => {
    expect(decodeDeviceReading('temperature', frame(0x2e, 0xfb)).celsius).toBe(-12.34);
    expect(decodeDeviceReading('temperature', frame(0, 0x80)).celsius).toBeNull();
    expect(decodeDeviceReading('temperature', frame(0xff, 0x7f)).celsius).toBe(327.67);
    expect(decodeDeviceReading('temperature', frame(0x4d, 0x95)).celsius).toBe(-273.15);
    expect(decodeDeviceReading('humidity', frame(0x88, 0x13)).percent).toBe(50);
    expect(decodeDeviceReading('humidity', frame(0xff, 0xff)).percent).toBeNull();
    expect(decodeDeviceReading('humidity', frame(0x10, 0x27)).percent).toBe(100);
    expect(() => decodeDeviceReading('temperature', frame(0x4c, 0x95))).toThrow(RangeError);
    expect(() => decodeDeviceReading('humidity', frame(0x11, 0x27))).toThrow(RangeError);
    for (const kind of ['temperature', 'humidity'] as const) {
      for (const value of [frame(1), frame(1, 2, 3)]) {
        expect(() => decodeDeviceReading(kind, value)).toThrow(RangeError);
      }
    }
  });

  it('keeps UART opaque, detached from subsequent reuse of a notification buffer', () => {
    const data = frame(1, 0, 0x0a, 0xff, 2);
    const reading = decodeDeviceReading('nordic-uart', data.subarray(1, 4));
    data.fill(0);
    expect([...reading.bytes]).toEqual([0, 0x0a, 0xff]);
    // @ts-expect-error Raw string commands are not UART notification bytes.
    expect(() => decodeDeviceReading('nordic-uart', 'power on')).toThrow(TypeError);
    // @ts-expect-error Unknown characteristic data must not invoke a fallback parser.
    expect(() => decodeDeviceReading('unknown', frame(1))).toThrow(TypeError);
  });
});
