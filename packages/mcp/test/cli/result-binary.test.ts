import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { syntheticBrownfieldFork } from '../support/brownfield-app.js';

const entry = join(import.meta.dirname, '../../dist/cli/index.js');

function run(cwd: string, args: Array<string>, exitCode = 0): unknown {
  const result = spawnSync(process.execPath, [entry, ...args], { cwd, encoding: 'utf8', timeout: 15_000 });
  expect(result.status, result.stderr).toBe(exitCode);
  expect(result.stderr).toBe('');
  expect(result.stdout.trim().split('\n')).toHaveLength(1);
  const object: unknown = JSON.parse(result.stdout);
  expect(object).toMatchObject({ schema: 'beacio.cli.v1', ok: exitCode === 0 });
  return object;
}

function nextArgs(result: unknown) {
  const { next: { argv } } = z.object({
    next: z.object({ argv: z.array(z.string()) }),
  }).parse(result);
  expect(argv[0]).toBe('beacio');
  return argv.slice(1);
}

it.runIf(existsSync(entry))('follows project, device, creation and check actions using the built CLI', () => {
  const root = mkdtempSync(join(tmpdir(), 'beacio-cli-result-'));
  try {
    const initial = run(root, ['--json', 'init', '--agents']);
    expect(initial).toMatchObject({ command: 'init', next: { requiresApproval: true } });
    expect(readdirSync(root)).toEqual([]);
    expect(run(root, nextArgs(initial))).toMatchObject({ command: 'init', changed: true });
    const record = run(root, ['devices', '--json', 'heart-rate']);
    expect(record).toMatchObject({ command: 'devices', profile: { id: 'heart-rate' } });
    const review = run(root, nextArgs(record));
    expect(review).toMatchObject({ command: 'app', profile: 'heart-rate', dryRun: true, created: false });
    expect(readdirSync(root)).toEqual(['AGENTS.md']);
    const created = run(root, nextArgs(review));
    expect(created).toMatchObject({ command: 'app', created: true });
    expect(readdirSync(root).sort()).toEqual(['AGENTS.md', 'index.html']);
    const checked = run(root, nextArgs(created));
    expect(checked).toMatchObject({
      command: 'check', operations: ['central'], status: 'static_only', hardwareVerified: false,
    });
    expect(checked).not.toHaveProperty('peripheral_checks');
    const peripheral_checks = {
      status: 'not_run',
      when_requested: {
        write: { receiver: 'phone', evidence: 'expected_bytes' },
        notify: { receiver: 'subscribed_central', evidence: 'expected_bytes' },
      },
    };
    const missing = run(root, ['check', '--intent', 'peripheral', '--json'], 1);
    expect(missing).toMatchObject({ command: 'check', findings: [{ code: 'unsupported_role' }], peripheral_checks });
    expect(run(root, nextArgs(missing))).toMatchObject({ command: 'guide', api: 'peripheral' });
    writeFileSync(join(root, 'peer.js'), 'window.beacioIOS.peripheral.advertise({});');
    const unresolved = run(root, ['check', '--intent', 'peripheral', '--json']);
    expect(unresolved).toMatchObject({
      status: 'review', operations: ['central'], hardwareVerified: false, peripheral_checks,
      findings: [{ path: 'peer.js', code: 'unverified_link', unlinkedOperations: ['peripheral'] }],
      next: { action: 'review_findings' },
    });
    expect(unresolved).not.toHaveProperty('next.argv');
    expect(run(root, ['app', '--json'], 1)).toMatchObject({ error: { code: 'existing_project' } });
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60_000);

it.runIf(existsSync(entry))('uses findings and revision-bound approval to migrate, then verifies separately', () => {
  const root = syntheticBrownfieldFork('beacio-cli-repair-');
  try {
    const path = join(root, 'js/main.js');
    const original = readFileSync(path, 'utf8');
    const role = ['--intent', 'connect'];
    const failed = run(root, ['--json', 'check', '--brownfield', ...role], 1);
    expect(failed).toMatchObject({
      command: 'check', error: { code: 'issues_found' },
      findings: expect.arrayContaining([expect.objectContaining({ code: 'missing_grant', path: 'js/main.js' })]),
    });
    expect(nextArgs(failed)).toEqual(['migrate', '--dry-run', ...role, '--json']);
    const plan = run(root, nextArgs(failed));
    expect(plan).toMatchObject({ command: 'migrate', changed: false, next: { requiresApproval: true } });
    expect(readFileSync(path, 'utf8')).toBe(original);
    const changed = original + '\n// Edited locally.';
    writeFileSync(path, changed);
    const stale = run(root, nextArgs(plan), 1);
    expect(stale).toMatchObject({ error: { code: 'stale_review' } });
    expect(nextArgs(stale)).toEqual(nextArgs(failed));
    expect(readFileSync(path, 'utf8')).toBe(changed);
    const reviewed = run(root, nextArgs(stale));
    const applied = run(root, nextArgs(reviewed));
    expect(applied).toMatchObject({ command: 'migrate', changed: true });
    expect(nextArgs(applied)).toEqual(['check', '--brownfield', ...role, '--json']);
    expect(run(root, nextArgs(applied))).toMatchObject({ command: 'check', intent: 'connect', findings: [], hardwareVerified: false });
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60_000);
