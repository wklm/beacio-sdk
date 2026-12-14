import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { claimAccess, provideClaim } from './preview-access.js';
import { decodeQR } from './preview-qr.js';
import { previewJson } from '../../src/cli/commands/preview.js';
import type { PreviewTransport } from '../../src/cli/utils/preview-api.js';

// Exercise the source-only preview path even when another suite built the SDK.
vi.mock('../../src/tools/grants.js', () => {
  throw new Error('Preview commands must load without BLE grant analysis');
});

const project = 'a'.repeat(32);
const other = 'd'.repeat(32);
const secret = 'b'.repeat(64);
const digest = 'e12063501240f69cc70bd18e236dd2767e4a7d83deec471356f5b58c96168861';
const url = 'https://' + project + '.apps.example/';
const expiresAt = '2100-01-01T00:00:00.000Z';
const transport = vi.fn<PreviewTransport>();
const confirmation = ['--confirm', '1', '--project', project];

let root: string;
let build: string;
let owner: string;
let exitCode: typeof process.exitCode;
let printed: ReturnType<typeof vi.spyOn>;
let errors: ReturnType<typeof vi.spyOn>;

function receipt(changes: Record<string, unknown> = {}) {
  return Response.json({ id: project, url, revision: 1, state: 'preview', sha256: digest, expiresAt, ...changes });
}

async function provision(id = project) {
  const config = { apiOrigin: 'https://control.example', appsDomain: 'apps.example', id, token: secret };
  await writeFile(owner, JSON.stringify(config), { mode: 0o600 });
}

async function run(args: ReadonlyArray<string>) {
  const result = await previewJson(args, transport);
  expectTypeOf(result.schema).toEqualTypeOf<'beacio.preview.v1'>();
  expect(result.schema).toBe('beacio.preview.v1');
  expect(result).not.toHaveProperty('reportAbuse');
  const json = JSON.stringify(result);
  expect(json).not.toContain(root);
  expect(json).not.toContain(secret);
  expect(json).not.toContain(claimAccess);
  expect(json).not.toMatch(/Bearer|control\.example|<main>Hello/);
  if ('shareable' in result && result.shareable) {
    expect(['publish', 'replace']).toContain(result.command);
    if (!('qr' in result) || typeof result.qr !== 'string') {throw new Error('Missing receipt QR');}
    expect(decodeQR(result.qr)).toBe(url);
    expect(result.url).toBe(url);
  } else {
    expect(result).not.toHaveProperty('qr');
    expect(json).not.toMatch(/[▀▄█]/);
  }
  if (!result.ok) {
    expectTypeOf(result).not.toHaveProperty('url');
    expect(result).not.toHaveProperty('url');
    expect(result).not.toHaveProperty('confirmation');
    expect(result.error.autoRetry).toBe(false);
    expect(result.next.action).toBe(result.error.recovery);
  }
  return result;
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'beacio-preview-json-'));
  const home = join(root, 'home');
  const cwd = join(root, 'project');
  build = join(cwd, 'site');
  owner = join(home, '.config/beacio/preview.json');
  await mkdir(join(home, '.config/beacio'), { recursive: true, mode: 0o700 });
  await mkdir(build, { recursive: true });
  await writeFile(join(build, 'index.html'), '<main>Hello</main>');
  vi.stubEnv('HOME', home);
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'));
  printed = vi.spyOn(console, 'log').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  exitCode = process.exitCode;
  transport.mockReset();
  await provision();
});

