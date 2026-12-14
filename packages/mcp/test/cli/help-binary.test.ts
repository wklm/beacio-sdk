import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { findingSchema } from '../../src/tools/source-analysis.js';
import { failureSchema } from '../../src/errors.js';

const bin = join(import.meta.dirname, '../../dist/cli/index.js');
const secret = 'untrusted-argument';
const page = '<script>navigator.bluetooth.requestDevice({ filters: [] })</script>';

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'beacio-help-'));
  onTestFinished(() => rmSync(cwd, { force: true, recursive: true }));
  writeFileSync(join(cwd, 'index.html'), page);
  return (args: Array<string>, code = 0) => {
    const { stdout, status, stderr } = spawnSync(process.execPath, [bin, ...args], {
      cwd, env: { HOME: cwd, PATH: cwd }, encoding: 'utf8', timeout: 15_000,
    });
    expect(status, args.join(' ')).toBe(code);
    expect(stderr + stdout).not.toContain(secret);
    expect(readdirSync(cwd)).toEqual(['index.html']);
    expect(readFileSync(join(cwd, 'index.html'), 'utf8')).toBe(page);
    if (args.includes('--json')) {
      expect(stderr).toBe('');
      expect(stdout.trim().split('\n')).toHaveLength(1);
    }
    return stdout;
  };
}

it.runIf(existsSync(bin))('serves both forms of help for every advertised command without side effects', () => {
  const run = fixture();
  const root = z.object({
    commands: z.record(z.string(), z.unknown()), exitCodes: z.object({ success: z.literal(0), failure: z.literal(1), usage: z.literal(2) }),
  }).parse(JSON.parse(run(['--json'])));
  for (const command of Object.keys(root.commands)) {
    const help = run([command, '--help']);
    expect(help).toContain(command);
    expect(run([command, '-h'])).toBe(help);
    const json = run([command, '--help', '--json']);
    expect(JSON.parse(json)).toMatchObject({ ok: true });
    expect(run(['--json', command, '-h'])).toBe(json);
  }
}, 90_000);

it.runIf(existsSync(bin))('distinguishes usage from static findings with a typed remedy in JSON', () => {
  const run = fixture();
  for (const args of [[secret], ['check', '--intent', secret], ['init', '--framework', secret], ['migrate', secret], ['share', '--' + secret]]) {
    run(args, 2);
    const response = JSON.parse(run([...args, '--json'], 2));
    expect(failureSchema.parse(response.error && {
      code: response.error.code, message: response.error.message, retry: response.error.retry, docs_url: response.error.docs_url,
    })).toMatchObject({ code: 'invalid_arguments', retry: 'after-change' });
  }
  expect(run(['check', '--intent', 'peripheral'], 1)).toContain('unsupported_role');
  const failure = JSON.parse(run(['check', '--json', '--intent', 'peripheral'], 1));
  const findings = z.array(findingSchema).parse(failure.findings);
  expect(findings.map(f => f.code)).toContain('invalid_options');
  for (const finding of findings) {
    expect(finding.source_url).toBe('https://beacio.com/docs-md/errors.md#' + finding.code);
  }
}, 60_000);
