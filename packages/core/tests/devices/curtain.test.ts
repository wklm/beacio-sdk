// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  SWITCHBOT_GATT,
  decodeCurtainReply,
  encodeCurtainPosition,
  encodeCurtainQuery,
} from '../../src/devices';

const original = 'switchbot-curtain';
const third = 'switchbot-curtain-3';

describe('SwitchBot Curtain GATT vectors', () => {
  it('checks the service and the actual write and notification roles', () => {
    expect(SWITCHBOT_GATT).toEqual({
      service: 'cba20d00-224d-11e6-9fb8-0002a5d5c51b',
      write: 'cba20002-224d-11e6-9fb8-0002a5d5c51b',
      notify: 'cba20003-224d-11e6-9fb8-0002a5d5c51b',
    });
  });

  it('reads info and status with separate queries and fresh writable buffers', () => {
    const info = encodeCurtainQuery('info');
    expect([...info]).toEqual([0x57, 0x02]);
    info.fill(0);
    expect([...encodeCurtainQuery('info')]).toEqual([0x57, 0x02]);
    expect([...encodeCurtainQuery('status')]).toEqual([0x57, 0x0f, 0x46, 0x81, 0x01]);
    // @ts-expect-error Use a documented query, never supply arbitrary opcodes.
    expect(() => encodeCurtainQuery('custom')).toThrow(TypeError);
  });

  it.each([0, 50, 100])(
    'encodes %i percent closed only in the selected model format',
    (position) => {
      const prefix = [0x57, 0x0f, 0x45, 0x01, 0x05];
      expect([...encodeCurtainPosition(original, position)]).toEqual([...prefix, 0xff, position]);
      expect([...encodeCurtainPosition(third, position)]).toEqual([...prefix, 0, position]);
      expect([...encodeCurtainPosition(third, position, 'high')]).toEqual([...prefix, 0, position]);
      expect([...encodeCurtainPosition(third, position, 'low')]).toEqual([...prefix, 1, position]);
    },
  );

  it('rejects invalid movement requests before integer coercion', () => {
    for (const invalid of [-1, 0.1, 101, 256, Infinity, Number.NaN]) {
      expect(() => encodeCurtainPosition(original, invalid)).toThrow(RangeError);
      expect(() => encodeCurtainPosition(third, invalid, 'high')).toThrow(RangeError);
    }
    // @ts-expect-error Original Curtain has a fixed format and no speed selection.
    expect(() => encodeCurtainPosition(original, 50, 'low')).toThrow(TypeError);
    // @ts-expect-error Unknown model names cannot choose a frame.
    expect(() => encodeCurtainPosition('curtain', 50)).toThrow(TypeError);
    // @ts-expect-error Invalid speeds also fail when called by untyped JavaScript.
    expect(() => encodeCurtainPosition(third, 50, 'fast')).toThrow(TypeError);
    // @ts-expect-error Strings must not be coerced into motor positions.
    expect(() => encodeCurtainPosition(third, '50')).toThrow(RangeError);
  });

  it('parses both vendor info examples, including a nonzero offset', () => {
    const first = Uint8Array.from([0xaa, 1, 0x4e, 0x21, 1, 0x70, 4, 0x64, 0, 0xbb]);
    expect(decodeCurtainReply('info', new DataView(first.buffer, 1, 8))).toEqual({
      kind: 'info',
      battery: 78,
      firmwareByte: 33,
      chainLength: 1,
      reversed: false,
      fault: false,
      calibrated: true,
      motion: 'idle',
      position: 100,
    });
    expect(decodeCurtainReply('info', Buffer.from('015d0901f00c0000', 'hex'))).toEqual({
      kind: 'info',
      battery: 93,
      firmwareByte: 9,
      chainLength: 1,
      reversed: true,
      fault: false,
      calibrated: true,
      motion: 'idle',
      position: 0,
    });
    expect(decodeCurtainReply('info', Buffer.from('014e210108010500', 'hex'))).toMatchObject({
      calibrated: false,
      fault: true,
      motion: 'opening',
    });
  });

  it('keeps command acknowledgement distinct from measured position', () => {
    expect(decodeCurtainReply('position', Buffer.from('016400', 'hex'))).toEqual({
      kind: 'position',
      position: 100,
      secondPosition: 0,
    });
    expect(decodeCurtainReply('status', Buffer.from('01000001314e0000', 'hex'))).toEqual({
      kind: 'status',
      motion: 'idle',
      delayed: false,
      chainLength: 1,
      position: 49,
      battery: 78,
      secondPosition: null,
      secondBattery: null,
    });
    expect(decodeCurtainReply('status', Buffer.from('01600002b1ce3240', 'hex'))).toEqual({
      kind: 'status',
      motion: 'closing',
      delayed: true,
      chainLength: 2,
      position: 49,
      battery: 78,
      secondPosition: 50,
      secondBattery: 64,
    });
  });

  it.each([
    [0x02, 'failed'],
    [0x03, 'busy'],
    [0x04, 'incompatible'],
    [0x05, 'unsupported'],
    [0x06, 'low-power'],
    [0x0d, 'wrong-mode'],
    [0x0e, 'disconnected'],
    [0xff, 'unknown'],
  ] as const)('reports status %i as %s without assuming the action happened', (code, reason) => {
    for (const request of ['position', 'info', 'status'] as const) {
      expect(decodeCurtainReply(request, Uint8Array.of(code))).toEqual({
        kind: 'error',
        code,
        reason,
      });
    }
  });

  it('rejects truncated, mismatched and out-of-range responses', () => {
    for (const request of ['position', 'info', 'status'] as const) {
      for (const malformed of [new Uint8Array(), Uint8Array.of(1), new Uint8Array(21)]) {
        expect(() => decodeCurtainReply(request, malformed)).toThrow(RangeError);
      }
    }
    for (const [request, hex] of [
      ['position', '01ff00'],
      ['position', '01000001314e0000'],
      ['status', '01300001314e0000'],
      ['status', '01000000314e0000'],
      ['status', '01000002314e007f'],
      ['status', '01000001314e00'],
      ['info', '014e210344046400'],
      ['info', '014e210170076400'],
      ['info', '014e210170446400'],
      ['info', '010000'],
    ] as const) {
      expect(() => decodeCurtainReply(request, Buffer.from(hex, 'hex'))).toThrow(RangeError);
    }
    // @ts-expect-error Every notification needs a known outstanding request.
    expect(() => decodeCurtainReply('unknown', Uint8Array.of(1))).toThrow(TypeError);
  });
});
