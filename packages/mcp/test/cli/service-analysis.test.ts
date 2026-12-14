import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cliResult } from '../../src/cli/result.js';
import { patchOutput, runPatchExistingApp } from '../../src/tools/patch-existing-app.js';
import { runVerifyIntegration, verifyOutput } from '../../src/tools/verify-integration.js';

const cli = join(import.meta.dirname, '../../dist/cli/index.js');
const battery = '0000180f-0000-1000-8000-00805f9b34fb';
const choose = `const d = await navigator.bluetooth.requestDevice({ filters: [{namePrefix: 'Tag'}] });
const g = await d.gatt.connect();`;
const use = 'await g.getPrimaryServices(0x180f);';
const writes = 'await channel.writeValueWithResponse(cmd);\n'.repeat(33);
const blocked = choose + '\n' + writes + 'await g.getPrimaryService(0x1812);';
const module = (source: string) => '<script type="module">' + source + '</script>';
const patch = (entry_js: string) => runPatchExistingApp({ entry_js, js_path: 'app.js' });

describe('explicit Web Bluetooth services', () => {
  it('grants only the requested plural service when the local device and server are proven', () => {
    const source = choose + '\n' + use;
    expect(runVerifyIntegration({ source })).toMatchObject({
      status: 'issues_found', findings: [{ code: 'missing_grant', service_uuids: [battery] }],
    });
    const plan = patch(source);
    expect(plan.files_to_edit).toHaveLength(1);
    const [edit] = plan.files_to_edit;
    const fixed = source.slice(0, edit.start) + edit.insert + source.slice(edit.end);
    expect(fixed).toContain(`optionalServices: ["${battery}"]`);
    expect(fixed).toContain("filters: [{namePrefix: 'Tag'}]");
    expect(runVerifyIntegration({ source: fixed }).findings).toEqual([]);
    expect(patch(fixed).files_to_edit).toEqual([]);
  });

  it.each([
    'await g.getPrimaryServices();',
    'await g?.["getPrimaryServices"]?.();',
    '// g.getPrimaryServices(0x1812)',
    'const note = "g.getPrimaryServices(0x1812)";',
  ])('keeps enumeration and inert source free of invented grants %#', text => {
    const source = choose + '\n' + text;
    expect(runVerifyIntegration({ source })).toMatchObject({ status: 'static_only', findings: [] });
    expect(patch(source).files_to_edit).toEqual([]);
  });

  it.each([
    [choose + 'await g.getPrimaryServices(0x1812);', 'blocked_service'],
    [choose + 'await g.getPrimaryService(runtime); await g.getPrimaryServices(0x1812);', 'blocked_service'],
    ['navigator.bluetooth.requestDevice(options); await g.getPrimaryServices(0x1812);', 'blocked_service'],
    [choose + 'navigator.bluetooth.requestDevice({ acceptAllDevices: true }); await g.getPrimaryService(0x1812);', 'blocked_service'],
    [choose + 'await g.getPrimaryServices(runtime);', 'dynamic_service'],
    [choose + 'await g.getPrimaryServices(`vendor-${suffix}`);', 'dynamic_service'],
    [choose + 'await g.getPrimaryServices(`human_interface_device`);', 'blocked_service'],
    [choose + 'await g.getPrimaryServices("unknown-service");', 'invalid_service'],
    [choose + 'await other.getPrimaryServices(0x180f);', 'ambiguous'],
    [choose + 'navigator.bluetooth.requestDevice({ acceptAllDevices: true });' + use, 'ambiguous'],
  ])('keeps excluded, dynamic and unrelated requests out of edits %#', (source, code) => {
    expect(runVerifyIntegration({ source }).findings[0].code).toBe(code);
    expect(patch(source).files_to_edit).toEqual([]);
  });

  it.each([
    ['await g.getPrimaryService(id); await g.getPrimaryService(0x1812);', 'dynamic_service'],
    ['await g.getPrimaryServices(0x1812); navigator.bluetooth.requestDevice(options);', 'ambiguous'],
    ['await g?.["getPrimaryServices"]?.(0x1812); await g.getPrimaryService(dynamic);', 'dynamic_service'],
  ])('retains explicit exclusions even with an unresolved lookup or chooser %#', (operation, review) => {
    const report = runVerifyIntegration({ source: choose + '\n' + operation });
    expect(report.status).toBe('issues_found');
    expect(report.findings[0]).toMatchObject({ code: 'blocked_service', severity: 'error', line: 3 });
    expect(report.findings.map(issue => issue.code)).toContain(review);
  });

  it.each([
    'optionalServices: [configured, 0x1812], acceptAllDevices: true',
    'filters: [{ services: [configured, 0x1812] }]',
    'filters: [{ services: [0x1812] }], ...dynamic',
    'optionalServices: [configured, 0x1812], ...dynamic',
  ])('keeps explicit exclusions in unresolved service lists %#', options => {
    const source = 'navigator.bluetooth.requestDevice({ ' + options + ' });';
    const report = runVerifyIntegration({ source });
    expect(report.status).toBe('issues_found');
    expect(report.findings[0]).toMatchObject({ code: 'blocked_service', severity: 'error' });
    expect(report.findings.length).toBeGreaterThan(1);
    expect(patch(source).files_to_edit).toEqual([]);
  });

  it.each(['getCharacteristic', 'getCharacteristics'])('checks fully excluded %s UUIDs without blocking enumeration or partial exclusions', method => {
    for (const id of ['"serial_number_string"', '`serial_number_string`', '0x2a25', '"00002a25-0000-1000-8000-00805f9b34fb"']) {
      const source = choose + '\nawait service.' + method + '(' + id + ');';
      expect(runVerifyIntegration({ source })).toMatchObject({
        status: 'issues_found', findings: [{ code: 'blocked_characteristic', severity: 'error', line: 3 }],
      });
      expect(patch(source).files_to_edit).toEqual([]);
    }
    const ordinary = choose + '\nawait service.' + method + '(0x2a02); await service.getCharacteristics();';
    expect(runVerifyIntegration({ source: ordinary })).toMatchObject({ status: 'static_only', findings: [] });
  });

  it('keeps errors ahead of per-file limits in both bounded MCP replies', () => {
    const verify = verifyOutput.parse(runVerifyIntegration({ source: blocked }));
    expect(verify.status).toBe('issues_found');
    for (const result of [verify, patchOutput.parse(patch(blocked))]) {
      expect(result).toMatchObject({ truncated: true });
      expect(result.findings).toHaveLength(32);
      expect(result.findings[0]).toMatchObject({ code: 'blocked_service', severity: 'error' });
    }
    const role = runVerifyIntegration({ source: writes, intent: 'peripheral' });
    expect(role.truncated).toBe(true);
    expect(role.findings).toHaveLength(32);
    expect(role.findings[0].code).toBe('unsupported_role');
  });
});

