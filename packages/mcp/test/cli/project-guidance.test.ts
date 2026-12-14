import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { cliResult } from '../../src/cli/result.js';

const entry = join(import.meta.dirname, '../../dist/cli/index.js');
const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as { version: string };
const secret = 'private team instructions';
const previewSchema = z.object({
  files: z.array(z.object({ path: z.string(), clients: z.array(z.string()), addition: z.string() })),
  next: z.object({ argv: z.array(z.string()), effect: z.literal('change'), requiresApproval: z.literal(true) }),
});
let root: string;
let cwd: string;
const put = (file: string, value: string) => writeFileSync(join(root, file), value);
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const run = async (...args: Array<string>) => {
  const result = await cliResult('init', ['--agents', ...args]);
  expect(JSON.stringify(result)).not.toContain(secret);
  expect(JSON.stringify(result)).not.toContain(root);
  return result;
};
const review = async (...args: Array<string>) => {
  const plan = previewSchema.parse(await run(...args));
  expect(plan.next.argv.slice(0, 3)).toEqual(['beacio', 'init', '--agents']);
  expect(plan.next.argv.at(-1)).toBe('--json');
  return { files: plan.files, apply: () => run(...plan.next.argv.slice(3, -1)) };
};

async function approve(...args: Array<string>) {
  const { next } = previewSchema.pick({ next: true }).parse(await run(...args));
  return run(...next.argv.slice(3, -1));
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'beacio-guidance-'));
  cwd = root;
  vi.spyOn(process, 'cwd').mockImplementation(() => cwd);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { force: true, recursive: true });
});

