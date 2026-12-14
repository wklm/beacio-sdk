import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

/**
 * (P8bc follow-up): `beacio init`'s arguments through the real entry
 * point (src/cli/index.ts run as a process, so main()'s exit path is exercised):
 * an unknown option or framework exits 2 with the message on stderr, and
 * `init --help` prints the help, exits 0 and writes nothing.
 */
const ENTRY = join(import.meta.dirname, '..', '..', 'src', 'cli', 'index.ts');
const require = createRequire(import.meta.url);
const TSX_CLI = join(dirname(require.resolve('tsx/package.json')), 'dist', 'cli.mjs');

// Each case starts a cold tsx process: the suite's timeout matches the spawn's own.
describe('beacio init through the CLI entry point', { timeout: 60_000 }, () => {
  let fixtureDir: string;
  const ENTRY_FILE = 'src/main.tsx';
  const ORIGINAL = "console.log('app');\n";

  const run = (...args: Array<string>) =>
    spawnSync(process.execPath, [TSX_CLI, ENTRY, 'init', ...args], {
      cwd: fixtureDir,
      encoding: 'utf8',
      timeout: 60_000,
    });
  const entryUnchanged = () =>
    expect(readFileSync(join(fixtureDir, ENTRY_FILE), 'utf8')).toBe(ORIGINAL);

  beforeEach(() => {
    fixtureDir = mkdtempSync(join(tmpdir(), 'beacio-cli-entry-'));
    writeFileSync(
      join(fixtureDir, 'package.json'),
      JSON.stringify({ dependencies: { react: '^19.0.0', vite: '^7.0.0' } }),
    );
    mkdirSync(join(fixtureDir, 'src'));
    writeFileSync(join(fixtureDir, ENTRY_FILE), ORIGINAL);
  });

  afterEach(() => {
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  it('an unknown option exits 2 with the message on stderr', () => {
    const result = run('--key', 'wbl_x');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Error: Unknown option for init.');
    entryUnchanged();
  });

  it('an unknown framework exits 2 and names the valid ones', () => {
    const result = run('--framework', 'react');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Error: Unknown framework for init');
    expect(result.stderr).toContain('react-vite');
    entryUnchanged();
  });

  it('a missing --framework value exits 2 with its own message', () => {
    const result = run('--framework');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Error: --framework needs a value');
    entryUnchanged();
  });

  it('--framework does not take the next option as its value', () => {
    const result = run('--framework', '--key');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Error: --framework needs a value');
    entryUnchanged();
  });

  it('a repeated --framework exits 2', () => {
    const result = run('--framework', 'react-vite', '--framework', 'vue');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Error: --framework given more than once');
    entryUnchanged();
  });

  for (const flag of ['--help', '-h']) {
    it(`init ${flag} prints the help, exits 0 and writes nothing`, () => {
      const result = run(flag);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('beacio <command> [options]');
      expect(result.stdout).not.toContain('--package=@beacio/mcp ');
      expect(result.stdout).not.toContain('Detecting framework');
      entryUnchanged();
      expect(readdirSync(fixtureDir).sort()).toEqual(['package.json', 'src']);
    });
  }

  it('a valid --framework runs init', () => {
    const result = run('--framework', 'react-vite');
    expect(result.status).toBe(0);
    entryUnchanged();
    expect(result.stdout).toContain('react-vite');
  });
});
