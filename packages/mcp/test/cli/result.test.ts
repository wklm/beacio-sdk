import { deviceProfiles } from '@beacio/core/devices';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cliDescriptions, cliResult } from '../../src/cli/result.js';
import type { CliCommand } from '../../src/cli/result.js';
import { FRAMEWORKS } from '../../src/cli/utils/framework-detect.js';
import { PROFILES, runExample } from '../../src/tools/example.js';
import { INTENTS, runInstallPlan } from '../../src/tools/install-plan.js';
import { runVerifyIntegration } from '../../src/tools/verify-integration.js';
import { syntheticBrownfieldFork } from '../support/brownfield-app.js';

let root: string;
let printed: ReturnType<typeof vi.spyOn>;
const secret = 'private-input-must-stay-local';
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const write = (file: string, text: string) => writeFileSync(join(root, file), text);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'beacio-result-'));
  vi.spyOn(process, 'cwd').mockImplementation(() => root);
  printed = vi.spyOn(console, 'log').mockImplementation(() => { throw new Error('Unexpected console output'); });
  vi.spyOn(console, 'error').mockImplementation(() => { throw new Error('Unexpected console output'); });
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
});

afterEach(() => {
  expect(printed).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('local machine contract', () => {
  const commands: Array<CliCommand> = ['app', 'devices', 'init', 'check', 'migrate'];
  it.each(commands)('describes %s and rejects invalid input without echoing any argument or writing', async command => {
    const help = await cliResult(command, ['-h']);
    expect(help).toMatchObject({
      schema: 'beacio.cli.v1', command, ok: true, help: true, description: expect.any(String),
      actions: expect.any(Object),
    });
    for (const action of Object.values(cliDescriptions[command].actions)) {
      expect(action.argv.slice(0, 2)).toEqual(['beacio', command]);
      expect(action.argv.at(-1)).toBe('--json');
      expect(action.requiresApproval).toBe(action.effect === 'change');
    }
    for (const args of [[secret], ['--help', secret], ['--apply', secret]]) {
      const bad = await cliResult(command, args);
      expect(bad).toMatchObject({
        schema: 'beacio.cli.v1', command, ok: false,
        error: { code: expect.any(String), message: expect.any(String), recovery: expect.stringMatching(/^beacio /) },
      });
      expect(JSON.stringify(bad)).not.toContain(secret);
    }
    expect(readdirSync(root)).toEqual([]);
  });

  it('rejects repeated, incomplete and contradictory options before side effects', async () => {
    const invalid: Array<[CliCommand, Array<string>]> = [
      ['init', ['--agents', '--apply', '--dry-run']],
      ['init', ['--agents', '--apply', '--apply']],
      ['init', ['--agents', '--force', '--force']],
      ['init', ['--agents', '--remove', '--remove']],
      ['init', ['--remove']],
      ['init', ['--force']],
      ['init', ['--agents', '--review', 'a'.repeat(64)]],
      ['init', ['--agents', '--apply', '--review', secret]],
      ['init', ['--framework', secret]],
      ['init', ['--framework', '--dry-run', 'html']],
      ['init', ['--framework']],
      ['init', ['--framework', 'html', '--agents']],
      ['init', ['--apply']],
      ['migrate', ['--apply']],
      ['migrate', ['--intent']],
      ['migrate', ['--intent', secret]],
      ['migrate', ['--intent', 'background', '--intent', 'connect']],
      ['migrate', ['--dry-run', '--intent', 'connect', '--apply', 'a'.repeat(64)]],
      ['migrate', ['--apply', 'a'.repeat(64), '--dry-run']],
      ['migrate', ['--dry-run', '--dry-run']],
      ['app', ['custom', '--dry-run', '--dry-run']],
      ['app', ['custom', '--apply']],
      ['check', ['--brownfield', '--brownfield']],
      ['check', ['--intent']],
      ['check', ['--intent', secret]],
      ['check', ['--intent', '--brownfield', 'connect']],
      ['check', ['--intent', 'background', '--intent', 'connect']],
    ];
    for (const [command, args] of invalid) {
      const result = await cliResult(command, args);
      expect(result).toMatchObject({ command, ok: false, error: { code: 'invalid_arguments' } });
      expect(JSON.stringify(result)).not.toContain(secret);
    }
    expect(readdirSync(root)).toEqual([]);
  });

  it('distinguishes device profiles from runnable examples and offers a custom path', async () => {
    expect(cliDescriptions.devices.arguments.id.enum).toEqual(deviceProfiles.map(p => p.id));
    expect(cliDescriptions.app.arguments.profile.enum).toEqual(PROFILES);
    const index = await cliResult('devices', []);
    expect(index).toMatchObject({
      ok: true, status: 'index',
      profiles: deviceProfiles.map(({ id, name, service }) => ({
        id, name, service, appProfile: PROFILES.find(profile => profile === id) ?? null,
      })),
    });
    for (const profile of deviceProfiles) {
      const result = await cliResult('devices', [profile.id]);
      expect(result).toMatchObject({
        ok: true, profile, notice: expect.any(String),
        next: { argv: ['beacio', 'app', PROFILES.find(name => name === profile.id) ?? 'custom', '--dry-run', '--json'] },
      });
    }
  });

  it.each(PROFILES)('previews and creates exactly the MCP %s page, never replacing an existing file', async profile => {
    const planned = await cliResult('app', [profile, '--dry-run']);
    expect(planned).toMatchObject({
      ok: true, status: 'proposed', created: false, profile, path: 'index.html',
      next: { argv: ['beacio', 'app', profile, '--json'] },
    });
    expect(readdirSync(root)).toEqual([]);
    const created = await cliResult('app', [profile]);
    const { html, preconditions, spec_citations, source_url, peer_test } = runExample({ profile });
    for (const result of [planned, created]) {
      if (peer_test) {expect(result).toHaveProperty('peer_test', peer_test);}
      else {expect(result).not.toHaveProperty('peer_test');}
    }
    expect(created).toMatchObject({
      ok: true, status: 'created', created: true, dryRun: false, path: 'index.html',
      preconditions, spec_citations, source_url, simulationOnly: profile === 'lock',
      next: { action: profile === 'lock' ? 'test_simulation' : 'check' },
    });
    expect(created).not.toHaveProperty('html');
    expect(created).not.toHaveProperty('code');
    if (profile !== 'lock') {
      const intent = profile === 'beacon' ? 'beacons' : profile === 'peripheral-chat' ? 'peripheral' : 'connect';
      expect(created).toMatchObject({ next: {
        effect: 'read', requiresApproval: false, argv: ['beacio', 'check', '--intent', intent, '--json'],
      } });
      expect(await cliResult('check', ['--intent', intent])).toMatchObject({ ok: true, intent, hardwareVerified: false });
    }
    expect(await cliResult('app', [])).toMatchObject({ ok: false, error: { code: 'existing_project' } });
    expect(read('index.html')).toEqual(html);
  });
});

describe('check --intent', () => {
  it.each([
    ['background', 'connect({deviceId})', ['connection']],
    ['programs', 'connect({deviceId, program})', ['connection', 'programs']],
    ['alerts', 'subscribe(options)', ['notifications']],
    ['beacons', 'scan(options)', ['beacons']],
  ] as const)('recognizes the %s manager alias in the CLI and MCP', async (intent, method, operations) => {
    const source = 'const sync = window.beacioIOS.backgroundSync; await sync.' + method;
    write('index.html', '<script type="module">' + source + '</script>');
    const expected = { status: 'static_only', operations, findings: [] };
    const report = runVerifyIntegration({ source, intent });
    expect(report).toMatchObject(expected);
    expect(report).not.toHaveProperty('peripheral_checks');
    expect(await cliResult('check', ['--intent', intent])).toMatchObject({
      ...expected, ok: true, hardwareVerified: false, next: { action: 'review_build' },
    });
  });

  it.each(INTENTS)('uses the same evidence for %s in the CLI and MCP', async intent => {
    expect(cliDescriptions.check.arguments['--intent'].enum).toContain(intent);
    const plan = runInstallPlan({ intent });
    const html = plan.actions.files_to_edit[0]?.insert;
    const source = html ?? plan.code_snippet;
    write(html ? 'index.html' : 'client.js', source);
    const reference = runVerifyIntegration({ source, intent });
    const project = await cliResult('check', ['--intent', intent, '--brownfield']);
    expect(project).toMatchObject({
      ok: true, intent, status: reference.status, operations: reference.operations,
      hardwareVerified: false, errorCount: 0,
    });
    expect(reference.checks[0].command).toBe('beacio check --intent ' + intent + ' --json');
  });

  it('distinguishes a foreground connection from background work and preserves the exact recheck command', async () => {
    write('index.html', runExample({ profile: 'heart-rate' }).html);
    const check = ['--brownfield', '--intent', 'background'];
    expect(await cliResult('check', check)).toMatchObject({
      ok: false, intent: 'background', status: 'issues_found', operations: ['central'],
      findings: [{ code: 'unsupported_role', severity: 'error' }],
      next: { action: 'review_guide', argv: ['beacio', 'guide', 'backgroundSync', '--json'] },
      recheck: { argv: ['beacio', 'check', ...check, '--json'] },
    });
    write('session.js', 'const sync = window.beacioIOS.backgroundSync; sync.requestBackgroundConnection({deviceId});');
    expect(await cliResult('check', check)).toMatchObject({
      ok: true, intent: 'background', status: 'review', operations: ['central'],
      findings: [{ path: 'session.js', code: 'unverified_link', severity: 'review', unlinkedOperations: ['connection'] }],
      next: { action: 'review_findings' },
      recheck: { argv: ['beacio', 'check', ...check, '--json'] },
    });
    write('index.html', read('index.html').replace('</html>', '<script src="./session.js"></script></html>'));
    expect(await cliResult('check', check)).toMatchObject({
      ok: true, intent: 'background', hardwareVerified: false, status: 'static_only', operations: ['central', 'connection'],
      next: { action: 'review_build', argv: ['beacio', 'preview', '<directory>', '--json'] },
    });
    expect(await cliResult('check', ['--intent', 'programs'])).toMatchObject({
      ok: false, next: { argv: ['beacio', 'guide', 'programs', '--json'] },
    });
    expect(await cliResult('check', ['--intent', 'peripheral'])).toMatchObject({
      ok: false, next: { argv: ['beacio', 'guide', 'peripheral', '--json'] },
    });
  });
});

describe('project decisions', () => {
  it('previews a starter without writing, creates once, then preserves the project', async () => {
    expect(cliDescriptions.init.arguments['--framework'].enum).toEqual(FRAMEWORKS);
    expect(await cliResult('init', ['--dry-run', '--framework', 'html'])).toMatchObject({
      ok: true, mode: 'project', status: 'proposed', entryFile: 'index.html', dryRun: true, created: false,
    });
    expect(readdirSync(root)).toEqual([]);
    expect(await cliResult('init', [])).toMatchObject({ ok: true, status: 'created', created: true });
    expect(await cliResult('init', [])).toMatchObject({
      ok: true, status: 'preserved', created: false, framework: 'html', operations: ['central'],
    });
    expect(read('index.html')).toBe(runExample({ profile: 'custom' }).html);
  });

  it('preserves existing guidance, shows just the addition and appends exactly once', async () => {
    const initial = '# Team\r\n' + secret;
    write('AGENTS.md', initial);
    const before = await cliResult('init', ['--agents']);
    expect(before).toMatchObject({
      ok: true, mode: 'guidance', status: 'proposed', path: 'AGENTS.md', dryRun: true, changed: false,
      next: { requiresApproval: true, argv: ['beacio', 'init', '--agents', '--apply', '--review', expect.stringMatching(/^[a-f0-9]{64}$/), '--json'] },
    });
    if (!('addition' in before)) {throw new Error('Expected only the proposed addition');}
    expect(JSON.stringify(before)).not.toContain(secret);
    expect(read('AGENTS.md')).toBe(initial);
    const approved = ['--agents', '--apply'];
    expect(await cliResult('init', approved)).toMatchObject({ ok: false, error: { code: 'review_required' } });
    expect(read('AGENTS.md')).toBe(initial);
    if (!before.sha256) {throw new Error('Missing digest');}
    expect(await cliResult('init', [...approved, '--review', before.sha256])).toMatchObject({ ok: true, changed: true, status: 'appended' });
    expect(await cliResult('init', approved)).toMatchObject({ ok: true, changed: false, status: 'preserved' });
    expect(read('AGENTS.md')).toBe(initial + before.addition);
  });

  it('keeps linked and malformed project data out of errors and preserves files', async () => {
    const malformed = '{ "name": ' + secret;
    write('package.json', malformed);
    symlinkSync(join(root, 'package.json'), join(root, 'AGENTS.md'));
    for (const args of [[], ['--agents', '--apply']]) {
      const result = await cliResult('init', args);
      expect(result).toMatchObject({ ok: false, error: { code: 'project_error' } });
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(JSON.stringify(result)).not.toContain(root);
    }
    expect(read('package.json')).toBe(malformed);
  });

  it('distinguishes unresolved local checks from hardware and keeps paths bounded', async () => {
    write('client.js', 'navigator.bluetooth.requestDevice(options)');
    expect(await cliResult('check', [])).toMatchObject({
      ok: true, hardwareVerified: false, status: 'review', operations: ['central'], errorCount: 0,
      findings: [{ path: 'client.js', code: 'ambiguous', line: 1 }],
      next: { action: 'review_findings' },
    });
    const unsafe = 'a'.repeat(64) + '.js';
    write(unsafe, 'navigator.bluetooth.requestDevice({})');
    const result = await cliResult('check', ['--brownfield']);
    expect(result).toMatchObject({
      ok: false, hardwareVerified: false, status: 'issues_found', errorCount: 1,
      findings: [{ path: '[local file]', code: 'invalid_options' }, { code: 'ambiguous' }],
    });
    expect(JSON.stringify(result)).not.toContain(unsafe);
  });

  it('keeps a blocking finding visible in a bounded reply even after many reviews', async () => {
    for (let i = 0; i < 105; i++) {write(i + '.js', 'navigator.bluetooth.requestDevice(options)');}
    write('z.js', 'navigator.bluetooth.requestDevice({})');
    const result = await cliResult('check', []);
    expect(result).toMatchObject({ ok: false, errorCount: 1, truncated: true, findingCount: 106 });
    if (!('findings' in result)) {throw new Error('Missing local findings');}
    expect(result.findings).toHaveLength(100);
    expect(result.findings[0]).toMatchObject({ code: 'invalid_options', path: 'z.js' });
  });
});

describe('local migration approval', () => {
  it('ties approval to this project, each inspected source and the actual change plan', async () => {
    const a = syntheticBrownfieldFork('beacio-review-');
    const b = syntheticBrownfieldFork('beacio-other-');
    const previous = root;
    try {
      root = a;
      const script = read('js/main.js');
      const html = read('index.html');
      const review = await cliResult('migrate', []);
      expect(review).toMatchObject({
        ok: true, dryRun: true, status: 'proposed', changed: false, sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        files: [{ path: 'js/main.js', edits: expect.any(Array) }],
        next: { requiresApproval: true },
      });
      expect(await cliResult('migrate', ['--dry-run'])).toEqual(review);
      expect(read('js/main.js')).toBe(script);
      if (!('sha256' in review) || !review.sha256) {throw new Error('Missing digest');}
      const args = ['--apply', review.sha256];
      const stale = { ok: false, error: { code: 'stale_review' } };
      root = b;
      expect(await cliResult('migrate', args)).toMatchObject(stale);
      expect(read('js/main.js')).toBe(script);
      root = a;
      write('index.html', html + '<!-- changed -->');
      expect(await cliResult('migrate', args)).toMatchObject(stale);
      expect(read('js/main.js')).toBe(script);
      write('index.html', html);
      write('js/main.js', script + '// ' + secret);
      expect(await cliResult('migrate', args)).toMatchObject(stale);
      expect(read('js/main.js')).toBe(script + '// ' + secret);
      const refreshed = await cliResult('migrate', []);
      expect(JSON.stringify(refreshed)).not.toContain(secret);
      if (!('sha256' in refreshed) || !refreshed.sha256) {throw new Error('Missing refreshed digest');}
      const approved = ['--apply', refreshed.sha256];
      expect(await cliResult('migrate', approved)).toMatchObject({ ok: true, dryRun: false, changed: true, status: 'applied' });
      expect(await cliResult('migrate', approved)).toMatchObject(stale);
      expect(await cliResult('migrate', [])).toMatchObject({ ok: true, status: 'unchanged', sha256: null, files: [] });
      expect(await cliResult('check', ['--brownfield'])).toMatchObject({ ok: true, status: 'static_only', findings: [] });
    } finally {
      root = previous;
      for (const dir of [a, b]) {rmSync(dir, { recursive: true, force: true });}
    }
  });

  it('separates unavailable and unsupported entries from an actual migration', async () => {
    expect(await cliResult('migrate', [])).toMatchObject({ ok: true, status: 'no_entry', changed: false });
    write('index.html', Array.from({ length: 16 }, (_, i) => '<script src="' + i + '.js"></script>').join(''));
    expect(await cliResult('migrate', [])).toMatchObject({ ok: false, error: { code: 'too_many_scripts' } });
    write('index.html', '');
    expect(await cliResult('migrate', [])).toMatchObject({ ok: false, error: { code: 'unreadable' } });
  });
});
