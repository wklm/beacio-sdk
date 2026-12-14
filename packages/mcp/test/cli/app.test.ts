import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/cli/commands/app.js';
import { checkProject } from '../../src/cli/commands/check.js';
import { runExample } from '../../src/tools/example.js';
import { curtainModels, sourceTemplate } from '../../src/tools/curtain-page.js';
import { runVerifyIntegration } from '../../src/tools/verify-integration.js';

const entry = join(import.meta.dirname, '../../dist/cli/index.js');

describe('beacio app', () => {
  let root: string;
  let output: Array<string>;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'beacio-app-'));
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    output = [];
    vi.spyOn(console, 'log').mockImplementation((message: string) => { output.push(message); });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it.each(curtainModels)('ships the same %s page through the local command and MCP', profile => {
    app([profile]);
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).toBe(runExample({ profile }).html);
    if (profile === 'switchbot-curtain') {expect(html).toBe(sourceTemplate());}
    expect(html).toContain(`const BEACIO_CURTAIN_EXAMPLE = '${profile}'`);
    expect(html).not.toMatch(/<script[^>]+src=|fetch\(|localStorage|sendBeacon|XMLHttpRequest/);
    expect(html).toContain('https://beacio.com/setup');
    const citation = runExample({ profile }).spec_citations[0];
    expect(output).toContain(citation);
    expect(html).toContain(citation.split(' · ')[1]);
    expect(html).toContain('If a key is required');
    expect(readdirSync(root)).toEqual(['index.html']);
    expect(checkProject(root)).toEqual({ operations: ['curtain', 'central'], findings: [] });
    expect(() => app([profile])).toThrow('Preserved existing files');
    expect(readFileSync(join(root, 'index.html'), 'utf8')).toBe(html);
  });

  it.runIf(existsSync(entry))('creates a page and passes the built CLI check on that exact output', () => {
    for (const command of [['app', 'switchbot-curtain'], ['check']]) {
      const result = spawnSync(process.execPath, [entry, ...command], { cwd: root, encoding: 'utf8', timeout: 20_000 });
      expect(result.status, result.stderr).toBe(0);
      if (command[0] === 'check') {expect(result.stdout).toContain('[found] curtain');}
    }
    expect(readFileSync(join(root, 'index.html'), 'utf8')).toBe(sourceTemplate());
  }, 50_000);

  it('preserves existing projects, linked destinations and project instructions', () => {
    const original = join(root, 'AGENTS.md');
    writeFileSync(original, 'Keep our own design.');
    const page = join(root, 'index.html');
    symlinkSync(original, page);
    expect(() => app(['custom'])).toThrow('Preserved existing files');
    expect(readFileSync(original, 'utf8')).toBe('Keep our own design.');
  });

  it('keeps the lock simulation distinct from a working BLE app', () => {
    app(['lock']);
    expect(output.join(' ')).toContain('Test Cancel');
    expect(output.join(' ')).not.toContain('beacio check');
    expect(checkProject(root).findings.map(issue => issue.code)).toContain('no_ble');
  });

  it('offers the arbitrary service page without inferring an unknown protocol', () => {
    app(['--help']);
    expect(() => app(['unknown'])).toThrow('beacio app custom');
    expect(() => app(['switchbot-curtain', '../target'])).toThrow('Choose one');
    expect(readdirSync(root)).toEqual([]);
    app([]);
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).toBe(runExample({ profile: 'custom' }).html);
    expect(html).toContain('Service UUID (optional)');
    expect(html).not.toContain('writeValue');
  });
});

describe('device-specific static review', () => {
  it.each([
    ["const BEACIO_CURTAIN_EXAMPLE = 'switchbot-curtain'", "const BEACIO_CURTAIN_EXAMPLE = 'unknown'", 'curtain_model'],
    ["optionalServices:['cba20d00", "optionalServices:['cba20d01", 'curtain_gatt'],
    ['navigator.bluetooth.requestDevice({', 'unrelated.requestDevice({', 'curtain_gatt'],
    ["getCharacteristic('cba20002", "getCharacteristic('cba20003", 'curtain_gatt'],
    ['await s.rx.startNotifications()', 'await s.rx.readValue()', 'curtain_gatt'],
    ['s.allowed && allow.checked', 'true', 'curtain_consent'],
    ['s.allowed = allow.checked', 's.allowed = true', 'curtain_consent'],
    ['s.allowed = allow.checked', 'allow.checked = true; s.allowed = allow.checked', 'curtain_consent'],
    ['await inspect(s);', 's.tx.writeValueWithoutResponse(packet); await inspect(s);', 'curtain_consent'],
    ['const state = await readStatus(s);\n    display', 'const state = s.info;\n    display', 'curtain_readback'],
    ['const state = await readStatus(s);\n    display', 'const state = await readStatus(other);\n    display', 'curtain_readback'],
    ['!state.motion && state.position === position', 'true', 'curtain_readback'],
  ])('rejects a changed %s in the marked example', (before, after, issue) => {
    const html = sourceTemplate();
    expect(html).toContain(before);
    const report = runVerifyIntegration({ source: html.replace(before, after) });
    expect(report.findings.map(f => f.code)).toContain(issue);
  });
});
