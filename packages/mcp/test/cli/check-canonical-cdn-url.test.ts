import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkProject } from '../../src/cli/commands/check.js';
import { runExample } from '../../src/tools/example.js';

describe('SDK-independent static checks', () => {
  it('a package or CDN tag alone cannot demonstrate Bluetooth use', () => {
    const dir = mkdtempSync(join(tmpdir(), 'beacio-evidence-'));
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { '@beacio/core': '*' } }));
      for (const version of ['1', '1.0.0']) {
        writeFileSync(join(dir, 'index.html'), `<script type="module">import 'https://cdn.beacio.com/@beacio/core@${version}/dist/auto.mjs';</script>`);
        expect(checkProject(dir).findings[0].code).toBe('no_ble');
      }
      writeFileSync(join(dir, 'index.html'), runExample({ profile: 'peripheral-chat' }).html);
      expect(checkProject(dir)).toEqual({ operations: ['peripheral'], findings: [] });
      writeFileSync(join(dir, 'index.html'), "<script type='module'>import { Beacio } from '@beacio/core'; const ble = new Beacio(); function tap(){return ble.requestDevice({acceptAllDevices:true});}</script>");
      expect(checkProject(dir).operations).toContain('sdk');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
