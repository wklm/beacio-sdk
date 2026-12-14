import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { app } from '../../src/cli/commands/app.js';
import { init } from '../../src/cli/commands/init.js';
import { previewJson } from '../../src/cli/commands/preview.js';
import { cliResult } from '../../src/cli/result.js';

let root: string;
const logs: Array<string> = [];
const write = (file: string, value: string) => writeFileSync(join(root, file), value);
const read = (file: string) => readFileSync(join(root, file), 'utf8');
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'beacio-metadata-'));
  vi.spyOn(process, 'cwd').mockImplementation(() => root);
  vi.spyOn(console, 'log').mockImplementation(line => { logs.push(String(line)); });
  logs.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { force: true, recursive: true });
});

it.each(['app', 'init'] as const)('%s previews and starts in a workspace containing project metadata', async command => {
  for (const dir of ['.git', '.cursor', '.github']) {mkdirSync(join(root, dir));}
  const files = ['README.md', 'LICENSE', 'LICENSE.txt', '.gitignore', '.cursor/config', 'AGENTS.md', 'CLAUDE.md',
    'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock', 'npm-shrinkwrap.json'];
  for (const file of files) {write(file, 'original');}
  write('package.json', '{"dependencies":{"react":"^19.0.0"}}');
  const before = readdirSync(root);
  expect(await cliResult(command, ['--dry-run'])).toMatchObject({ ok: true, created: false, status: 'proposed' });
  if (command === 'init') {await init(['--dry-run']);} else {app(['--dry-run']);}
  expect(readdirSync(root)).toEqual(before);
  expect(logs.join(' ')).toContain('index.html');
  if (command === 'init') {expect(logs.join(' ')).toContain('init --agents');}
  expect(await cliResult(command, [])).toMatchObject({ ok: true, created: true });
  expect(await cliResult('check', ['--intent', 'connect'])).toMatchObject({ ok: true, operations: ['central'] });
  for (const file of files) {expect(read(file)).toEqual('original');}
  expect(read('package.json')).toEqual('{"dependencies":{"react":"^19.0.0"}}');
});

it.each(['app', 'init'] as const)('starts %s after installing the CLI locally without touching dependencies', async command => {
  write('package.json', '{"devDependencies":{"@beacio/mcp":"*"}}');
  mkdirSync(join(root, 'node_modules', '@beacio', 'mcp'), { recursive: true });
  const dependency = 'node_modules/@beacio/mcp/index.html';
  write(dependency, 'private');
  expect(await cliResult(command, ['--dry-run'])).toMatchObject({ ok: true, created: false, status: 'proposed' });
  expect(readdirSync(root)).toEqual(['node_modules', 'package.json']);
  expect(await cliResult(command, [])).toMatchObject({ ok: true, created: true });
  expect(await cliResult('check', ['--intent', 'connect'])).toMatchObject({ ok: true, operations: ['central'] });
  expect(read(dependency)).toEqual('private');
  expect(await previewJson(['.'])).toMatchObject({ ok: false, error: { code: 'invalid_build' } });
});

it('treats a linked dependency directory as existing work', async () => {
  mkdirSync(join(root, '.deps'));
  symlinkSync(join(root, '.deps'), join(root, 'node_modules'), 'dir');
  expect(await cliResult('app', [])).toMatchObject({ ok: false, error: { code: 'existing_project' } });
});

it.each(['index.html', 'local-work.txt', 'node_modules'])('names %s locally and suggests another directory without leaking arbitrary filenames in JSON', async file => {
  write(file, 'original');
  expect(() => app([])).toThrow(file);
  expect(() => app([])).toThrow('./beacio-app/');
  await init([]);
  expect(logs.join(' ')).toContain(file);
  expect(logs.join(' ')).toContain('./beacio-app/');
  const result = await cliResult('app', []);
  expect(result).toMatchObject({ ok: false, error: { code: 'existing_project', message: expect.stringContaining('./beacio-app/') } });
  const preserved = await cliResult('init', []);
  expect(preserved).toMatchObject({ ok: true, status: 'preserved', created: false });
  for (const report of [result, preserved]) {
    expect(JSON.stringify(report)).not.toContain('local-work.txt');
    if (file === 'index.html') {expect(JSON.stringify(report)).toContain('index.html');}
  }
  expect(readdirSync(root)).toEqual([file]);
  expect(read(file)).toBe('original');
});