describe('project guidance', () => {
  it.each(['', 'abc', 'abc\n', 'abc\r\n', 'abc  \r\n\r\n', '\ufeffline\r\nline  '])('round-trips an existing CLAUDE.md containing %j', async original => {
    put('CLAUDE.md', original);
    const plan = await review();
    expect(plan.files).toMatchObject([{ path: 'CLAUDE.md', clients: ['Claude Code'] }]);
    const addition = plan.files[0].addition;
    expect(Buffer.byteLength(addition)).toBeLessThan(2000);
    expect(addition).toContain('<!-- beacio:begin v=' + pkg.version + ' -->');
    expect(addition).toContain('<!-- beacio:end -->');
    expect(addition).toContain('npx --yes --package=@beacio/mcp@' + pkg.version + ' beacio');
    expect(read('CLAUDE.md')).toEqual(original);
    expect(await plan.apply()).toMatchObject({ ok: true, changed: true });
    expect(await run('--apply')).toMatchObject({ ok: true, changed: false });
    expect(read('CLAUDE.md')).toEqual(original + addition);
    expect(await run('--remove')).toMatchObject({ ok: true, changed: false, next: { requiresApproval: true } });
    expect(read('CLAUDE.md')).toEqual(original + addition);
    expect(await approve('--remove')).toMatchObject({ ok: true, status: 'removed' });
    expect(readdirSync(root)).toEqual(['CLAUDE.md']);
    expect(read('CLAUDE.md')).toEqual(original);
  });

  it('creates only AGENTS.md at the worktree root and removes the file only when nothing else remains', async () => {
    put('.git', 'gitdir: ../repo');
    cwd = join(root, 'sub', 'app');
    mkdirSync(cwd, { recursive: true });
    const plan = await review();
    expect(plan.files).toMatchObject([{ path: '../../AGENTS.md' }]);
    await plan.apply();
    expect(readdirSync(cwd)).toEqual([]);
    expect(read('AGENTS.md')).toBe(plan.files[0].addition);
    await approve('--remove');
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
    await approve();
    put('AGENTS.md', read('AGENTS.md') + secret + '\n');
    await approve('--remove');
    expect(read('AGENTS.md')).toBe(secret + '\n');
  });

  it('does not inspect instructions above a Git root or outside a non-Git project', async () => {
    put('AGENTS.md', secret);
    cwd = join(root, 'work');
    mkdirSync(cwd);
    for (const git of [false, true]) {
      if (git) {mkdirSync(join(cwd, '.git'));}
      await approve();
      expect(read('AGENTS.md')).toBe(secret);
      expect(read('work/AGENTS.md')).toContain('beacio:begin');
      await approve('--remove');
    }
  });

  it('previews every physical file once, including imports and aliases across ancestor directories', async () => {
    mkdirSync(join(root, '.git'));
    cwd = join(root, 'src', 'sub');
    mkdirSync(cwd, { recursive: true });
    put('AGENTS.md', secret);
    put('CLAUDE.md', '@AGENTS.md\n');
    put('src/AGENTS.md', 'Local');
    symlinkSync('AGENTS.md', join(root, 'src/CLAUDE.md'));
    put('src/sub/CLAUDE.md', 'Nested');
    const plan = await review();
    expect(plan.files.map(file => file.path).sort()).toEqual(['../../AGENTS.md', '../AGENTS.md', 'CLAUDE.md']);
    await plan.apply();
    for (const { path, addition } of plan.files) {
      expect(readFileSync(join(cwd, path), 'utf8').endsWith(addition)).toBe(true);
    }
    expect(read('CLAUDE.md')).toBe('@AGENTS.md\n');
    expect(read('src/CLAUDE.md')).toBe(read('src/AGENTS.md'));
    await approve('--remove');
    expect(read('AGENTS.md')).toBe(secret);
    expect(read('src/CLAUDE.md')).toBe('Local');
    expect(read('src/sub/CLAUDE.md')).toBe('Nested');
  });

  it('replaces only an older managed region and rejects interposed changes, including a version change', async () => {
    put('AGENTS.md', secret);
    await approve();
    const original = read('AGENTS.md') + 'After\n';
    const older = original.replace('v=' + pkg.version, 'v=1.0.0');
    put('AGENTS.md', older);
    expect(await run()).toMatchObject({ ok: false, status: 'stale', error: { code: 'stale_guidance' } });
    const plan = await review();
    put('AGENTS.md', older.replace('v=1.0.0', 'v=1.0.1'));
    expect(await plan.apply()).toMatchObject({ ok: false, error: { code: 'stale_review' } });
    expect(read('AGENTS.md')).toBe(older.replace('v=1.0.0', 'v=1.0.1'));
    expect(await approve()).toMatchObject({ ok: true, status: 'updated' });
    expect(read('AGENTS.md')).toBe(original);
    const edited = original.replace('navigator.bluetooth', secret);
    put('AGENTS.md', edited);
    for (const args of [[], ['--apply'], ['--remove', '--apply']]) {
      expect(await run(...args)).toMatchObject({ ok: false, error: { code: 'edited_guidance' } });
      expect(read('AGENTS.md')).toBe(edited);
    }
    const forced = await review('--force');
    expect(read('AGENTS.md')).toBe(edited);
    await forced.apply();
    expect(read('AGENTS.md')).toBe(original);
  });

  it.each(['file', 'content'])('rejects approval if a %s changes after the preview', async kind => {
    put('AGENTS.md', secret);
    const plan = await review();
    const file = kind === 'file' ? 'CLAUDE.md' : 'AGENTS.md';
    put(file, 'changed');
    expect(await plan.apply()).toMatchObject({ ok: false, error: { code: 'stale_review' } });
    expect(read(file)).toEqual('changed');
    expect(read('AGENTS.md')).not.toContain('beacio:begin');
  });

  it('migrates only intact legacy blocks without force and preserves bytes outside the original markers', async () => {
    const legacy = [
      '<!-- beacio BLE guidance -->',
      '## Bluetooth Low Energy',
      '',
      'On iPhone and iPad, beacio enables standard Web Bluetooth in Safari. Use the existing navigator.bluetooth flow and keep native browser support. An SDK is optional.',
      'See https://beacio.com/docs-md/quickstart.md for tap activation, service grants and Safari setup.',
      'Consider background connections, alerts, beacons, bounded programs and advertising a GATT service from the phone when they fit the goal. See https://beacio.com/docs-md/premium.md for requirements and teardown.',
      'Keep device data local. Use documented protocols and confirm writes. Test on hardware before claiming a live result.',
      '<!-- end beacio BLE guidance -->',
      '',
    ].join('\r\n');
    const prefix = secret + '\r\n\r\n';
    const suffix = 'Other instructions';
    put('AGENTS.md', prefix + legacy.replace('Safari', secret) + suffix);
    expect(await run('--apply')).toMatchObject({ ok: false, error: { code: 'edited_guidance' } });
    put('AGENTS.md', prefix + legacy + suffix);
    expect(await approve()).toMatchObject({ ok: true, status: 'updated' });
    expect(await approve('--remove')).toMatchObject({ ok: true, status: 'removed' });
    expect(read('AGENTS.md')).toEqual(prefix + suffix);
  });

  it.runIf(existsSync(entry))('rejects a reviewed command on a different CLI release before writing', () => {
    const cli = join(root, 'cli');
    cpSync(join(import.meta.dirname, '../../dist'), join(cli, 'dist'), { recursive: true });
    symlinkSync(join(import.meta.dirname, '../../../../node_modules'), join(root, 'node_modules'), 'dir');
    symlinkSync(join(import.meta.dirname, '../../node_modules'), join(cli, 'node_modules'), 'dir');
    cwd = join(root, 'site');
    mkdirSync(cwd);
    put('site/AGENTS.md', secret);
    const execute = (version: string, args: Array<string>, status: number): unknown => {
      put('cli/package.json', JSON.stringify({ type: 'module', version }));
      const result = spawnSync(process.execPath, [join(cli, 'dist/cli/index.js'), ...args], { cwd, encoding: 'utf8', timeout: 15_000 });
      expect(result.status, result.stderr).toBe(status);
      expect(result.stdout + result.stderr).not.toContain(secret);
      return JSON.parse(result.stdout);
    };
    const preview = previewSchema.parse(execute('0.1.0', ['init', '--agents', '--json'], 0));
    expect(execute('0.1.1', preview.next.argv.slice(1), 1)).toMatchObject({ error: { code: 'stale_review' } });
    expect(read('site/AGENTS.md')).toBe(secret);
  }, 40_000);

  it.each([
    '<!-- beacio BLE guidance -->',
    '<!-- end beacio BLE guidance -->',
    '<!-- beacio:begin v=2.2.4 -->',
    '<!-- beacio:end -->',
    '<!-- beacio:begin v=2.2.4 -->\n<!-- beacio:begin v=1.0.0 -->\n<!-- beacio:end -->',
  ])('refuses malformed markers with a line number before changing any target', async marker => {
    put('AGENTS.md', secret);
    put('CLAUDE.md', secret + '\r\n' + marker);
    const result = await run('--apply', '--force');
    expect(result).toMatchObject({
      ok: false, error: { code: 'invalid_guidance', message: expect.stringMatching(/CLAUDE\.md.*line [23]/) },
    });
    expect(read('AGENTS.md')).toBe(secret);
    expect(read('CLAUDE.md')).toBe(secret + '\r\n' + marker);
  });

  it.each(['outside', 'hardlink', 'oversize', 'directory', 'dangling', 'invalid_utf8'])('does not change any file on an unsafe %s target', async kind => {
    put('AGENTS.md', secret);
    mkdirSync(join(root, 'other'));
    put('other/AGENTS.md', secret);
    const name = join(root, 'CLAUDE.md');
    if (kind === 'outside') {symlinkSync('other/AGENTS.md', name);}
    if (kind === 'hardlink') {linkSync(join(root, 'other/AGENTS.md'), name);}
    if (kind === 'oversize') {put('CLAUDE.md', 'x'.repeat(256 * 1024 + 1));}
    if (kind === 'directory') {mkdirSync(name);}
    if (kind === 'dangling') {symlinkSync('absent', name);}
    if (kind === 'invalid_utf8') {writeFileSync(name, Buffer.from([255]));}
    expect(await run('--force', '--apply')).toMatchObject({ ok: false, error: { code: 'project_error' } });
    expect(read('AGENTS.md')).toBe(secret);
    expect(read('other/AGENTS.md')).toBe(secret);
  });

  it('indexes matching installed SDK documentation and falls back when versions differ', async () => {
    const core = 'node_modules/@beacio/core/';
    mkdirSync(join(root, core), { recursive: true });
    put(core + 'README.md', secret);
    put(core + 'AGENTS.md', secret);
    put(core + 'package.json', JSON.stringify({ name: '@beacio/core', version: pkg.version }));
    expect((await review()).files[0].addition).toContain(core + 'README.md');
    put(core + 'package.json', JSON.stringify({ name: '@beacio/core', version: '0.1.0' }));
    expect((await review()).files[0].addition).toContain('https://beacio.com/docs-md/quickstart.md');
  });

  it.runIf(existsSync(entry))('distinguishes current, stale and malformed blocks in the built CLI', () => {
    const invoke = (args: Array<string>, status = 0) => {
      const result = spawnSync(process.execPath, [entry, 'init', '--agents', ...args], { cwd, encoding: 'utf8', timeout: 15_000 });
      expect(result.status, result.stderr).toBe(status);
      expect(result.stdout + result.stderr).not.toContain(secret);
      return result.stdout + result.stderr;
    };
    put('CLAUDE.md', secret + '\r\n');
    const reviewed = (args: Array<string>, status = 0) => {
      const result = JSON.parse(invoke([...args, '--json'], status));
      return previewSchema.pick({ next: true }).parse(result).next.argv.slice(3, -1);
    };
    expect(invoke(['--apply'], 1)).toContain('--review');
    expect(invoke(reviewed([]))).toMatch(/CLAUDE\.md[\s\S]*--remove/);
    expect(invoke([])).toContain('already current');
    put('CLAUDE.md', read('CLAUDE.md').replace('v=' + pkg.version, 'v=1.0.0'));
    expect(invoke([], 1)).toContain('--apply');
    expect(JSON.parse(invoke(['--json'], 1))).toMatchObject({ status: 'stale' });
    expect(JSON.parse(invoke([...reviewed([], 1), '--json']))).toMatchObject({ status: 'updated' });
    expect(invoke(['--remove', '--apply'], 1)).toContain('--review');
    invoke(reviewed(['--remove']));
    expect(read('CLAUDE.md')).toBe(secret + '\r\n');
    put('CLAUDE.md', secret + '\n<!-- beacio:end -->');
    expect(invoke(['--apply'], 1)).toContain('line 2');
  }, 60_000);
});
