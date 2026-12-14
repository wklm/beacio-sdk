import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { previewJson } from '../../src/cli/commands/preview.js';
import { shareJson } from '../../src/cli/commands/share.js';
import { cliResult } from '../../src/cli/result.js';

const cli = join(import.meta.dirname, '../../dist/cli/index.js');
const prepare = {
  action: 'stage_public_assets', suggestedDirectory: 'dist', publicAssetsOnly: true,
  singleFile: ['index.html'], message: expect.stringMatching(/copy only index\.html.*AGENTS\.md/i),
};
const review = {
  action: 'review_build', effect: 'read', requiresApproval: false, prepare,
  argv: ['beacio', 'preview', '<directory>', '--json'],
};
const offline = {
  action: 'review_share', effect: 'read', offline: true, requiresApproval: false, requiresApprovalBeforeSharing: true,
};
const handoff = {
  action: 'authorized_https', requiresApproval: true, message: expect.stringMatching(/private or existing.*HTTPS/i),
};
const vector = z.object({ argv: z.array(z.string()) });
const step = z.object({ next: vector });
const fallback = z.object({ sha256: z.string(), next: z.object({ ifUnavailable: vector }) });
let root: string;
let project: string;

beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'beacio-phone-'));
  project = join(root, 'project');
  mkdirSync(project);
  vi.spyOn(process, 'cwd').mockImplementation(() => project);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});

