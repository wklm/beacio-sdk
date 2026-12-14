import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { jsonCommand } from '../../src/cli/discovery.js';
import { runInstallPlan, safariCapabilities } from '../../src/tools/install-plan.js';
import { guideSchema, runIOSExtrasGuide } from '../../src/tools/ios-extras-guide.js';
import { runVerifyIntegration } from '../../src/tools/verify-integration.js';

const entry = join(import.meta.dirname, '../../dist/cli/index.js');
const schema = 'beacio.cli.v1';
const mode = z.object({
  api: z.string(), method: z.string(), intent: z.string(), description: z.string(), argv: z.array(z.string()),
});
const discovery = z.object({
  schema: z.literal(schema), command: z.literal('help'), ok: z.literal(true), version: z.string(),
  invocation: z.strictObject({
    argv0: z.literal('beacio'), reuseLauncher: z.literal(true), argsStartIndex: z.literal(1),
    cwd: z.literal('app-root'), shell: z.literal(false),
  }),
  commands: z.record(z.string(), z.object({ description: z.string(), argv: z.array(z.string()) })),
  platform: z.object({ extras: z.array(mode), setup: z.url(), quickstart: z.url() }),
});
const detail = z.object({
  schema: z.literal(schema), ok: z.literal(true), command: z.literal('guide'),
  api: z.string(), intent: z.string(), method: z.string(), example: z.string().min(1),
  fallback: z.string().min(1), teardown: z.string().min(1), source_url: z.url(),
});

describe('one local discovery request', () => {
  it('lists every project operation and returns matching structured help without writing files', async () => {
    const root = await jsonCommand(['--json'], 'test');
    const { commands } = discovery.parse(root);
    expect(root).toEqual(await jsonCommand(['--help', '--json'], 'test'));
    expect(root).toEqual(await jsonCommand(['--json', '-h'], 'test'));
    expect(Object.keys(commands).sort()).toEqual(['app', 'check', 'devices', 'guide', 'init', 'migrate', 'preview', 'report', 'share']);
    for (const [command, descriptor] of Object.entries(commands)) {
      expect(descriptor.argv).toEqual(['beacio', command, '--help', '--json']);
      const response = await jsonCommand(descriptor.argv.slice(1), 'test');
      expect(response).toMatchObject(command === 'preview'
        ? { ok: true, command: 'help', schema: 'beacio.preview.v1', hostingEnabled: false }
        : { ok: true, command, schema, help: true });
    }
  });

  it('aligns the offline guides with the MCP role, method and working example', async () => {
    const plan = runInstallPlan();
    const { platform } = discovery.parse(await jsonCommand(plan.delivery.discover.slice(1), 'test'));
    expect(plan.delivery).toMatchObject({
      publishRequiresApproval: true, hostingEnabled: false, review: ['beacio', 'preview', '<directory>', '--json'],
    });
    expect(platform.extras).toHaveLength(7);
    for (const [intent, , api, method] of safariCapabilities) {
      const row = platform.extras.find(entry => entry.api === api)!;
      expect(row).toMatchObject({ intent, method });
      const guide = detail.parse(await jsonCommand(row.argv.slice(1), 'test'));
      expect(guide).toMatchObject({ api, intent, method });
      const request = runInstallPlan({ intent });
      expect(request.delivery.check).toEqual(['beacio', 'check', '--intent', intent, '--json']);
      expect(request.capabilities[0]).toMatchObject({
        intent, api, method, fallback: guide.fallback, teardown: guide.teardown, source_url: guide.source_url,
      });
      if (api !== 'scan') {expect(guide.example).toBe(runIOSExtrasGuide({ api }).example);}
      if (api !== 'liveActivity') {
        const check = runVerifyIntegration({ source: guide.example, intent });
        expect(check.findings.filter(f => f.severity === 'error')).toEqual([]);
      }
    }
  });

  it('discovers optional notification-triggered writes without adding any to the starter', async () => {
    const root = discovery.parse(await jsonCommand(['--json'], 'test'));
    const role = root.platform.extras.find(entry => entry.intent === 'background')!;
    expect(role.description).toMatch(/rule.*GATT notification/);
    expect(runInstallPlan({ intent: 'background' }).capabilities[0].goal).toBe(role.description);
    const out = guideSchema.parse(await jsonCommand(role.argv.slice(1), 'test'));
    expect(out).toEqual(runIOSExtrasGuide({ api: 'backgroundSync' }));
    expect(out.rule).toMatchObject({
      option_type: 'BackgroundRuleInit', requires_gesture: true, requires_separate_consent: true, automatic_retry: false,
      consent: expect.stringMatching(/critical writes manual/),
      setup: expect.stringMatching(/Connect tap.*startNotifications.*deviceId, rule.*without program/),
      recovery: expect.stringMatching(/SecurityError.*fresh Offer tap.*device.*live characteristics.*resubscribe/),
      buffers: expect.stringMatching(/1–32 byte BufferSource.*when\.dataPrefix.*1–8 distinct BufferSource.*send\.values.*1–512 bytes/),
      trigger: expect.stringMatching(/when\.dataPrefix.*send\.values/),
      limits: expect.stringMatching(/another run/),
      fallback: expect.stringMatching(/background rules starts with iOS 26 and iPadOS 26.*registration.rule/),
      status: expect.stringMatching(/denied replacement.*older rule active/),
      teardown: expect.stringMatching(/unregister\(\).*Stop in beacio/),
    });
    expect(out.rule?.setup).toMatch(/rule\.setup.*permission.*from the page.*same writes.*fresh approval/);
    expect(out.rule?.buffers).toMatch(/rule\.setup.*1–8 writes.*characteristic, value, response\?.*1–512 bytes/);
    expect(out.rule?.recovery).toContain('Never retry the offer automatically');
    expect(out.rule?.recovery).toMatch(/safe to repeat.*companion.*in order.*reconnect.*service changes.*app restart/);
    expect(out.rule?.recovery).toMatch(/device error.*retry from the first write.*same connection/);
    expect(out.example).not.toMatch(/\brule\s*[:,}]|\.writeValue/);
    expect(runIOSExtrasGuide({ api: 'notifications' })).not.toHaveProperty('rule');
    for (const unsafe of [{ requires_separate_consent: false }, { requires_gesture: false }, { automatic_retry: true }, { teardown: undefined }]) {
      expect(guideSchema.safeParse({ ...out, rule: { ...out.rule, ...unsafe } }).success).toBe(false);
    }
  });

  it('does not echo unknown command names, arguments or repeated flags', async () => {
    for (const args of [
      ['private', '--json'], ['--version', '--json', 'private'], ['--json', '--help', 'private'],
      ['guide', '--json', 'private'], ['--json', 'guide', 'peripheral', 'private'],
      ['--json', 'app', 'custom', '--json'],
    ]) {
      const result = await jsonCommand(args, 'test');
      expect(result).toMatchObject({ schema, ok: false, error: { code: 'invalid_arguments', recovery: expect.any(String) } });
      expect(JSON.stringify(result)).not.toContain('private');
    }
  });
});

