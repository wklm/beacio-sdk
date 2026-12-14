import { bytes, exactLength, integer, percent, requireBoolean } from './bytes';
import type { DevicePacket } from './bytes';

/** Grant the service explicitly. It need not appear in the advertisement. */
export const SWITCHBOT_GATT = Object.freeze({
  service: 'cba20d00-224d-11e6-9fb8-0002a5d5c51b',
  write: 'cba20002-224d-11e6-9fb8-0002a5d5c51b',
  notify: 'cba20003-224d-11e6-9fb8-0002a5d5c51b',
});

type Plug = 'switchbot-plug-mini-us' | 'switchbot-plug-mini-jp';
type Bulb = 'switchbot-color-bulb';
type Blind = 'switchbot-blind-tilt';

export type SwitchBotCommand =
  | { model: Blind; action: 'info' }
  | {
      model: Blind;
      action: 'tilt';
      position: number;
      format: 'individual' | 'unified' | 'unified-slow';
    }
  | { model: Plug | Bulb; action: 'status' }
  | { model: Plug | Bulb; action: 'power'; on: boolean }
  | { model: Bulb; action: 'rgb'; brightness: number; red: number; green: number; blue: number };

export type SwitchBotReply =
  | { kind: 'error'; code: number }
  | { kind: 'tilt-acknowledged' }
  | {
      kind: 'blind';
      position: number;
      battery: number;
      firmwareByte: number;
      calibrated: boolean;
      fault: boolean;
      moving: boolean;
    }
  | { kind: 'plug'; on: boolean }
  | { kind: 'bulb'; on: boolean; brightness: number; red: number; green: number; blue: number };

/**
 * Encode exactly one documented command. Pick the Blind Tilt format from
 * matching firmware documentation. Never try successive movement commands.
 * Identify the load first. Confirm every Plug Mini power change individually.
 */
export function encodeSwitchBotCommand(command: SwitchBotCommand): Uint8Array<ArrayBuffer> {
  const { model, action } = command;
  switch (model) {
    case 'switchbot-blind-tilt':
      if (action === 'info') {
        return new Uint8Array([0x57, 0x02]);
      }
      if (action === 'tilt') {
        const { format, position } = command;
        const tilt = percent(position);
        if (format === 'individual') {
          return new Uint8Array([0x57, 0x0f, 0x45, 0x01, 0x01, 0x01, tilt]);
        }
        if (format === 'unified' || format === 'unified-slow') {
          return new Uint8Array([
            0x57,
            0x0f,
            0x45,
            0x01,
            0x05,
            format === 'unified' ? 0xff : 0x01,
            tilt,
          ]);
        }
      }
      break;
    case 'switchbot-color-bulb':
      if (action === 'status') {
        return new Uint8Array([0x57, 0x0f, 0x48, 0x01]);
      }
      if (action === 'power') {
        return new Uint8Array([0x57, 0x0f, 0x47, 0x01, requireBoolean(command.on) ? 0x01 : 0x02]);
      }
      if (action === 'rgb') {
        return new Uint8Array([
          0x57,
          0x0f,
          0x47,
          0x01,
          0x12,
          percent(command.brightness),
          integer(command.red, 255),
          integer(command.green, 255),
          integer(command.blue, 255),
        ]);
      }
      break;
    case 'switchbot-plug-mini-us':
    case 'switchbot-plug-mini-jp':
      if (action === 'status') {
        return new Uint8Array([0x57, 0x0f, 0x51, 0x01]);
      }
      if (action === 'power') {
        return new Uint8Array([
          0x57,
          0x0f,
          0x50,
          0x01,
          0x01,
          requireBoolean(command.on) ? 0x80 : 0,
        ]);
      }
      break;
  }
  throw new TypeError('Unsupported SwitchBot command, model or firmware format');
}

/** Match a notification to one outstanding command, then read the actual state back. */
export function decodeSwitchBotReply(
  command: SwitchBotCommand,
  packet: DevicePacket,
): SwitchBotReply {
  const frame = bytes(packet);
  if (!frame.length || frame.length > 20) {
    throw new RangeError('Expected a 1–20 byte SwitchBot response');
  }
  if (frame[0] !== 0x01) {
    return { kind: 'error', code: frame[0] };
  }
  switch (command.model) {
    case 'switchbot-blind-tilt':
      if (command.action === 'tilt') {
        exactLength(frame, 1);
        return { kind: 'tilt-acknowledged' };
      }
      if (command.action === 'info') {
        // Only offsets 0 through 6 are needed. An additional timer byte
        // appears in the upstream integration.
        if (frame.length !== 7 && frame.length !== 8) {
          throw new RangeError('Expected a 7 or 8 byte Blind Tilt response');
        }
        return {
          kind: 'blind',
          battery: percent(frame[1]),
          firmwareByte: frame[2],
          fault: Boolean(frame[4] & 8),
          calibrated: Boolean(frame[5] & 4),
          moving: Boolean(frame[5] & 3),
          position: percent(frame[6]),
        };
      }
      break;
    case 'switchbot-color-bulb':
      if (command.action === 'status' || command.action === 'power' || command.action === 'rgb') {
        exactLength(frame, 11);
        return {
          kind: 'bulb',
          on: Boolean(frame[1] & 0x80),
          brightness: percent(frame[2]),
          red: frame[3],
          green: frame[4],
          blue: frame[5],
        };
      }
      break;
    case 'switchbot-plug-mini-us':
    case 'switchbot-plug-mini-jp':
      if (command.action === 'power' || command.action === 'status') {
        exactLength(frame, 2);
        if (frame[1] !== 0x80 && frame[1] !== 0) {
          throw new RangeError('Unknown Plug Mini power state');
        }
        return { kind: 'plug', on: frame[1] === 0x80 };
      }
      break;
  }
  throw new TypeError('Unsupported SwitchBot command or model');
}
