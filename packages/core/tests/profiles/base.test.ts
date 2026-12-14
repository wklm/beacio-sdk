
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { BaseProfile, defineProfile, parseRawBytes } from '../../src/profiles/base';
import type { ParsedNativeOverflow } from '../../src/profiles/base';
import type { BeacioDevice, NativeOverflowEvent } from '../../src/index';

type MockDevice = {
  connect: ReturnType<typeof vi.fn>;
  read: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  writeWithoutResponse: ReturnType<typeof vi.fn>;
  subscribe: ReturnType<typeof vi.fn>;
  onCharacteristicOverflow: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  id: string;
  name: string;
  connected: boolean;
};

function makeMockDevice(): MockDevice {
  return {
    connect: vi.fn(async () => undefined),
    read: vi.fn(async () => new DataView(new Uint8Array([42]).buffer)),
    write: vi.fn(async () => undefined),
    writeWithoutResponse: vi.fn(async () => undefined),
    subscribe: vi.fn().mockReturnValue(vi.fn()),
    onCharacteristicOverflow: vi.fn().mockReturnValue(vi.fn()),
    disconnect: vi.fn(),
    id: 'test-device',
    name: 'Test Device',
    connected: true,
  };
}

describe('defineProfile', () => {
  const TestProfile = defineProfile({
    name: 'test',
    service: 'battery_service',
    characteristics: {
      level: {
        uuid: 'battery_level',
        capabilities: ['read', 'notify'],
        parse: (dv: DataView) => dv.getUint8(0),
      },
      command: {
        uuid: 'battery_level',
        capabilities: ['writeWithoutResponse'],
        serialize: (value: number) => new Uint8Array([value]),
      },
      config: {
        uuid: '2a00',
        capabilities: ['read', 'write'],
        parse: (dv: DataView) => dv.getUint8(0),
        serialize: (value: number) => new Uint8Array([value]),
      },
    },
  });

  it('parseRawBytes converts buffers into DataView', () => {
    const value = parseRawBytes(new Uint8Array([1, 2, 3]));
    expect(value).toBeInstanceOf(DataView);
    expect(value.getUint8(1)).toBe(2);
  });

  it('readChar calls device.read and parses result', async () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);
    const value = await profile.readChar('level');
    expect(value).toBe(42);
    expect(device.read).toHaveBeenCalled();
  });

  it('subscribeChar calls device.subscribe', () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);
    const cb = vi.fn();
    const unsub = profile.subscribeChar('level', cb);
    expect(device.subscribe).toHaveBeenCalled();
    expect(typeof unsub).toBe('function');
  });

  it('writeChar serializes values and delegates to device.write', async () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);

    await profile.writeChar('command', 9);

    expect(device.writeWithoutResponse).toHaveBeenCalledWith(
      '0000180f-0000-1000-8000-00805f9b34fb',
      '00002a19-0000-1000-8000-00805f9b34fb',
      new Uint8Array([9]),
      { mode: 'without-response' },
    );
  });

  it('writeChar supports explicit write mode selection', async () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);

    await profile.writeChar('command', 7, { mode: 'without-response' });

    expect(device.writeWithoutResponse).toHaveBeenCalledWith(
      '0000180f-0000-1000-8000-00805f9b34fb',
      '00002a19-0000-1000-8000-00805f9b34fb',
      new Uint8Array([7]),
      { mode: 'without-response' },
    );
  });

  it('writeChar defaults to with-response when supported', async () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);

    await profile.writeChar('config', 5);

    expect(device.write).toHaveBeenCalledWith(
      '0000180f-0000-1000-8000-00805f9b34fb',
      '00002a00-0000-1000-8000-00805f9b34fb',
      new Uint8Array([5]),
      { mode: 'with-response' },
    );
  });

  it('rejects invalid profile definitions at definition time', () => {
    expect(() => defineProfile({
      name: 'invalid',
      service: 'battery_service',
      characteristics: {
        broken: {
          uuid: 'battery_level',
          capabilities: ['write'],
        },
      },
    } as never)).toThrow('Characteristic broken declares write capability but is missing serialize()');
  });

  it('connect delegates to device.connect', async () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);
    await profile.connect();
    expect(device.connect).toHaveBeenCalled();
  });

  it('stop cleans up subscriptions', () => {
    const unsubFn = vi.fn();
    const device = makeMockDevice();
    device.subscribe.mockReturnValue(unsubFn);
    const profile = new TestProfile(device as never);
    profile.subscribeChar('level', vi.fn());
    profile.stop();
    expect(unsubFn).toHaveBeenCalled();
  });

  it('dispose remains compatible with stop()', () => {
    const unsubFn = vi.fn();
    const device = makeMockDevice();
    device.subscribe.mockReturnValue(unsubFn);
    const profile = new TestProfile(device as never);

    profile.subscribeChar('level', vi.fn());
    profile.dispose();

    expect(unsubFn).toHaveBeenCalled();
  });

  it('exposes canonical service and characteristic metadata', () => {
    const device = makeMockDevice();
    const profile = new TestProfile(device as never);

    // DR-26: defineProfile now delegates to core resolveUUID, so its output
    // is the fully-expanded canonical 128-bit form (not the raw pass-through).
    expect(profile.getServiceUUID()).toBe('0000180f-0000-1000-8000-00805f9b34fb');
    expect(profile.getCharacteristicUUID('config')).toBe('00002a00-0000-1000-8000-00805f9b34fb');
    expect(profile.getCharacteristicCapabilities('level')).toEqual(['read', 'notify']);
  });

  // DR-26: base.ts's weak canonicalizeUUID passed short-forms/names through
  // unexpanded and threw a plain Error on dot-names. It now delegates to core
  // resolveUUID — expanding 4-hex shorthand and resolving registry dot-names —
  // so DefinedProfile.serviceUUID/characteristic uuids honour their `: string`
  // canonical-form promise identically to every downstream re-resolution.
  it('DR-26: expands 4-digit hex shorthand to canonical 128-bit form', () => {
    const P = defineProfile({
      name: 'shorthand',
      service: '180d',
      characteristics: {
        rate: {
          uuid: '2a37',
          capabilities: ['read', 'notify'],
          parse: (dv: DataView) => dv.getUint8(0),
        },
      },
    });
    expect(P.serviceUUID).toBe('0000180d-0000-1000-8000-00805f9b34fb');
    expect(P.characteristics.rate.uuid).toBe('00002a37-0000-1000-8000-00805f9b34fb');
  });

  it('DR-26: resolves registry dot-names instead of rejecting them', () => {
    const P = defineProfile({
      name: 'dotname',
      service: 'generic_access',
      characteristics: {
        deviceName: {
          uuid: 'gap.device_name',
          capabilities: ['read'],
          parse: (dv: DataView) => dv.getUint8(0),
        },
      },
    });
    expect(P.serviceUUID).toBe('00001800-0000-1000-8000-00805f9b34fb');
    expect(P.characteristics.deviceName.uuid).toBe('00002a00-0000-1000-8000-00805f9b34fb');
  });

  // A characteristic uuid that is also a service name resolves as the
  // characteristic (current_time: characteristic 0x2A2B, service 0x1805).
  it('resolves a characteristic name shared with a service as the characteristic', () => {
    const P = defineProfile({
      name: 'current-time',
      service: 'current_time',
      characteristics: {
        now: {
          uuid: 'current_time',
          capabilities: ['read'],
          parse: (dv: DataView) => dv.getUint8(0),
        },
      },
    });
    expect(P.serviceUUID).toBe('00001805-0000-1000-8000-00805f9b34fb');
    expect(P.characteristics.now.uuid).toBe('00002a2b-0000-1000-8000-00805f9b34fb');
  });
});

