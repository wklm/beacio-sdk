/**
 * Ergonomic helpers for reading typed values from `DataView` objects returned
 * by `device.read()` and notification callbacks.
 *
 * BLE characteristics return raw bytes as `DataView`. These helpers eliminate
 * boilerplate for common numeric decodings. All functions default
 * to offset 0 for the common case of reading the first value.
 *
 * @example
 * ```typescript
 * import { readUint8 } from '@beacio/core'
 *
 * const battery = await device.read('battery_service', 'battery_level')
 * const level = readUint8(battery) // 0-100
 * ```
 *
 * @see {@link BeacioDevice.read} for reading characteristic values
 */
import { BeacioError } from './errors';

/**
 * Validate that `size` bytes can be read from `dv` starting at `offset`.
 *
 * BLE peripherals (or a torn notification frame) can deliver a payload that is
 * shorter than the width a decoder expects. A bare `DataView.getX()` would throw
 * a raw `RangeError` ("Offset is outside the bounds of the DataView") in that
 * case, which callers cannot distinguish from a programming bug. This converts
 * that into a typed {@link BeacioError} (`INVALID_PARAMETER`) so it can be
 * caught and handled programmatically.
 *
 * @param reader - Name of the calling reader, for a descriptive message.
 * @param dv - Source DataView.
 * @param offset - Requested byte offset.
 * @param size - Number of bytes the reader will consume.
 * @throws {BeacioError} INVALID_PARAMETER if the offset is invalid or the read
 *   would run past the end of the DataView.
 */
function assertReadable(reader: string, dv: DataView, offset: number, size: number): void {
  if (!Number.isInteger(offset) || offset < 0 || offset + size > dv.byteLength) {
    throw new BeacioError(
      'INVALID_PARAMETER',
      `${reader}: cannot read ${size} byte${size === 1 ? '' : 's'} at offset ${offset} of a ${dv.byteLength}-byte DataView (value too short).`,
    );
  }
}

/**
 * Read an unsigned 8-bit integer from the DataView.
 *
 * @param dv - Source DataView from a characteristic read or notification.
 * @param offset - Byte offset to read from. Defaults to 0.
 * @returns Unsigned integer in range [0, 255].
 * @throws {BeacioError} INVALID_PARAMETER if the DataView is too short for the read.
 */
export function readUint8(dv: DataView, offset = 0): number {
  assertReadable('readUint8', dv, offset, 1);
  return dv.getUint8(offset);
}

/**
 * Read an unsigned 16-bit little-endian integer from the DataView.
 * Little-endian is the standard byte order for most BLE characteristics.
 *
 * @param dv - Source DataView.
 * @param offset - Byte offset to read from. Defaults to 0.
 * @returns Unsigned integer in range [0, 65535].
 * @throws {BeacioError} INVALID_PARAMETER if the DataView is too short for the read.
 */
export function readUint16LE(dv: DataView, offset = 0): number {
  assertReadable('readUint16LE', dv, offset, 2);
  return dv.getUint16(offset, true);
}
