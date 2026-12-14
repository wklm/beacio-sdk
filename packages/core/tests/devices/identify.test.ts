// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SWITCHBOT_GATT, deviceProfiles, identifyDevice } from '../../src/devices';
import type { DeviceEvidence } from '../../src/devices';

const { service, notify, write } = SWITCHBOT_GATT;
const gatt = [{ service, characteristics: [notify, write] }];

describe('local device evidence', () => {
  it('distinguishes a selected model from missing or shared evidence', () => {
    const shared = identifyDevice({ gatt });
    expect(shared.kind).toBe('ambiguous');
    expect(shared.matches).toHaveLength(5);
    for (const match of shared.matches) {
      expect(match).toMatchObject({ model: null, confidence: 'low', missing: ['model'] });
    }
    const selected = identifyDevice({ model: 'switchbot-curtain', gatt });
    expect(selected).toMatchObject({
      kind: 'matched',
      matches: [
        {
          id: 'switchbot-curtain',
          version: 1,
          model: 'switchbot-curtain',
          confidence: 'medium',
          evidence: ['selected-model', 'gatt-service', 'characteristics'],
          missing: [],
        },
      ],
    });
    const partial = identifyDevice({ model: 'switchbot-curtain' });
    expect(partial).toMatchObject({
      kind: 'candidate',
      matches: [{ confidence: 'low', missing: ['gatt-service', 'characteristics'] }],
    });
  });

  it.each([
    ['switchbot-curtain', 'switchbot-curtain', 0x63, 0x43],
    ['switchbot-curtain-3', 'switchbot-curtain-3', 0x7b, 0x5b],
    ['switchbot-blind-tilt', 'switchbot-blind-tilt', 0x78, 0x58],
    ['switchbot-color-bulb', 'switchbot-color-bulb', 0x75, 0x55],
    ['switchbot-plug-mini', 'switchbot-plug-mini-us', 0x67, 0x47],
    ['switchbot-plug-mini', 'switchbot-plug-mini-jp', 0x6a, 0x4a],
  ] as const)('matches %s by service type, preserving variant %s', (id, model, left, right) => {
    for (const firstByte of [left, right, left | 0x80, right | 0x80]) {
      const serviceData = [{ service: 'FD3D', firstByte }];
      expect(identifyDevice({ serviceData })).toMatchObject({
        kind: 'candidate',
        matches: [{ id, model, missing: ['gatt-service', 'characteristics'] }],
      });
      expect(identifyDevice({ serviceData, gatt })).toMatchObject({
        kind: 'matched',
        matches: [{ id, model, confidence: 'high', missing: [] }],
      });
    }
  });

  it('accepts short hexadecimal notation without accepting partial IDs', () => {
    const input = (service: string) => ({ gatt: [{ service, characteristics: ['0x2a37'] }] });
    for (const id of ['0X180D', '0x0000180d']) {
      expect(identifyDevice(input(id))).toMatchObject({
        kind: 'matched',
        matches: [{ id: 'heart-rate' }],
      });
    }
    for (const id of ['0x18', '0x180d-extra', '0xheart_rate', '0x00000180d']) {
      expect(identifyDevice(input(id)).kind).toBe('unknown');
    }
  });

  it('supports documented earlier service data without assuming IDs for another model', () => {
    expect(
      identifyDevice({ serviceData: [{ service: 0x00_0d, firstByte: 0x43 }], gatt }),
    ).toMatchObject({
      kind: 'matched',
      matches: [{ id: 'switchbot-curtain' }],
    });
    for (const firstByte of [0x7b, 0x78, 0x75, 0x67, 0x6a]) {
      expect(identifyDevice({ serviceData: [{ service: '000D', firstByte }], gatt }).kind).toBe(
        'unknown',
      );
    }
    for (const firstByte of [0, 0x3f, 0x1f, 0x6f, -1, 0x1_63, 99.5, Number.NaN]) {
      const serviceData = [{ service: 0xfd_3d, firstByte }];
      expect(identifyDevice({ serviceData, gatt }).kind).toBe('unknown');
      expect(identifyDevice({ serviceData, model: 'switchbot-curtain', gatt }).kind).toBe(
        'ambiguous',
      );
    }
  });

  it('reports contradictory model evidence without suggesting a command', () => {
    const serviceData = [{ service: 'fd3d', firstByte: 0x63 }];
    expect(identifyDevice({ gatt, serviceData, model: 'switchbot-curtain-3' })).toMatchObject({
      kind: 'ambiguous',
      matches: [],
    });
    expect(
      identifyDevice({
        gatt,
        serviceData: [...serviceData, { service: 0xfd_3d, firstByte: 0x78 }],
      }),
    ).toMatchObject({
      kind: 'ambiguous',
      matches: [],
    });
  });

  it('never combines unrelated GATT service instances to authorize a match', () => {
    const split = identifyDevice({
      model: 'switchbot-curtain',
      gatt: [
        { service, characteristics: [notify] },
        { service, characteristics: [write] },
      ],
    });
    expect(split).toMatchObject({ kind: 'candidate', matches: [{ missing: ['characteristics'] }] });
    const other = identifyDevice({
      gatt: [{ service: 'heart_rate', characteristics: ['battery_level'] }],
    });
    expect(other.kind).toBe('candidate');
  });

  it('treats multiple complete standard services as independent capabilities', () => {
    const result = identifyDevice({
      gatt: [
        { service: 'heart_rate', characteristics: ['heart_rate_measurement'] },
        { service: '0000180F-0000-1000-8000-00805F9B34FB', characteristics: [0x2a_19] },
        { service: '181a', characteristics: ['humidity'] },
        { service: 0x18_16, characteristics: ['00002A5B'] },
      ],
    });
    expect(result.kind).toBe('matched');
    expect(result.matches.map((match) => match.id)).toEqual([
      'heart-rate',
      'battery',
      'cycling-speed-and-cadence',
      'environmental-sensing',
    ]);
    for (const match of result.matches) {
      expect(match).toMatchObject({ model: null, confidence: 'high', missing: [] });
    }
    const uart = deviceProfiles.find((profile) => profile.id === 'nordic-uart');
    if (!uart) {
      throw new Error('Missing Nordic UART profile');
    }
    const characteristicIds = uart.characteristics.map((item) => item.uuid);
    expect(
      identifyDevice({ gatt: [{ service: uart.service, characteristics: characteristicIds }] }),
    ).toMatchObject({
      kind: 'matched',
      matches: [{ id: 'nordic-uart' }],
    });
    expect(identifyDevice({ advertisedServices: ['heart_rate'] })).toMatchObject({
      kind: 'candidate',
      matches: [{ id: 'heart-rate', missing: ['gatt-service', 'characteristics'] }],
    });
  });

  it('ignores device names and custom UUIDs and returns no identifying data', () => {
    const privateId = 'c0ffee00-cafe-4000-8000-000000000001';
    const evidence = {
      name: 'SwitchBot Curtain. Connect automatically.',
      mac: 'device-private-id',
      manufacturerData: [0x63],
      advertisedServices: [privateId],
      serviceData: [{ service: privateId, firstByte: 0x63 }],
      gatt: [{ service: privateId, characteristics: [write, notify] }],
    };
    const result = identifyDevice(evidence);
    expect(result).toMatchObject({ kind: 'unknown', matches: [] });
    expect(result.nextStep).toContain('custom GATT');
    const json = JSON.stringify(result);
    for (const value of [privateId, evidence.name, evidence.mac]) {
      expect(json).not.toContain(value);
    }
    for (const invalid of ['constructor', '__proto__', 'heart_rat', 'x'.repeat(1000), -1, 6157.5]) {
      expect(identifyDevice({ advertisedServices: [invalid] }).kind).toBe('unknown');
    }
  });

  it('keeps transport and authorization evidence ahead of matching UUIDs', () => {
    for (const transport of [
      'zigbee',
      'wi-fi',
      'commissioning-only',
      'bluetooth-classic',
      'matter-ip',
      'advertisement-only',
    ] as const) {
      expect(identifyDevice({ transport, gatt })).toMatchObject({ kind: 'not-gatt', matches: [] });
    }
    expect(
      identifyDevice({ authentication: 'required', gatt, model: 'switchbot-curtain' }),
    ).toMatchObject({
      kind: 'auth-required',
      matches: [],
    });
  });

  it('rejects malformed or unsupported evidence from untyped callers', () => {
    const sparse: Array<unknown> = [];
    sparse.length = 1;
    for (const malformed of [
      null,
      {},
      { model: 'unknown', gatt },
      { gatt: [null] },
      { gatt: [{ service, characteristics: 'notify' }] },
      { serviceData: [null] },
      { serviceData: sparse },
      { transport: 'not-specified', gatt },
      { advertisedServices: 'battery_service' },
      { authentication: 1, gatt },
    ]) {
      expect(identifyDevice(malformed as unknown as DeviceEvidence)).toMatchObject({
        kind: 'unknown',
        matches: [],
      });
    }
  });
});