it.runIf(existsSync(entry))('reuses the built CLI outside its install directory with no beacio on PATH', () => {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'beacio-discovery-'));
  onTestFinished(() => rmSync(cwd, { force: true, recursive: true }));
  const env = { HOME: cwd, PATH: cwd };
  const run = (args: Array<string>, status = 0): unknown => {
    const processResult = spawnSync(process.execPath, [entry, ...args], { cwd, env, shell: false, encoding: 'utf8', timeout: 20_000 });
    expect(processResult.status).toBe(status);
    expect(processResult.stderr).toBe('');
    expect(processResult.stdout.split('\n')).toEqual([expect.any(String), '']);
    expect(processResult.stdout).not.toContain('unrecognized-secret');
    expect(processResult.stdout).not.toContain(cwd);
    expect(processResult.stdout).not.toContain(entry);
    return JSON.parse(processResult.stdout);
  };
  const root = discovery.parse(run(['--json']));
  const follow = (argv: Array<string>) => {
    if (argv[0] !== root.invocation.argv0) {throw new Error('Unexpected CLI');}
    return run(argv.slice(root.invocation.argsStartIndex));
  };
  expect(() => follow(['other', '--json'])).toThrow('Unexpected CLI');
  expect(run(['--version', '--json'])).toEqual({ ok: true, command: 'version', version: root.version, schema });
  const first = root.platform.extras.find(row => row.intent === 'peripheral')!;
  expect(detail.parse(follow(first.argv)).api).toBe('peripheral');
  expect(run(['--json', 'guide', 'backgroundSync'])).toMatchObject({
    api: 'backgroundSync', requires_companion: true, rule: runIOSExtrasGuide({ api: 'backgroundSync' }).rule,
  });
  for (const args of [['--json', 'unrecognized-secret'], ['app', '--json', '--json'], ['guide', 'unrecognized-secret', '--json']]) {
    expect(run(args, 2)).toMatchObject({ ok: false, schema, source_url: expect.stringMatching(/^https:/) });
  }
  const preview = z.object({
    schema: z.literal('beacio.preview.v1'), command: z.literal('help'), ok: z.literal(true),
    next: z.object({ action: z.literal('review'), argv: z.array(z.string()) }),
  }).parse(follow(root.commands.preview.argv));
  expect(readdirSync(cwd)).toEqual([]);
  const directory = 'public build';
  mkdirSync(join(cwd, directory));
  writeFileSync(join(cwd, directory, 'index.html'), '<main>Hello</main>');
  expect(follow(preview.next.argv.map(arg => arg === '<directory>' ? directory : arg))).toMatchObject({
    command: 'review', valid: true, uploaded: false, files: [{ path: 'index.html' }],
  });
}, 60_000);
