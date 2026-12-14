import { parseHeartRate } from '../profiles/heart-rate';
import type { HeartRateData } from '../profiles/heart-rate';
import { bytes, exactLength, percent } from './bytes';
import type { DevicePacket } from './bytes';

interface RevolutionSample {
  readonly revolutions: number;
  /** A 16-bit event clock in 1/1024 s ticks, wrapping every 64 seconds. */
  readonly eventTicks: number;
}

export type DeviceReading =
  | ({ kind: 'heart-rate' } & HeartRateData)
  | { kind: 'battery'; percent: number }
  | {
      kind: 'cycling-speed-and-cadence';
      wheel: RevolutionSample | null;
      crank: RevolutionSample | null;
    }
  | { kind: 'temperature'; celsius: number | null }
  | { kind: 'humidity'; percent: number | null }
  | { kind: 'nordic-uart'; bytes: Uint8Array<ArrayBuffer> };

function heartRate(value: DataView): HeartRateData {
  // The profile parser is lenient about a trailing half interval. For a
  // measurement record the whole notification must match its flags.
  const flags = value.getUint8(0);
  const fixed = 1 + (flags & 1 ? 2 : 1) + (flags & 8 ? 2 : 0);
  const remaining = value.byteLength - fixed;
  if (flags & 0xe0 || (flags & 0x10 ? remaining < 2 || remaining % 2 !== 0 : remaining !== 0)) {
    throw new RangeError('Heart Rate Measurement length or flags are invalid');
  }
  return parseHeartRate(value);
}

/**
 * Decode a complete notification or read using the characteristic's format.
 * Nordic UART transports arbitrary bytes. Interpret each chunk with the
 * application's protocol. Do not treat chunk boundaries as message boundaries.
 */
export function decodeDeviceReading<T extends DeviceReading['kind']>(
  kind: T,
  packet: DevicePacket,
): Extract<DeviceReading, { kind: T }>;
export function decodeDeviceReading(
  kind: DeviceReading['kind'],
  packet: DevicePacket,
): DeviceReading {
  const frame = bytes(packet);
  const value = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  switch (kind) {
    case 'heart-rate':
      return { kind, ...heartRate(value) };
    case 'battery':
      exactLength(frame, 1);
      return { kind, percent: percent(frame[0]) };
    case 'cycling-speed-and-cadence': {
      const flags = value.getUint8(0);
      if (flags & 0xfc) {
        throw new RangeError('Reserved CSC flags set');
      }
      const crankStart = flags & 1 ? 7 : 1;
      exactLength(frame, crankStart + (flags & 2 ? 4 : 0));
      return {
        kind,
        wheel:
          flags & 1
            ? {
                revolutions: value.getUint32(1, true),
                eventTicks: value.getUint16(5, true),
              }
            : null,
        crank:
          flags & 2
            ? {
                revolutions: value.getUint16(crankStart, true),
                eventTicks: value.getUint16(crankStart + 2, true),
              }
            : null,
      };
    }
    case 'temperature': {
      exactLength(frame, 2);
      const hundredths = value.getInt16(0, true);
      if (hundredths === -32_768) {
        return { kind, celsius: null };
      }
      if (hundredths < -27_315) {
        throw new RangeError('Invalid temperature');
      }
      return { kind, celsius: hundredths / 100 };
    }
    case 'humidity': {
      exactLength(frame, 2);
      const hundredths = value.getUint16(0, true);
      return { kind, percent: hundredths === 0xff_ff ? null : percentHundredths(hundredths) };
    }
    case 'nordic-uart':
      return { kind, bytes: frame.slice() };
    default:
      throw new TypeError('Unknown measurement');
  }
}

function percentHundredths(value: number): number {
  if (value > 10_000) {
    throw new RangeError('Invalid relative humidity');
  }
  return value / 100;
}