describe('service checks across a browser entry', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'beacio-service-'));
    vi.spyOn(process, 'cwd').mockImplementation(() => root);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  });
  afterEach(() => {
    expect(globalThis.fetch).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  function write(path: string, text: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  it.each(['getPrimaryService', 'getPrimaryServices'])('reviews an imported %s without editing a different file’s chooser', async method => {
    const entry = module("import { read } from './action.js';\n" + choose + '\nawait read(g);');
    write('index.html', entry);
    write('action.js', `export async function read(g) {\n  return g.${method}(0x180f);\n}`);
    expect(await cliResult('check', [])).toMatchObject({
      status: 'review', operations: ['central'], findings: [{
        code: 'ambiguous', severity: 'review', path: 'action.js', line: 2, service_uuids: [battery],
      }], next: { action: 'review_findings' },
    });
    expect(await cliResult('migrate', ['--dry-run'])).toMatchObject({ changed: false, files: [] });
    expect(readFileSync(join(root, 'index.html'), 'utf8')).toBe(entry);
    write('action.js', `export async function read(g) { return g.${method}(0x1812); }`);
    expect(await cliResult('check', [])).toMatchObject({
      ok: false, findings: [{ code: 'blocked_service', path: 'action.js' }], next: { action: 'manual_edit' },
    });
  });

  it('keeps independent inline scopes separate even when their local variable names match', async () => {
    write('index.html', module(choose) + module(use));
    expect(await cliResult('check', [])).toMatchObject({ status: 'review', findings: [{ code: 'ambiguous' }] });
    expect(await cliResult('migrate', [])).toMatchObject({ changed: false, files: [] });
  });

  it('keeps valid sibling diagnostics but never patches a partially parsed page', async () => {
    const broken = module('navigator.bluetooth.requestDevice(');
    const valid = module(choose + '\n' + use);
    const excluded = module('await svc.getCharacteristic(0x2a25);');
    for (const html of [broken + valid + excluded, excluded + valid + broken]) {
      write('index.html', html);
      expect(await cliResult('check', [])).toMatchObject({
        ok: false, errorCount: 2, findingCount: 3, findings: expect.arrayContaining([
          expect.objectContaining({ code: 'blocked_characteristic' }),
          expect.objectContaining({ code: 'missing_grant' }),
          expect.objectContaining({ code: 'syntax' }),
        ]),
      });
      expect(await cliResult('migrate', [])).toMatchObject({ changed: false, files: [] });
    }
  });

  it.each([
    [use, 'ambiguous'],
    ['g.getPrimaryService(runtime);', 'dynamic_service'],
    ['g.getPrimaryServices(0x1812);', 'blocked_service'],
    ['service.getCharacteristic(0x2a25);', 'blocked_characteristic'],
  ])('reports an isolated GATT lookup without claiming a chooser or contradicting the result %#', async (source, code) => {
    write('app.js', source);
    expect(await cliResult('check', [])).toMatchObject({ operations: [], findings: [{ code }] });
    expect(await cliResult('check', ['--intent', 'connect'])).toMatchObject({
      ok: false, operations: [], findings: [{ code: 'unsupported_role' }, { code }],
    });
  });

  it.each(['', 'type="module"'])('follows a literal import in a linked %s event handler and nested module once', async type => {
    write('index.html', module(choose) + `<script ${type} src="./src/entry.js"></script>`);
    write('src/entry.js', "button.onclick = async () => { const m = await import('./action.js?v=1'); m.run(); };");
    write('src/action.js', "export { run } from '../use.js';");
    write('use.js', "import './src/action.js';\nexport async function run() { await c.writeValueWithResponse(cmd); }");
    expect(await cliResult('check', [])).toMatchObject({
      ok: true, status: 'review', findingCount: 1, truncated: false,
      findings: [{ code: 'unguarded_write', path: 'use.js', line: 2 }], next: { action: 'review_findings' },
    });
  });

  it('follows a constant template import in a classic inline handler', async () => {
    write('index.html', module(choose) + '<script>button.onclick = () => import(`./action.js`);</script>');
    write('action.js', 'c.writeValueWithResponse(cmd);');
    expect(await cliResult('check', [])).toMatchObject({
      status: 'review', findings: [{ code: 'unguarded_write', path: 'action.js' }],
    });
  });

  it.each([
    "const hint = \"import('./action.js')\";",
    "// await import('./action.js')",
    "type Action = import('./action.js').Action;",
    'await import(`./${moduleName}.js`);',
    "await import('https://external.example/action.js');",
    "await import('../action.js');",
    "await import('action.js');",
  ])('never follows inert or nonlocal imports %#', async text => {
    write('index.html', module(choose + '\n' + text + '\n'));
    write('action.js', 'c.writeValueWithResponse(cmd);');
    expect(await cliResult('check', [])).toMatchObject({ status: 'static_only', findings: [] });
  });

  it('counts hidden errors and reviews per file before the project limit', async () => {
    write('index.html', module(choose + '\n' + writes) + module('navigator.bluetooth.requestDevice({});').repeat(34));
    const report = await cliResult('check', []);
    expect(report).toMatchObject({ ok: false, findingCount: 67, errorCount: 34, truncated: true });
    if (!('findings' in report)) {throw new Error('Missing findings');}
    expect(report.findings).toHaveLength(32);
    expect(report.findings.every(f => f.severity === 'error')).toBe(true);
    expect(await cliResult('migrate', ['--dry-run'])).toMatchObject({ changed: false, truncated: true });
  });

  it.runIf(existsSync(cli))('prints the real exit status, priority, location and omitted count after a flood of reviews', () => {
    const run = (status: number, json = true) => {
      const result = spawnSync(process.execPath, [cli, 'check', ...(json ? ['--json'] : [])], { cwd: root, encoding: 'utf8', timeout: 15_000 });
      expect(result.status, result.stderr).toBe(status);
      return result.stdout;
    };
    write('index.html', module(blocked));
    const output = JSON.parse(run(1));
    expect(output).toMatchObject({
      ok: false, errorCount: 1, findingCount: 34, truncated: true, status: 'issues_found', next: { action: 'manual_edit' },
    });
    expect(output.findings).toHaveLength(32);
    expect(output.findings[0]).toMatchObject({ code: 'blocked_service', path: 'index.html' });
    expect(run(1, false)).toMatch(/\[error\].*blocked_service[\s\S]*2 .*omitted/);
    write('index.html', module(choose + '\n' + use));
    expect(JSON.parse(run(1))).toMatchObject({ findings: [{ code: 'missing_grant' }], next: { action: 'review_migration' } });
    write('index.html', module(choose + "\nbutton.onclick = async () => { await import('./action.js'); };"));
    write('action.js', 'c.writeValueWithResponse(cmd);');
    expect(JSON.parse(run(0))).toMatchObject({ status: 'review', findings: [{ code: 'unguarded_write', path: 'action.js' }] });
    write('index.html', module(`import { Beacio } from '@beacio/core';
      const ble = new Beacio();
      const d = await ble.requestDevice({acceptAllDevices: true});
      await d.read('battery_service', 'battery_level');
      await d.write(service, write, plugOffBytes);`));
    const sdk = JSON.parse(run(0));
    expect(sdk).toMatchObject({ status: 'review', operations: ['sdk'], next: { action: 'review_findings' } });
    expect(sdk.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'ambiguous', service_uuids: [battery] }),
      expect.objectContaining({ code: 'unguarded_write', line: 5 }),
    ]));
    expect(JSON.stringify(sdk)).not.toContain('plugOffBytes');
  }, 30_000);
});
