// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it, onTestFinished, vi } from 'vitest';
import { compileProbes, typescriptBlocks } from '../profiles/snippet-compiler';
import type {
  createWriteSession,
  decodeCurtainReply,
  decodeDeviceReading,
  deviceProfiles,
  encodeCurtainPosition,
  identifyDevice,
} from '../../src/devices';

interface Devices {
  createWriteSession: typeof createWriteSession;
  decodeCurtainReply: typeof decodeCurtainReply;
  decodeDeviceReading: typeof decodeDeviceReading;
  deviceProfiles: typeof deviceProfiles;
  encodeCurtainPosition: typeof encodeCurtainPosition;
  identifyDevice: typeof identifyDevice;
}

const root = join(import.meta.dirname, '../..');
const guide = readFileSync(join(root, 'src/devices/README.md'), 'utf8');
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  exports: Record<string, { import: string; require: string }>;
};

it('compiles the public examples and rejects invalid models and unsafe grants', () => {
  const snippets = typescriptBlocks(guide).map(({ fenceLine, code }) => ({
    name: join(root, `tests/devices/__chooser_${fenceLine}.ts`),
    text: code,
    prefixLines: 0,
  }));
  expect(snippets).toHaveLength(2);
  const controls = [
    "import { encodeCurtainPosition } from '@beacio/core/devices';\nencodeCurtainPosition('switchbot-blind-tilt', 50);",
    `import type { DeviceOperation } from '@beacio/core/devices';
     const unsafe: DeviceOperation = {
       id: 'power', effect: 'actuate-critical', confirmation: 'connection-session',
       requestHex: '570f50010100', responseHex: '0100', meaning: 'Request power off.',
     };`,
  ].map((text, index) => ({
    name: join(root, `tests/devices/__reject_${index}.ts`),
    text,
    prefixLines: 0,
  }));
  const diagnostics = compileProbes(root, [...snippets, ...controls]);
  expect(new Set(diagnostics.map(({ fileName }) => fileName))).toEqual(
    new Set(controls.map(({ name }) => name)),
  );
}, 30_000);

it.each(['import', 'require'] as const)(
  'loads the built %s entry offline and decodes cross-window notifications',
  async (format) => {
    const fetch = vi.fn(() => {
      throw new Error('Offline device library attempted to use the network');
    });
    vi.stubGlobal('fetch', fetch);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const entry = join(root, packageJson.exports['./devices'][format]);
    const api = (
      format === 'import'
        ? await import(pathToFileURL(entry).href)
        : createRequire(import.meta.url)(entry)
    ) as Devices;
    expect(api.createWriteSession).toBeTypeOf('function');
    for (const profile of api.deviceProfiles) {
      expect(guide).toContain(`\`${profile.id}\``);
      for (const sample of profile.operations) {
        expect(sample.responseHex).toMatch(/^[a-f0-9]+$/);
      }
    }
    const measurement = runInNewContext(
      'new DataView(Uint8Array.of(255, 0, 72).buffer, 1, 2)',
    ) as DataView;
    expect(api.decodeDeviceReading('heart-rate', measurement).bpm).toBe(72);
    const packet = runInNewContext('Uint8Array.of(0x03)') as Uint8Array;
    expect(api.decodeCurtainReply('position', packet)).toEqual({
      kind: 'error',
      code: 3,
      reason: 'busy',
    });
    const request = api.encodeCurtainPosition('switchbot-curtain', 50);
    expect([...request]).toEqual([0x57, 0x0f, 0x45, 1, 5, 0xff, 50]);
    expect(api.identifyDevice({ advertisedServices: ['heart_rate'] }).kind).toBe('candidate');
    expect(fetch).not.toHaveBeenCalled();
  },
);
