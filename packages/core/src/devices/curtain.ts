import { bytes, exactLength, percent } from './bytes';
import type { DevicePacket } from './bytes';

export type CurtainModel = 'switchbot-curtain' | 'switchbot-curtain-3';
type Motion = 'idle' | 'opening' | 'closing';

interface CurtainInfo {
  readonly kind: 'info';
  readonly battery: number;
  /** Raw byte. No firmware allowlist can be inferred from this number. */
  readonly firmwareByte: number;
  readonly chainLength: number;
  readonly reversed: boolean;
  readonly fault: boolean;
  readonly calibrated: boolean;
  readonly motion: Motion;
  readonly position: number;
}

/** An acknowledgement describes the current position. It never proves completion. */
interface CurtainAcknowledgement {
  readonly kind: 'position';
  readonly position: number;
  readonly secondPosition: number;
}

interface CurtainStatus {
  readonly kind: 'status';
  readonly motion: Motion;
  readonly delayed: boolean;
  readonly chainLength: number;
  readonly position: number;
  readonly battery: number;
  readonly secondPosition: number | null;
  readonly secondBattery: number | null;
}

const errors = {
  0x02: 'failed',
  0x03: 'busy',
  0x04: 'incompatible',
  0x05: 'unsupported',
  0x06: 'low-power',
  0x0d: 'wrong-mode',
  0x0e: 'disconnected',
} as const;

interface CurtainError {
  readonly kind: 'error';
  readonly code: number;
  readonly reason: (typeof errors)[keyof typeof errors] | 'unknown';
}

export type CurtainReply = CurtainInfo | CurtainAcknowledgement | CurtainStatus | CurtainError;
type Request = Exclude<CurtainReply['kind'], 'error'>;

/** Read-only queries still use the command characteristic. Subscribe before sending. */
export function encodeCurtainQuery(query: 'info' | 'status'): Uint8Array<ArrayBuffer> {
  switch (query) {
    case 'info':
      return new Uint8Array([0x57, 0x02]);
    case 'status':
      return new Uint8Array([0x57, 0x0f, 0x46, 0x81, 0x01]);
    default:
      throw new TypeError('Unknown curtain query');
  }
}

/**
 * Encode a unified movement of the entire device chain, in percent closed.
 * Verify the model, firmware, calibration, direction and every affected device.
 * Confirm the permitted movements for this connection before sending.
 */
export function encodeCurtainPosition<T extends CurtainModel>(
  model: T,
  position: number,
  speed?: T extends 'switchbot-curtain-3' ? 'high' | 'low' : never,
): Uint8Array<ArrayBuffer> {
  let mode: number;
  if (model === 'switchbot-curtain' && speed === undefined) {
    mode = 0xff;
  } else if (
    model === 'switchbot-curtain-3' &&
    (speed === undefined || speed === 'high' || speed === 'low')
  ) {
    mode = speed === 'low' ? 0x01 : 0x00;
  } else {
    throw new TypeError('Unknown curtain model or unsupported speed');
  }
  return new Uint8Array([0x57, 0x0f, 0x45, 0x01, 0x05, mode, percent(position)]);
}

function motion(value: number): Motion {
  switch (value) {
    case 0:
      return 'idle';
    case 1:
      return 'opening';
    case 2:
      return 'closing';
    default:
      throw new RangeError('Unrecognized curtain motion');
  }
}

function chainLength(value: number): number {
  if (value !== 1 && value !== 2) {
    throw new RangeError('Expected one or two curtains');
  }
  return value;
}

/**
 * Decode the notification for one outstanding request. Both readbacks have
 * the same length and no request ID. Serialize them, and reconnect on a lost
 * response. Recheck status after an action. Never replay a movement on error.
 */
export function decodeCurtainReply<T extends Request>(
  request: T,
  packet: DevicePacket,
): Extract<CurtainReply, { kind: T | 'error' }>;
export function decodeCurtainReply(request: Request, packet: DevicePacket): CurtainReply {
  if (request !== 'info' && request !== 'status' && request !== 'position') {
    throw new TypeError('Unknown curtain request');
  }
  const value = bytes(packet);
  if (!value.length || value.length > 20) {
    throw new RangeError('Expected a 1–20 byte curtain response');
  }
  const code = value[0];
  if (code !== 0x01) {
    return { kind: 'error', code, reason: errors[code as keyof typeof errors] ?? 'unknown' };
  }

  if (request === 'position') {
    exactLength(value, 3);
    return { kind: 'position', position: percent(value[1]), secondPosition: percent(value[2]) };
  }
  exactLength(value, 8);
  const count = chainLength(value[3]);
  if (request === 'info') {
    // A vendor integration treats bit 6 as movement. Never present an
    // unrecognized state as stationary based on the low bits alone.
    if (value[5] & 0x40) {
      throw new RangeError('Unrecognized curtain movement flag');
    }
    return {
      kind: 'info',
      battery: percent(value[1]),
      firmwareByte: value[2],
      chainLength: count,
      reversed: Boolean(value[4] & 0x80),
      fault: Boolean(value[4] & 0x08),
      calibrated: Boolean(value[5] & 0x04),
      motion: motion(value[5] & 3),
      position: percent(value[6]),
    };
  }
  return {
    kind: 'status',
    motion: motion((value[1] >> 4) & 3),
    delayed: Boolean(value[1] & 0x40),
    chainLength: count,
    position: percent(value[4] & 0x7f),
    battery: percent(value[5] & 0x7f),
    secondPosition: count === 2 ? percent(value[6] & 0x7f) : null,
    secondBattery: count === 2 ? percent(value[7] & 0x7f) : null,
  };
}
