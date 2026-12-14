/** Values from the Web Bluetooth API or local fixtures, including nonzero offsets. */
export type DevicePacket = DataView | Uint8Array;

export function bytes(packet: DevicePacket): Uint8Array {
  // instanceof fails for a genuine notification from another window.
  const tag = Object.prototype.toString.call(packet);
  if (
    !ArrayBuffer.isView(packet) ||
    (tag !== '[object DataView]' && tag !== '[object Uint8Array]')
  ) {
    throw new TypeError('Expected a DataView or Uint8Array');
  }
  return new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength);
}

export function exactLength(frame: Uint8Array, size: number): void {
  if (frame.byteLength !== size) {
    throw new RangeError(`Expected ${size} bytes, got ${frame.byteLength}`);
  }
}

export function integer(value: number, max: number): number {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`Expected an integer between 0 and ${max}`);
  }
  return value;
}

export function percent(value: number): number {
  return integer(value, 100);
}

export function requireBoolean(value: boolean): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError('Expected a boolean power state');
  }
  return value;
}
