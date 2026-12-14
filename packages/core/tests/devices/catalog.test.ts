// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SWITCHBOT_GATT,
  decodeCurtainReply,
  decodeDeviceReading,
  decodeSwitchBotReply,
  deviceProfiles,
  encodeCurtainPosition,
  encodeCurtainQuery,
  encodeSwitchBotCommand,
} from '../../src/devices';
import type { DeviceProfile, SwitchBotCommand } from '../../src/devices';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex = /^(?:[0-9a-f]{2})+$/;
const packets = new Map<string, SwitchBotCommand>([
  ['switchbot-blind-tilt:info', { model: 'switchbot-blind-tilt', action: 'info' }],
  [
    'switchbot-blind-tilt:tilt',
    { model: 'switchbot-blind-tilt', action: 'tilt', position: 50, format: 'individual' },
  ],
  ['switchbot-color-bulb:status', { model: 'switchbot-color-bulb', action: 'status' }],
  ['switchbot-color-bulb:power', { model: 'switchbot-color-bulb', action: 'power', on: false }],
  [
    'switchbot-color-bulb:rgb',
    { model: 'switchbot-color-bulb', action: 'rgb', brightness: 50, red: 0, green: 0, blue: 255 },
  ],
  ['switchbot-plug-mini:status', { model: 'switchbot-plug-mini-us', action: 'status' }],
  ['switchbot-plug-mini:power', { model: 'switchbot-plug-mini-us', action: 'power', on: false }],
]);

function blockedPaths(profiles: ReadonlyArray<DeviceProfile>, text: string): Array<string> {
  const rules = new Map<string, string>();
  for (const raw of text.split('\n')) {
    const line = raw.split('#')[0].trim();
    if (!line) {
      continue;
    }
    const [identifier, restriction = 'exclude'] = line.split(/\s+/);
    expect(identifier).toMatch(uuid);
    rules.set(identifier, restriction);
  }
  const failures: Array<string> = [];
  for (const profile of profiles) {
    if (rules.has(profile.service)) {
      failures.push(profile.service);
    }
    for (const item of profile.characteristics) {
      const rule = rules.get(item.uuid);
      const writes = item.operation === 'write' || item.operation === 'writeWithoutResponse';
      if (rule === 'exclude' || rule === (writes ? 'exclude-writes' : 'exclude-reads')) {
        failures.push(item.uuid);
      }
    }
  }
  return failures;
}

describe('portable device evidence', () => {
  it('is serializable, versioned, attributed and explicit about hardware claims', () => {
    const serialized = JSON.stringify(deviceProfiles);
    expect(JSON.parse(serialized)).toEqual(deviceProfiles);
    expect(new Set(deviceProfiles.map((profile) => profile.id)).size).toBe(10);
    for (const profile of deviceProfiles) {
      expect(profile.version).toBe(1);
      expect(profile.hardwareTested).toBe(false);
      expect(profile.observedFirmware).toBeNull();
      expect(profile.firmware.length).toBeGreaterThan(20);
      expect(profile.service).toMatch(uuid);
      expect(profile.characteristics.length).toBeGreaterThan(0);
      for (const item of profile.characteristics) {
        expect(item.uuid).toMatch(uuid);
      }
      expect(profile.sources.length).toBeGreaterThan(0);
      for (const source of profile.sources) {
        const url = new URL(source.url);
        expect(url.protocol).toBe('https:');
        expect(source.license.length).toBeGreaterThan(0);
        expect(source.checkedOn).toBe('2026-12-12');
        expect(source.revision.length).toBeGreaterThan(0);
        if (url.hostname === 'github.com') {
          expect(source.revision).toMatch(/^[a-f0-9]{40}$/);
          expect(url.pathname).toContain(`/blob/${source.revision}/`);
        }
      }
    }
  });

  it('requires a fresh grant for critical and unknown-load commands', () => {
    const critical: Array<string> = [];
    for (const profile of deviceProfiles) {
      for (const operation of profile.operations) {
        const key = `${profile.id}:${operation.id}`;
        if (operation.effect === 'actuate-critical') {
          expect(operation.confirmation).toBe('per-write');
          critical.push(key);
        } else if (operation.effect === 'actuate') {
          expect(['connection-session', 'per-write']).toContain(operation.confirmation);
        } else {
          expect(operation.effect).toBe('read');
          expect(operation.confirmation).toBe(
            operation.id === 'nordic-uart' ? 'application-defined' : 'read-only',
          );
        }
      }
    }
    expect(critical).toContain('switchbot-plug-mini:power');
  });

  it('keeps every example in sync with the public encoders and decoders', () => {
    const seen = new Set<string>();
    for (const profile of deviceProfiles) {
      expect(profile.operations.length).toBeGreaterThan(0);
      for (const sample of profile.operations) {
        const key = `${profile.id}:${sample.id}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        expect(sample.responseHex).toMatch(hex);
        const response = Buffer.from(sample.responseHex, 'hex');
        if (sample.requestHex === undefined) {
          expect(profile.models).toEqual([]);
          const reading = decodeDeviceReading(sample.id, response);
          expect(reading.kind).toBe(sample.id);
          continue;
        }
        expect(sample.requestHex).toMatch(hex);
        expect(profile.service).toBe(SWITCHBOT_GATT.service);
        expect(profile.models.length).toBeGreaterThan(0);
        let encoded;
        if (profile.id === 'switchbot-curtain' || profile.id === 'switchbot-curtain-3') {
          if (sample.id !== 'info' && sample.id !== 'position' && sample.id !== 'status') {
            throw new Error(`Unverified curtain sample: ${key}`);
          }
          encoded =
            sample.id === 'position'
              ? encodeCurtainPosition(profile.id, 50)
              : encodeCurtainQuery(sample.id);
          expect(decodeCurtainReply(sample.id, response).kind).toBe(sample.id);
        } else {
          const command = packets.get(key);
          if (!command) {
            throw new Error(`No matching command: ${key}`);
          }
          encoded = encodeSwitchBotCommand(command);
          expect(decodeSwitchBotReply(command, response).kind).not.toBe('error');
        }
        expect(Buffer.from(encoded).toString('hex')).toBe(sample.requestHex);
        if (sample.id === 'info' || sample.id === 'status') {
          expect(sample.confirmation).toBe('read-only');
        } else {
          expect(['connection-session', 'per-write']).toContain(sample.confirmation);
        }
      }
    }
    expect(seen.size).toBe(19);
  });

  it('checks profile service and operation access against the Web Bluetooth registry', () => {
    const { service, notify, write } = SWITCHBOT_GATT;
    const one = [deviceProfiles[0]];
    const planted = `${service}\n${notify} exclude-reads\n${write} exclude-writes\n`;
    expect(blockedPaths(one, planted)).toEqual([service, write, notify]);
    expect(blockedPaths(one, `${write} exclude-reads\n${notify} exclude-writes`)).toEqual([]);
    // The SDK-only checkout has no root registries directory. The source
    // checkout carries the same file that generates browser access rules.
    const registries = join(import.meta.dirname, '../../../../registries');
    if (existsSync(registries)) {
      const actual = readFileSync(join(registries, 'gatt_blocklist.txt'), 'utf8');
      expect(blockedPaths(deviceProfiles, actual)).toEqual([]);
    }
  });
});