afterEach(async () => {
  try {
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(printed).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(exitCode);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

describe('beacio.preview.v1', () => {
  it('accepts the advertised argument vectors and identifies the exact operation on each verified receipt', async () => {
    const help = await run([]);
    if (!help.ok || help.command !== 'help') {throw new Error('Missing discovery');}
    expect(help.exitCodes).toEqual({ success: 0, failure: 1, usage: 2 });
    expect(project).toMatch(new RegExp(help.arguments['--project'].pattern));
    expect(digest).toMatch(new RegExp(help.arguments['--publish'].pattern));
    expect('01').not.toMatch(new RegExp(help.arguments['--replace'].pattern));
    const args = (action: keyof typeof help.actions) => {
      const spec = help.actions[action];
      expect(spec.argv.slice(0, 2)).toEqual(['beacio', 'preview']);
      expect(spec.argv.at(-1)).toBe('--json');
      return spec.argv.slice(2, -1).map(value => {
        switch (value) {
          case '<directory>': return build;
          case '<id>': return project;
          case '<sha256>': return digest;
          case '<revision>': return '1';
          default: return value;
        }
      });
    };
    expect(await run(args('help'))).toEqual(help);
    expect(await run(args('review'))).toMatchObject({ command: 'review', valid: true, uploaded: false, sha256: digest });
    expect(transport).not.toHaveBeenCalled();
    const status = await runWithReceipt(args('status'), { revision: 0, state: 'reserved', sha256: null });
    expect(status).toMatchObject({ ok: true, command: 'status', project, state: 'reserved', shareable: false, next: { action: 'plan' } });
    expect(status).not.toHaveProperty('url');
    expect(status).not.toHaveProperty('confirmation');
    const publish = await runWithReceipt(args('publish'), {});
    expect(publish).toMatchObject({
      ok: true, command: 'publish', project, revision: 1, state: 'preview', expiresAt, sha256: digest, url,
      live: true, shareable: true, confirmed: true, next: { action: 'open_in_safari' },
      confirmation: { action: 'publish', project, previousRevision: 0, revision: 1 },
    });
    const replace = await runWithReceipt(args('replace'), { revision: 2 });
    expect(replace).toMatchObject({
      ok: true, command: 'replace', project, revision: 2, sha256: digest, url,
      confirmation: { action: 'replace', project, previousRevision: 1, revision: 2 },
    });
    await provideClaim(join(root, 'home'), project);
    const claim = await runWithReceipt(args('claim'), { state: 'pending', revision: 2 });
    expect(claim).toMatchObject({
      ok: true, command: 'claim', project, state: 'pending', expiresAt, sha256: digest, live: true, shareable: false,
      next: { action: 'await_operator_review' }, consent: { claimRequestsReviewOnly: true },
    });
    const deleted = await runWithReceipt(args('delete'), {
      state: 'deleted', revision: 2, expiresAt: null, sha256: null,
    });
    expect(deleted).toMatchObject({
      ok: true, command: 'delete', project, state: 'deleted', next: { action: 'check_device' }, shareable: false,
    });
    expect(deleted).not.toHaveProperty('url');
    expect(transport.mock.calls.map(([, request]) => {
      const headers = new Headers(request.headers);
      return [request.method, headers.get('If-None-Match'), headers.get('If-Match')];
    })).toEqual([['GET', null, null], ['PUT', '*', null], ['PUT', null, '"1"'], ['POST', null, '"1"'], ['DELETE', null, '"1"']]);
  });

  it('describes approval problems without contacting the service or printing untrusted input', async () => {
    const publish = [build, '--publish', digest, '--project', project];
    for (const args of [
      ['status', secret], ['claim', '--confirm', '01', '--project', project],
      ['delete', '--confirm', '-1', '--project', project], ['delete', ...confirmation, '--confirm', '2'],
      [...publish, '--replace', '9007199254740992'], [...publish, '--project', project], [build, '--spa', '--spa'],
    ]) {
      expect(await run(args)).toMatchObject({ ok: false, error: { code: 'invalid_arguments', outcome: 'not_sent' } });
    }
    for (const args of [[build, '--publish', digest], ['delete', '--confirm', '1', '--project', secret]]) {
      expect(await run(args)).toMatchObject({ ok: false, error: { code: 'invalid_project', outcome: 'not_sent' } });
    }
    await provision(other);
    expect(await run(['claim', ...confirmation])).toMatchObject({
      ok: false, error: { code: 'missing_claim', outcome: 'not_sent', recovery: 'contact_owner' },
    });
    for (const args of [publish, [...publish, '--replace', '1'], ['delete', ...confirmation]]) {
      const result = await run(args);
      expect(result).toMatchObject({ ok: false, error: { code: 'project_mismatch', outcome: 'not_sent', recovery: 'list' } });
      expect(JSON.stringify(result)).not.toContain(other);
    }
    await writeFile(owner, secret);
    expect(await run(['status'])).toMatchObject({ ok: false, error: { code: 'invalid_config', recovery: 'contact_owner' } });
    expect(transport).not.toHaveBeenCalled();
  });

  it('withholds the upload on a changed mode, changed build, failed checks or private owner data', async () => {
    const publish = [build, '--publish', digest, '--project', project];
    expect(await run([...publish, '--spa'])).toMatchObject({ ok: false, error: { code: 'digest_mismatch' } });
    await writeFile(join(build, 'index.html'), '<main>Changed</main>');
    expect(await run([...publish, '--replace', '3'])).toMatchObject({
      command: 'replace', ok: false, error: { code: 'digest_mismatch', outcome: 'not_sent' },
    });
    await writeFile(join(build, secret + '.txt'), secret);
    const review = await run([build]);
    if (!review.ok || review.command !== 'review') {throw new Error('Expected review');}
    expect(review.files).toContainEqual(expect.objectContaining({ path: '[hidden].txt' }));
    expect(await run([build, '--publish', review.sha256, '--project', project])).toMatchObject({
      command: 'publish', ok: false, error: { code: 'private_credential', recovery: 'review' },
    });
    await writeFile(join(build, secret + '.txt'), 'const password = "' + secret + '";');
    expect(await run(publish)).toMatchObject({
      ok: false, command: 'publish', valid: false, uploaded: false, issues: [{ code: 'credentials', path: '[hidden].txt' }],
      error: { code: 'invalid_build', outcome: 'not_sent' },
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('keeps state, revision and expiry visible while omitting links and digests for unavailable sites', async () => {
    const past = '2000-01-01T00:00:00Z';
    const late = await runWithReceipt([build, '--publish', digest, '--project', project], { expiresAt: past });
    expect(late).toMatchObject({ ok: true, command: 'publish', live: false, shareable: false, next: { action: 'check_time' } });
    expect(late).not.toHaveProperty('url');
    for (const change of [
      { state: 'expired', expiresAt: past, sha256: null },
      { state: 'deleted', expiresAt: null, sha256: null },
      { state: 'suspended', expiresAt: null, sha256: null },
      { state: 'reserved', revision: 0, expiresAt: past, sha256: null },
      { state: 'preview', expiresAt: past },
      { state: 'pending', expiresAt: past },
    ]) {
      const result = await runWithReceipt(['status'], change);
      expect(result).toMatchObject({
        ok: true, command: 'status', project, state: change.state, revision: change.revision ?? 1, live: false, shareable: false, sha256: null,
      });
      expect(result).not.toHaveProperty('url');
    }
    const claimed = await runWithReceipt(['status'], { state: 'claimed', revision: 3, expiresAt: null });
    expect(claimed).toMatchObject({
      ok: true, command: 'status', project, state: 'claimed', live: true, shareable: false, url, sha256: digest,
      next: { action: 'verify_approval', compare: ['project', 'revision', 'sha256'] },
    });
  });

  it('requires explicit reconciliation when a competing build wins after a lost reply', async () => {
    transport.mockRejectedValueOnce(new Error(secret));
    const lost = await run([build, '--publish', digest, '--project', project]);
    expect(lost).toMatchObject({
      command: 'publish', ok: false, error: { code: 'transport_failed', outcome: 'unknown', autoRetry: false },
      next: { action: 'status', argv: ['beacio', 'preview', 'status', '--project', project, '--json'] },
    });
    const winner = 'c'.repeat(64);
    const status = await runWithReceipt(['status'], { sha256: winner });
    expect(status).toMatchObject({
      ok: true, project, revision: 1, sha256: winner, live: true, shareable: false, next: { action: 'verify_approval' },
    });
    expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(['PUT', 'GET']);
  });

  it('rejects inconsistent mutations and remote metadata without publishing a link or replaying the action', async () => {
    for (const response of [
      receipt({ revision: 3 }), receipt({ id: other }), receipt({ url: url + '?' + secret }),
      receipt({ sha256: secret }), receipt({ sha256: 'c'.repeat(64) }), receipt({ note: secret }),
      receipt({ expiresAt: null }), receipt({ state: 'pending' }), new Response(secret),
    ]) {
      transport.mockClear().mockResolvedValueOnce(response);
      expect(await run([build, '--publish', digest, '--project', project])).toMatchObject({
        ok: false, error: { code: 'invalid_receipt', outcome: 'unknown', recovery: 'status' },
      });
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    [401, 'access_denied', 'rejected', 'contact_owner'],
    [403, 'access_denied', 'rejected', 'contact_owner'],
    [409, 'revision_conflict', 'rejected', 'status'],
    [412, 'revision_conflict', 'rejected', 'status'],
    [413, 'request_rejected', 'rejected', 'status'],
    [429, 'rate_limited', 'rejected', 'wait_then_status'],
    [503, 'service_unavailable', 'unknown', 'wait_then_status'],
  ] as const)('reports HTTP %s without rendering the remote body or retrying', async (status, code, outcome, recovery) => {
    const response = new Response(secret, { status });
    transport.mockResolvedValueOnce(response);
    expect(await run(['delete', ...confirmation])).toMatchObject({
      ok: false, command: 'delete', error: { code, httpStatus: status, outcome, recovery, autoRetry: false },
    });
    expect(response.bodyUsed).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

async function runWithReceipt(args: ReadonlyArray<string>, changes: Record<string, unknown>) {
  transport.mockResolvedValueOnce(receipt(changes));
  return run(args);
}
