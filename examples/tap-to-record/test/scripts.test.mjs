// `node --check` on each of the page's scripts, run with the example's other tests.
// No packages to install: `node --test` from the example's folder (Node 22 or later).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const folder = fileURLToPath(new URL('..', import.meta.url));
const check = (file) => spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });

test('every script of the page parses', () => {
  const scripts = readdirSync(folder).filter((name) => name.endsWith('.js'));
  assert.deepEqual(scripts.sort(), ['app.js', 'device.js', 'record.js', 'voice-decoder.js']);
  for (const name of scripts) {
    const run = check(join(folder, name));
    assert.equal(run.status, 0, `${name}: ${run.stderr}`);
  }
});

test('a script that does not parse fails the check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tap-to-record-'));
  try {
    const broken = join(dir, 'broken.js');
    writeFileSync(broken, "'use strict';\n(function () {\n");
    assert.notEqual(check(broken).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
