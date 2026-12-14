// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeSwitchBotReply, encodeSwitchBotCommand } from '../../src/devices';
import type { SwitchBotCommand } from '../../src/devices';

const blind = 'switchbot-blind-tilt';
const bulb = 'switchbot-color-bulb';

function hex(command: SwitchBotCommand) {
  return Buffer.from(encodeSwitchBotCommand(command)).toString('hex');
}

describe('other documented SwitchBot commands', () => {
  it('encodes only the requested blind format and reports movement separately', () => {
    const info = { model: blind, action: 'info' } as const;
    expect(hex(info)).toBe('5702');
    expect(decodeSwitchBotReply(info, Buffer.from('01502a01080e32', 'hex'))).toEqual({
      kind: 'blind',
      battery: 80,
      firmwareByte: 42,
      calibrated: true,
      fault: true,
      moving: true,
      position: 50,
    });
    const tilt = { model: blind, action: 'tilt', format: 'individual', position: 50 } as const;
    expect(hex(tilt)).toBe('570f4501010132');
    expect(hex({ ...tilt, format: 'unified', position: 0 })).toBe('570f450105ff00');
    expect(hex({ ...tilt, format: 'unified-slow', position: 100 })).toBe('570f4501050164');
    expect(decodeSwitchBotReply(tilt, Uint8Array.of(1))).toEqual({ kind: 'tilt-acknowledged' });
    for (const other of ['01502a0100043200', '0180', '010000']) {
      expect(() => decodeSwitchBotReply(tilt, Buffer.from(other, 'hex'))).toThrow(RangeError);
    }
    expect(() => decodeSwitchBotReply(info, Uint8Array.of(1))).toThrow(RangeError);
    expect(() => decodeSwitchBotReply(info, Buffer.from('01012a010004ff', 'hex'))).toThrow(
      RangeError,
    );
    expect(() => hex({ ...tilt, position: 102 })).toThrow(RangeError);
    // @ts-expect-error Firmware-dependent tilt format cannot be guessed.
    expect(() => hex({ model: blind, action: 'tilt', position: 50 })).toThrow(TypeError);
  });

  it('matches vendor power, RGB and readback vectors for Color Bulb', () => {
    const status = { model: bulb, action: 'status' } as const;
    const power = { model: bulb, action: 'power', on: true } as const;
    const rgb = {
      model: bulb,
      action: 'rgb',
      brightness: 50,
      red: 0,
      green: 0,
      blue: 255,
    } as const;
    expect(hex(status)).toBe('570f4801');
    expect(hex(power)).toBe('570f470101');
    expect(hex({ ...power, on: false })).toBe('570f470102');
    expect(hex(rgb)).toBe('570f470112320000ff');
    expect(decodeSwitchBotReply(status, Buffer.from('0180200000ff0000ffff02', 'hex'))).toEqual({
      kind: 'bulb',
      on: true,
      brightness: 32,
      red: 0,
      green: 0,
      blue: 255,
    });
    expect(decodeSwitchBotReply(power, Buffer.from('010032ff00000000ffff02', 'hex'))).toMatchObject(
      {
        kind: 'bulb',
        on: false,
        red: 255,
      },
    );
    expect(() => decodeSwitchBotReply(status, Buffer.from('0180', 'hex'))).toThrow(RangeError);
    expect(() =>
      decodeSwitchBotReply(status, Buffer.from('0180ff0000ff0000ffff02', 'hex')),
    ).toThrow(RangeError);
    for (const invalid of [
      { red: -1 },
      { green: 0.1 },
      { blue: 256 },
      { brightness: 101 },
      { brightness: Number.NaN },
    ]) {
      expect(() => hex({ ...rgb, ...invalid })).toThrow(RangeError);
    }
  });

  it('keeps Plug Mini US and JP variants explicit, with no toggle or region fallback', () => {
    for (const model of ['switchbot-plug-mini-us', 'switchbot-plug-mini-jp'] as const) {
      const status = { model, action: 'status' } as const;
      expect(hex(status)).toBe('570f5101');
      expect(hex({ model, action: 'power', on: true })).toBe('570f50010180');
      expect(hex({ model, action: 'power', on: false })).toBe('570f50010100');
      expect(decodeSwitchBotReply(status, Uint8Array.of(1, 0x80))).toEqual({
        kind: 'plug',
        on: true,
      });
      expect(decodeSwitchBotReply(status, Uint8Array.of(1, 0))).toEqual({
        kind: 'plug',
        on: false,
      });
      expect(() => decodeSwitchBotReply(status, Uint8Array.of(1, 1))).toThrow(RangeError);
      expect(() => decodeSwitchBotReply(status, Uint8Array.of(1))).toThrow(RangeError);
      // @ts-expect-error A string could accidentally power a device on.
      expect(() => hex({ model, action: 'power', on: 'false' })).toThrow(TypeError);
      // @ts-expect-error Only explicit states are supported.
      expect(() => hex({ model, action: 'toggle' })).toThrow(TypeError);
    }
    // @ts-expect-error A different region is a different model.
    expect(() => hex({ model: 'switchbot-plug-mini-eu', action: 'power', on: true })).toThrow(
      TypeError,
    );
  });

  it('never interprets a non-success status as power or movement', () => {
    const info = { model: blind, action: 'info' } as const;
    for (const code of [0, 2, 3, 6, 14, 255]) {
      expect(decodeSwitchBotReply(info, Uint8Array.of(code))).toEqual({ kind: 'error', code });
    }
    expect(() => decodeSwitchBotReply(info, new Uint8Array())).toThrow(RangeError);
    expect(() => decodeSwitchBotReply(info, new Uint8Array(21))).toThrow(RangeError);
  });
});
