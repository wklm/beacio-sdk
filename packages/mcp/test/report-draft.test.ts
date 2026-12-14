import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { join } from 'node:path';
import { EN_STRINGS } from '@beacio/core/detect';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { load } from 'js-yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { report, reportJson } from '../src/cli/commands/report.js';
import contract from '../src/data/report-fields.json' with { type: 'json' };
import { INTENTS } from '../src/tools/install-plan.js';
import { reportDraftTool, reportInput, reportOutput } from '../src/tools/report-draft.js';
import { TOPICS } from '../src/tools/troubleshoot.js';

const facts = {
  docs_url: 'https://beacio.com/docs-md/troubleshooting/device-disconnects.md',
  beacio_version: '2.2.4', browser: 'Safari 26.1', os: 'iOS 26.1.1',
  stage: 'connect', error_code: 'CONNECTION_TIMEOUT', next_action: 'check-permissions',
};
const envelope = { schema: 'beacio.cli.v1', command: 'report', ok: true };
const privateName = 'Home-Band-33';
const privateToken = 'test_token_' + 'unpublished'.repeat(3);

function argv(input: typeof facts) {
  return [
    '--docs-url', input.docs_url, '--beacio-version', input.beacio_version,
    '--browser', input.browser, '--os', input.os, '--stage', input.stage,
    '--error-code', input.error_code, '--next-action', input.next_action,
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('beacio report and beacio_report_draft', () => {
  it('previews identical drafts offline, including every field prefilled in the GitHub form', () => {
    const reject = () => { throw new Error('unexpected network request'); };
    const fetch = vi.fn(reject);
    vi.stubGlobal('fetch', fetch);
    const connect = vi.spyOn(Socket.prototype, 'connect').mockImplementation(reject);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const draft = reportDraftTool.run(facts);
    expect(reportOutput.parse(draft)).toEqual(draft);
    expect(draft).toMatchObject({ status: 'draft', submitted: false, fields: facts, privacy: contract.privacy });
    expect(reportJson(argv(facts))).toEqual({ ...envelope, ...draft });
    report(argv(facts));
    expect(output.mock.calls).toEqual([
      [draft.privacy], [draft.draft], [expect.stringContaining('Opening this link sends the draft to GitHub')], [draft.issue_url],
    ]);
    const link = new URL(draft.issue_url);
    expect(link.origin + link.pathname).toBe('https://github.com/wklm/beacio-sdk/issues/new');
    expect(Object.fromEntries(link.searchParams)).toEqual({
      template: 'beacio-report.yml', title: 'beacio BLE problem · connect · CONNECTION_TIMEOUT', ...facts,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('keeps queries, fragments, device names, identifiers and token-like strings out of every surface', () => {
    const input = {
      docs_url: facts.docs_url + '?key=' + privateToken + '#device=' + privateName,
      beacio_version: '2.2.4+' + privateToken, browser: 'Safari 26.1 ' + privateName,
      os: 'iOS 26.1\n' + privateToken, stage: privateName, error_code: 'TIMEOUT ' + privateName,
      next_action: 'check-permissions&token=' + privateToken,
    };
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const draft = reportDraftTool.run({ ...input, payload: [1, 2, 3], device_id: privateToken });
    const cli = reportJson(argv(input));
    report(argv(input));
    expect(draft).toEqual(reportDraftTool.run({ docs_url: facts.docs_url }));
    expect(cli).toEqual({ ...envelope, ...draft });
    for (const surface of [JSON.stringify(cli), draft.draft, decodeURIComponent(draft.issue_url), output.mock.calls.flat().join('\n')]) {
      expect(surface).not.toContain(privateName);
      expect(surface).not.toContain(privateToken);
      expect(surface).not.toContain('?key=');
      expect(surface).not.toContain('#device=');
    }
  });

  it('shows missing details explicitly without guessing versions or hardware facts', () => {
    const draft = reportDraftTool.run({});
    expect(reportJson([])).toEqual({ ...envelope, ...draft });
    expect(Object.keys(draft.fields)).toEqual(Object.keys(contract.labels));
    expect(new Set(Object.values(draft.fields))).toEqual(new Set(['unknown']));
    expect(draft.draft.split('\n')).toEqual(Object.values(contract.labels).map(label => '- ' + label + ' · unknown'));
  });

  it('keeps the agent schema, the issue form, the CLI and the local draft in sync', () => {
    const root = join(import.meta.dirname, '../../..');
    const path = '.github/ISSUE_TEMPLATE/beacio-report.yml';
    const original = join(root, 'sdk-public', path);
    const form = load(readFileSync(existsSync(original) ? original : join(root, path), 'utf8'));
    expect(form).toMatchObject({ body: [
      { type: 'markdown', attributes: { value: expect.stringContaining(contract.privacy) } },
      ...Object.entries(contract.labels).map(([id, label]) => ({ type: 'input', id, attributes: { label } })),
    ] });
    expect(Object.keys(reportInput.shape)).toEqual(Object.keys(contract.labels));
    expect(reportDraftTool.description).toContain(contract.privacy);
    const help = reportJson(['--help']);
    expect(help).toEqual(reportJson(['-h']));
    expect(help).toMatchObject({ ...envelope, help: true, description: reportDraftTool.description });
    if (!('options' in help)) {throw new Error('Missing report options');}
    expect(Object.keys(help.options)).toEqual(argv(facts).filter(value => value.startsWith('--')));
    expect(help.options['--stage']).toContain('peripheral');
    expect(help.options['--next-action']).toContain('verify-stop');
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    report(['-h']);
    expect(output.mock.calls.flat()).toContain(help.description);
  });

  it.each(TOPICS)('supports the public %s troubleshooting page without its fragment', topic => {
    const url = 'https://beacio.com/docs-md/troubleshooting/' + topic + '.md';
    expect(reportDraftTool.run({ docs_url: url + '#still-stuck' }).fields.docs_url).toBe(url);
  });

  it.each(INTENTS)('accepts the %s installation intent as a report stage', stage => {
    expect(reportDraftTool.run({ stage }).fields.stage).toBe(stage);
  });

  it.each([
    'https://private.example/docs-md/premium.md', 'http://beacio.com/docs-md/quickstart.md',
    'https://beacio.com.private.example/docs', 'https://beacio.com@private.example/docs',
    'https://private@beacio.com/docs', 'https://beacio.com/docs-md/private.md',
    'https://beacio.com/docs-md/quickstart.md/extra', 'https://beacio.com/private/../docs',
    'https://beacio.com/docs%3Fkey=private', 'https://beacio.com/preview',
  ])('discards non-docs or unrecognized URLs such as %s', docs_url => {
    expect(reportDraftTool.run({ docs_url })).toEqual(reportDraftTool.run({}));
  });

  it('accepts stable SDK errors and canonical labels only', () => {
    for (const error_code of Object.keys(EN_STRINGS.error.titles)) {
      expect(reportDraftTool.run({ error_code }).fields.error_code).toBe(error_code);
    }
    expect(reportDraftTool.run({
      stage: 'Peripheral', next_action: 'Verify Stop', browser: 'safari', os: 'ipados 26',
      error_code: 'consent_required', beacio_version: '2.2',
    }).fields).toMatchObject({
      stage: 'peripheral', next_action: 'verify-stop', browser: 'Safari', os: 'iPadOS 26',
      error_code: 'CONSENT_REQUIRED', beacio_version: '2.2',
    });
    expect(reportDraftTool.run({
      error_code: 'NetworkError', stage: 'connect\nlog', next_action: 'reload app',
      browser: 'Safari 12345678', os: 'iOS 127.0.0.1', beacio_version: '0.1.2.3',
    })).toEqual(reportDraftTool.run({}));
    expect(() => reportDraftTool.run({ error_code: { text: privateName } })).toThrow(/optional text fields/);
  });

  it.each([
    ['--device', privateName], ['--stage', privateName, '--stage', 'connect'], ['--stage'],
    ['--stage', '--help'], ['-h', privateToken], ['--next-action', ''], [privateToken],
  ])('rejects invalid arguments without reflecting input', (...args) => {
    const result = reportJson(args);
    expect(result).toMatchObject({ ...envelope, ok: false, error: {
      code: 'invalid_arguments', recovery: 'beacio report --help --json',
    } });
    if (result.ok) {throw new Error('Expected invalid arguments');}
    expect(JSON.stringify(result)).not.toContain(privateName);
    expect(JSON.stringify(result)).not.toContain(privateToken);
    expect(() => report(args)).toThrow(result.error.message + ' Run ' + result.error.recovery + '.');
  });
});

const cli = join(import.meta.dirname, '../dist/cli/index.js');
const server = join(import.meta.dirname, '../dist/cli.js');
it.runIf(existsSync(cli) && existsSync(server))('gives the same private draft through the installed binaries without network access', async () => {
  // Exit even if a future implementation catches and ignores a network failure.
  const blocker = [
    "import { Socket } from 'node:net';",
    'const forbidden = () => process.exit(91);',
    'globalThis.fetch = forbidden;',
    'Socket.prototype.connect = forbidden;',
  ].join('\n');
  const offline = ['--import', 'data:text/javascript,' + encodeURIComponent(blocker)];
  const run = (args: Array<string>) => spawnSync(process.execPath, [...offline, cli, 'report', ...args], {
    encoding: 'utf8', timeout: 15_000, shell: false,
  });
  const client = new Client({ name: 'report-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [...offline, server, '--consumer', '--local-only'] });
  try {
    await client.connect(transport);
    const input = {
      ...facts, docs_url: facts.docs_url + '?token=' + privateToken, os: privateName, next_action: 'check-device-state',
    };
    const response = await client.callTool({ name: 'beacio_report_draft', arguments: input });
    expect(response.isError).toBeFalsy();
    const draft = reportOutput.parse(response.structuredContent);
    expect(draft).toMatchObject({
      submitted: false, requires_approval: { open_issue_url: true, submit_issue: true },
      fields: { ...input, docs_url: facts.docs_url, os: 'unknown' },
    });
    const output = run([...argv(input), '--json']);
    expect(output.status).toBe(0);
    expect(output.stderr).toBe('');
    expect(JSON.parse(output.stdout)).toEqual({ ...envelope, ...draft });
    for (const text of [output.stdout, JSON.stringify(response)]) {
      expect(text).not.toContain(privateName);
      expect(text).not.toContain(privateToken);
    }
    for (const flags of [[], ['--json']]) {
      const bad = run([...flags, '--device', privateName]);
      expect(bad.status).toBe(2);
      expect(bad.stdout + bad.stderr).not.toContain(privateName);
      if (flags.length) {
        expect(JSON.parse(bad.stdout)).toMatchObject({ ok: false, error: { code: 'invalid_arguments', retry: 'after-change' } });
      } else {
        expect(bad.stderr).toContain('beacio report --help');
      }
    }
  } finally {await client.close();}
}, 40_000);