// ---------------------------------------------------------------------------
// REQ-SDK-14 — BaseProfile.onOverflow base surface. The protected hook forwards
// to device.onCharacteristicOverflow, decodes the beacio:overflow event detail,
// and registers cleanup into the profile's cleanup set (parity with subscribe()).
// A minimal subclass exposes the protected hook publicly for the test.
// ---------------------------------------------------------------------------
describe('REQ-SDK-14 — BaseProfile.onOverflow', () => {
  const SVC = '0000feed-0000-1000-8000-00805f9b34fb';
  const CHAR = '0000beef-0000-1000-8000-00805f9b34fb';

  class OverflowTestProfile extends BaseProfile {
    protected readonly service = SVC;
    watch(callback: (event: NativeOverflowEvent) => void): () => void {
      return this.onOverflow(CHAR, callback);
    }
  }

  /** A device whose onCharacteristicOverflow attaches to a real EventTarget. */
  function makeOverflowDevice(): { device: BeacioDevice; target: EventTarget; spy: ReturnType<typeof vi.fn> } {
    const target = new EventTarget();
    const spy = vi.fn(
      (_service: string, _characteristic: string, listener: (event: Event) => void): (() => void) => {
        target.addEventListener('beacio:overflow', listener);
        return () => target.removeEventListener('beacio:overflow', listener);
      },
    );
    const device = { ...makeMockDevice(), onCharacteristicOverflow: spy } as unknown as BeacioDevice;
    return { device, target, spy };
  }

  it('forwards onOverflow(char, cb) to device.onCharacteristicOverflow(service, char, fn)', () => {
    const { device, spy } = makeOverflowDevice();
    new OverflowTestProfile(device).watch(vi.fn());
    expect(spy).toHaveBeenCalledWith(SVC, CHAR, expect.any(Function));
  });

  it('decodes the beacio:overflow event detail into a typed NativeOverflowEvent', () => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    new OverflowTestProfile(device).watch((e) => seen.push(e));

    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 9, queueCapacity: 64, seq: 5, timestamp: 7 } }));

    expect(seen).toEqual([{ evictedCount: 9, queueCapacity: 64, seq: 5, timestamp: 7 }]);
  });

  it('reports loss separately from evictions and keeps zero distinct from unknown', () => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    new OverflowTestProfile(device).watch(e => seen.push(e));
    for (const lostCount of [7, 0, undefined, -1, 0.1, '5', Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { lostCount, evictedCount: 1 } }));
    }
    expect(seen.map(e => e.lostCount)).toEqual([7, 0, undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(seen.every(e => e.evictedCount === 1)).toBe(true);
  });

  it('the returned unsubscribe detaches the listener exactly once', () => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    const off = new OverflowTestProfile(device).watch((e) => seen.push(e));

    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 1 } }));
    off();
    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 2 } }));

    expect(seen).toHaveLength(1);
  });

  it.each([null, undefined, false, 'bad', [], {}, {
    evictedCount: -1, queueCapacity: 0.5, seq: Number.MAX_SAFE_INTEGER + 1, timestamp: Number.NaN,
  }, {
    evictedCount: Infinity, queueCapacity: true, seq: '2', timestamp: -Infinity,
  }])('treats omitted or malformed overflow fields as absent: %j', (detail) => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    new OverflowTestProfile(device).watch((e) => seen.push(e));
    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail }));
    expect(seen).toStrictEqual([{
      evictedCount: undefined, queueCapacity: undefined, seq: undefined, timestamp: undefined,
    }]);
  });

  // tsc -p packages/core/tests/tsconfig.json (part of npm run typecheck) checks this row; Vitest does not type-check.
  // The @ts-expect-error object holds all four keys and one plain number, so its one expected error is TS2322.
  // What it does not give: an `as ParsedNativeOverflow` cast still compiles, and no lint rule names ParsedCounter.
  it('rejects a plain number as a decoded overflow counter (TS2322)', () => {
    type Counter = NonNullable<ParsedNativeOverflow['evictedCount']>;
    expectTypeOf<number extends Counter ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<ParsedNativeOverflow>().toExtend<NativeOverflowEvent>();
    void [
      // @ts-expect-error -- evictedCount: a plain number is not assignable to ParsedCounter (TS2322)
      { evictedCount: 1, queueCapacity: undefined, seq: undefined, timestamp: undefined } satisfies ParsedNativeOverflow,
    ];
  });

  it('preserves zero and safe endpoints and reads each potentially hostile field once', () => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    new OverflowTestProfile(device).watch((e) => seen.push(e));
    let reads = 0;
    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: {
      get evictedCount() { reads += 1; return reads === 1 ? 0 : -1; },
      queueCapacity: Number.MAX_SAFE_INTEGER,
      get seq() { throw new Error('hostile'); },
      timestamp: 0,
    } }));
    expect(reads).toBe(1);
    expect(seen).toStrictEqual([{
      evictedCount: 0, queueCapacity: Number.MAX_SAFE_INTEGER, seq: undefined, timestamp: 0,
    }]);
  });

  it('stop() detaches the overflow listener (cleanup parity with subscribe)', () => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    const profile = new OverflowTestProfile(device);
    profile.watch((e) => seen.push(e));

    profile.stop();
    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 3 } }));

    expect(seen).toHaveLength(0);
  });

  it('dispose() detaches the overflow listener too', () => {
    const { device, target } = makeOverflowDevice();
    const seen: Array<NativeOverflowEvent> = [];
    const profile = new OverflowTestProfile(device);
    profile.watch((e) => seen.push(e));

    profile.dispose();
    target.dispatchEvent(new CustomEvent('beacio:overflow', { detail: { evictedCount: 4 } }));

    expect(seen).toHaveLength(0);
  });
});