afterEach(() => {
  expect(globalThis.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  rmSync(root, { force: true, recursive: true });
});

function run(argv: Array<string>, code = 0): unknown {
  expect(argv[0]).toBe('beacio');
  expect(argv.at(-1)).toBe('--json');
  expect(argv).not.toContain('--yes');
  expect(argv).not.toContain('--publish');
  const { status, stderr, stdout } = spawnSync(process.execPath, [cli, ...argv.slice(1)], {
    cwd: project, env: { HOME: root, PATH: '' }, shell: false, encoding: 'utf8', timeout: 15_000,
  });
  expect(status, stderr).toBe(code);
  expect(stderr).toBe('');
  expect(stdout.trim().split('\n')).toHaveLength(1);
  expect(stdout).not.toContain(root);
  const result: unknown = JSON.parse(stdout);
  expect(result).toMatchObject({ command: argv[1] === 'preview' ? 'review' : argv[1], ok: code === 0 });
  return result;
}

function stage() {
  mkdirSync(join(project, 'dist'));
  copyFileSync(join(project, 'index.html'), join(project, 'dist', 'index.html'));
}

function reviewShare(parsed: unknown, spa = false) {
  const { sha256, next: { ifUnavailable: { argv } } } = fallback.parse(parsed);
  const expected = ['beacio', 'share', 'dist', ...(spa ? ['--spa'] : [])];
  expect(argv).toEqual([...expected, '--json']);
  const result = run(argv);
  expect(result).toMatchObject({
    schema: 'beacio.cli.v1', public: false, status: 'reviewed', hardwareVerified: false, sha256, spa,
    files: [{ path: 'index.html' }],
    next: { action: 'ask_before_sharing', requiresApproval: true, argv: [...expected, '--yes', sha256, '--json'] },
  });
  expect(result).not.toHaveProperty('url');
  expect(result).not.toHaveProperty('qr');
}

describe.runIf(existsSync(cli))('fresh project to offline share review through the built CLI', () => {
  it('stages a standalone heart-rate app before suggesting a temporary preview', () => {
    const app = run(['beacio', 'app', 'heart-rate', '--json']);
    const checked = run(step.parse(app).next.argv);
    expect(checked).toMatchObject({ status: 'static_only', next: review, hardwareVerified: false });
    const page = run(['beacio', 'preview', '.', '--json']);
    expect(page).toMatchObject({
      valid: true, uploaded: false, hostingEnabled: false, next: { ...handoff, ifUnavailable: { ...offline, prepare } },
    });
    expect(page).not.toHaveProperty('next.argv');
    expect(readdirSync(project)).toEqual(['index.html']);
    expect(run(['beacio', 'share', '.', '--json'], 2)).toMatchObject({ error: { code: 'invalid_arguments' } });
    stage();
    reviewShare(page);
  }, 45_000);

  it('recovers from a project root containing guidance without deleting it or losing the SPA choice', () => {
    const guidance = run(['beacio', 'init', '--agents', '--json']);
    run(step.parse(guidance).next.argv);
    const path = join(project, 'AGENTS.md');
    const original = readFileSync(path, 'utf8');
    const app = run(['beacio', 'app', 'heart-rate', '--json']);
    expect(run(step.parse(app).next.argv)).toMatchObject({ next: review });
    const denied = run(['beacio', 'preview', '.', '--spa', '--json'], 1);
    expect(denied).toMatchObject({
      valid: false, error: { code: 'invalid_build' }, issues: [{ path: 'AGENTS.md' }],
      next: { action: 'review', prepare, argv: ['beacio', 'preview', '<directory>', '--spa', '--json'] },
    });
    expect(denied).not.toHaveProperty('next.ifUnavailable');
    expect(readdirSync(project).sort()).toEqual(['AGENTS.md', 'index.html']);
    stage();
    const page = run(step.parse(denied).next.argv.map(arg => arg === '<directory>' ? 'dist' : arg));
    expect(page).toMatchObject({ next: { ...handoff, ifUnavailable: offline }, files: [{ path: 'index.html' }] });
    expect(page).not.toHaveProperty('next.ifUnavailable.prepare');
    reviewShare(page, true);
    expect(readFileSync(path, 'utf8')).toBe(original);
  }, 45_000);

  it('lets the agent review the custom finder locally and continue without claiming a pass', () => {
    const app = run(['beacio', 'app', 'custom', '--json']);
    const path = join(project, 'index.html');
    const original = readFileSync(path, 'utf8');
    const checked = run(step.parse(app).next.argv);
    expect(checked).toMatchObject({
      status: 'review', hardwareVerified: false, findings: [{ code: 'dynamic_service' }],
      next: { action: 'review_findings', message: expect.stringMatching(/locally/), afterLocalReview: review },
    });
    expect(checked).not.toHaveProperty('next.argv');
    const { next: { afterLocalReview }, recheck } = z.object({ next: z.object({ afterLocalReview: vector }), recheck: vector }).parse(checked);
    stage();
    const page = run(afterLocalReview.argv.map(arg => arg === '<directory>' ? 'dist' : arg));
    reviewShare(page);
    expect(run(recheck.argv)).toEqual(checked);
    expect(readFileSync(path, 'utf8')).toBe(original);
  }, 45_000);
});

it.each([
  'channel.writeValueWithResponse(cmd);',
  'g.getPrimaryService(0x1812);',
  'navigator.bluetooth.requestDevice(',
])('does not continue on another kind of finding %#', async source => {
  const chooser = 'navigator.bluetooth.requestDevice({acceptAllDevices: true, optionalServices: grants});';
  writeFileSync(join(project, 'index.html'), '<script>' + chooser + source + '</script>');
  const result = await cliResult('check', []);
  expect(result).not.toHaveProperty('next.afterLocalReview');
});

it('withholds the optional build review for incomplete or unlinked grants', async () => {
  const chooser = '<script>navigator.bluetooth.requestDevice({acceptAllDevices: true, optionalServices: grants});</script>';
  writeFileSync(join(project, 'index.html'), chooser.repeat(33));
  const truncated = await cliResult('check', []);
  expect(truncated).toMatchObject({ status: 'review', truncated: true, findingCount: 33 });
  expect(truncated).not.toHaveProperty('next.afterLocalReview');
  writeFileSync(join(project, 'index.html'), chooser);
  writeFileSync(join(project, 'unused.js'), 'window.beacioIOS.peripheral.advertise({});');
  const unlinked = await cliResult('check', ['--intent', 'peripheral']);
  expect(unlinked).toMatchObject({ status: 'review', next: { action: 'review_findings' } });
  expect(unlinked).not.toHaveProperty('next.afterLocalReview');
});

it('retains the safe output path and SPA choice without reusing approval on a stale or invalid share', async () => {
  writeFileSync(join(project, 'index.html'), '<main>App</main>');
  stage();
  const argv = ['beacio', 'share', 'dist', '--spa', '--json'];
  const stale = await shareJson(['dist', '--spa', '--yes', 'a'.repeat(64)]);
  expect(stale).toMatchObject({ ok: false, error: { code: 'digest_mismatch' }, next: { argv } });
  writeFileSync(join(project, 'dist', 'AGENTS.md'), 'Private guidance');
  const invalid = await shareJson(['dist', '--spa']);
  expect(invalid).toMatchObject({ ok: false, error: { code: 'invalid_build' }, next: { argv } });
});

it('withholds a public sharing suggestion on a restricted form and keeps local review available', async () => {
  writeFileSync(join(project, 'index.html'), '<main><input autocomplete="cc-number"></main>');
  const page = await previewJson([project]);
  expect(page).toMatchObject({
    ok: true, valid: true, hostingEnabled: false, next: { action: 'authorized_https', reason: 'public-form' },
  });
  expect(page).not.toHaveProperty('next.ifUnavailable');
});

it('withholds private directory names and preserves SPA routing on both share recovery paths', async () => {
  const name = 'private-test-input';
  const dir = join(project, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'index.html'), '<main>App</main>');
  const page = await previewJson([dir, '--spa']);
  const argv = ['beacio', 'share', '<directory>', '--spa', '--json'];
  expect(page).toMatchObject({ next: { ifUnavailable: { ...offline, argv } } });
  expect(JSON.stringify(page)).not.toContain(name);
  const stale = await shareJson([dir, '--spa', '--yes', 'a'.repeat(64)]);
  writeFileSync(join(dir, 'AGENTS.md'), 'Private guidance');
  const invalid = await shareJson([dir, '--spa']);
  for (const [result, code] of [[stale, 'digest_mismatch'], [invalid, 'invalid_build']] as const) {
    expect(result).toMatchObject({
      ok: false, error: { code }, next: { action: 'review', effect: 'read', requiresApproval: false, argv },
    });
    expect(JSON.stringify(result)).not.toContain(name);
    expect(JSON.stringify(result)).not.toContain('--yes');
  }
});
