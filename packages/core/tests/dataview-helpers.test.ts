import { describe, expect, it } from 'vitest';
import { readUint8, readUint16LE } from '../src/dataview-helpers';
import { BeacioError } from '../src/errors';

function makeDataView(bytes: Array<number>): DataView {
  return new DataView(new Uint8Array(bytes).buffer);
}

describe('readUint8', () => {
  it('reads value at default offset 0', () => {
    expect(readUint8(makeDataView([42]))).toBe(42);
  });

  it('reads value at explicit offset', () => {
    expect(readUint8(makeDataView([10, 20, 30]), 2)).toBe(30);
  });

  it('reads minimum value 0', () => {
    expect(readUint8(makeDataView([0]))).toBe(0);
  });

  it('reads maximum value 255', () => {
    expect(readUint8(makeDataView([255]))).toBe(255);
  });
});

describe('readUint16LE', () => {
  it('reads little-endian 16-bit value', () => {
    // 0x0100 LE = 256
    expect(readUint16LE(makeDataView([0x00, 0x01]))).toBe(256);
  });

  it('reads at explicit offset', () => {
    expect(readUint16LE(makeDataView([0xFF, 0x34, 0x12]), 1)).toBe(0x12_34);
  });

  it('reads zero', () => {
    expect(readUint16LE(makeDataView([0x00, 0x00]))).toBe(0);
  });

  it('reads maximum value 65535', () => {
    expect(readUint16LE(makeDataView([0xFF, 0xFF]))).toBe(65_535);
  });
});

describe('bounds checking — typed BeacioError, not raw RangeError', () => {
  // A short/torn BLE payload must surface a TYPED domain error so callers can
  // catch it programmatically, NOT leak a raw DataView RangeError ("Offset is
  // outside the bounds of the DataView").

  it('readUint8 throws a typed BeacioError on an empty DataView', () => {
    let thrown: unknown;
    try {
      readUint8(makeDataView([]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BeacioError);
    expect(thrown).not.toBeInstanceOf(RangeError);
    expect((thrown as BeacioError).code).toBe('INVALID_PARAMETER');
  });

  it('readUint16LE throws a typed BeacioError on a 1-byte DataView (truncated uint16)', () => {
    let thrown: unknown;
    try {
      readUint16LE(makeDataView([0x1e]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BeacioError);
    expect((thrown as BeacioError).code).toBe('INVALID_PARAMETER');
    expect((thrown as Error).message).toMatch(/readUint16LE/);
    expect((thrown as Error).message).toMatch(/1-byte DataView/);
  });

  it('throws when an explicit offset runs past the end of the DataView', () => {
    // 2-byte view, but reading a uint16 at offset 1 needs bytes [1,2] -> out of bounds
    let thrown: unknown;
    try {
      readUint16LE(makeDataView([0x01, 0x02]), 1);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BeacioError);
    expect((thrown as BeacioError).code).toBe('INVALID_PARAMETER');
  });

  it('throws on a negative offset', () => {
    expect(() => readUint8(makeDataView([1, 2, 3]), -1)).toThrow(BeacioError);
  });

  it('throws on a non-integer offset', () => {
    expect(() => readUint8(makeDataView([1, 2, 3]), 1.5)).toThrow(BeacioError);
  });

  it('still reads valid in-bounds values at an explicit offset (guard does not break the happy path)', () => {
    expect(readUint16LE(makeDataView([0xff, 0x34, 0x12]), 1)).toBe(0x12_34);
    expect(readUint8(makeDataView([10, 20, 30]), 2)).toBe(30);
  });
});
