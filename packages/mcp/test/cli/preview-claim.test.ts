import { chmod, copyFile, link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewJson } from '../../src/cli/commands/preview.js';
import { previewRequest } from '../../src/cli/utils/preview-api.js';
import type { PreviewTransport } from '../../src/cli/utils/preview-api.js';
import { readPreviewConfig } from '../../src/cli/utils/preview-config.js';
import { claimAccess, grantResponse, publishAccess } from './preview-access.js';

const id = 'a'.repeat(32);
const target = ['--project', id];
const claim = ['claim', '--confirm', '4', ...target];
const reserve = ['reserve', '--confirm-new'];
const transport = vi.fn<PreviewTransport>();
const live = {
  id, url: 'https://' + id + '.apps.example/', revision: 4, state: 'preview',
  expiresAt: '2100-01-01T00:00:00.000Z', sha256: 'f'.repeat(64),
};
let root: string;
let build: string;
let publisher: string;
let owner: string;

async function run(args: ReadonlyArray<string>) {
  const result = await previewJson(args, transport);
  const json = JSON.stringify(result);
  for (const key of [claimAccess, publishAccess]) {expect(json).not.toContain(key.slice(-64));}
  expect(json).not.toContain(root);
  return result;
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'beacio-claim-'));
  const home = join(root, 'home');
  const cwd = join(root, 'project');
  build = join(cwd, 'dist');
  const slot = join(home, '.config/beacio/previews', id);
  publisher = slot + '.publish';
  owner = slot + '.claim';
  await mkdir(home, { mode: 0o700 });
  await mkdir(build, { recursive: true });
  await writeFile(join(build, 'index.html'), '<main>Hello</main>');
  vi.stubEnv('HOME', home);
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'));
  transport.mockReset().mockResolvedValueOnce(grantResponse(id));
  expect(await run(reserve)).toMatchObject({ ok: true, project: id });
  transport.mockClear();
});

afterEach(async () => {
  try {
    expect(globalThis.fetch).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  }
});

describe('owner approval for preview review', () => {
  it('uses the owner file alone for the approved project and exact revision', async () => {
    await rm(publisher);
    expect(await run([])).toMatchObject({
      consent: { claimRequiresSeparateLocalAccess: true, claimRequestsReviewOnly: true },
      actions: { claim: { requiresApproval: true, approvalFields: ['project', 'revision'] } },
    });
    expect(await run(['list'])).toMatchObject({ projects: [] });
    for (const args of [
      ['status', ...target], ['delete', '--confirm', '4', ...target], ['plan', build, ...target],
      ['claim', ...target], ['claim', '--confirm', '4'], [...claim, claimAccess],
    ]) {
      expect(await run(args)).toMatchObject({ ok: false, error: { outcome: 'not_sent' } });
    }
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValueOnce(Response.json({ ...live, revision: 5, state: 'pending' }));
    expect(await run(claim)).toMatchObject({
      ok: true, command: 'claim', project: id, shareable: false, expiresAt: live.expiresAt,
      confirmation: { project: id, previousRevision: 4, revision: 5, action: 'claim' },
      next: { action: 'await_operator_review', updatesPaused: true },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe('https://control.example/v1/apps/' + id + '/claim');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer ' + claimAccess);
    expect(new Headers(init.headers).get('If-Match')).toBe('"4"');
  });

  it('can check and retire a preview after losing owner access, without a legacy claim fallback', async () => {
    await rm(owner);
    const legacy = { apiOrigin: 'https://control.example', appsDomain: 'apps.example', id, token: 'd'.repeat(64) };
    const text = JSON.stringify(legacy);
    const slots = dirname(owner);
    await writeFile(join(dirname(slots), 'preview.json'), text, { mode: 0o600 });
    await writeFile(join(slots, id + '.json'), text, { mode: 0o600 });
    expect(await run(claim)).toMatchObject({
      ok: false, error: { code: 'missing_claim', outcome: 'not_sent' }, next: { action: 'contact_owner' },
    });
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValueOnce(Response.json(live));
    transport.mockResolvedValueOnce(Response.json({ ...live, revision: 5, state: 'deleted', expiresAt: null, sha256: null }));
    expect(await run(['status', ...target])).toMatchObject({ ok: true, revision: 4 });
    expect(await run(['delete', '--confirm', '4', ...target])).toMatchObject({ ok: true, state: 'deleted' });
    expect(transport.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'DELETE']);
    for (const [, init] of transport.mock.calls) {
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer ' + publishAccess);
    }
  });

  it('rejects shared, linked, swapped or incorrectly bound owner files before transport', async () => {
    const original = await readFile(owner, 'utf8');
    const denied = async () => {
      expect(await run(claim)).toMatchObject({ ok: false, error: { code: 'invalid_config', outcome: 'not_sent' } });
    };
    await chmod(owner, 0o644);
    await denied();
    await chmod(owner, 0o600);
    const copy = join(root, 'copy');
    await link(owner, copy);
    await denied();
    await rm(owner);
    await symlink(copy, owner);
    await denied();
    await rm(owner);
    await copyFile(publisher, owner);
    await denied();
    for (const changed of [
      original.replace(id, 'b'.repeat(32)), original.replace('control.example', 'elsewhere.example'),
      original.replace('apps.example', 'other.example'), original + '\n' + publishAccess,
    ]) {
      await writeFile(owner, changed);
      await denied();
    }
    await writeFile(publisher, original);
    expect(await run(['status', ...target])).toMatchObject({ ok: false, error: { code: 'invalid_config' } });
    expect(transport).not.toHaveBeenCalled();
  });

  it('checks role and credential together even when given a mismatched in-memory configuration', async () => {
    const publication = await readPreviewConfig(undefined, id);
    const review = await readPreviewConfig(undefined, id, 'claim');
    for (const config of [publication, { ...review, token: publishAccess }]) {
      await expect(previewRequest(config, { kind: 'claim', project: id, revision: 4 }, transport))
        .rejects.toMatchObject({ code: 'invalid_config' });
    }
    for (const config of [review, { ...publication, token: claimAccess }]) {
      await expect(previewRequest(config, { kind: 'status', project: id }, transport))
        .rejects.toMatchObject({ code: 'invalid_config' });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('keeps private values out of the offline review, even in renamed settings files and filenames', async () => {
    for (const [file, key] of [[owner, claimAccess], [publisher, publishAccess]]) {
      const asset = join(build, 'asset.bin');
      await copyFile(file, asset);
      expect(await run([build])).toMatchObject({
        ok: false, error: { code: 'invalid_build' }, issues: [{ code: 'credentials', path: 'asset.bin' }],
      });
      await rm(asset);
      const name = join(build, key + '.js');
      await writeFile(name, 'void 0');
      expect(await run([build])).toMatchObject({
        ok: false, error: { code: 'invalid_build' }, issues: [{ code: 'credentials', path: '[hidden]' }],
      });
      await rm(name);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('refuses a credential split across buffer boundaries before sending any bytes', async () => {
    const config = await readPreviewConfig(undefined, id);
    for (const key of [claimAccess, publishAccess]) {
      const body = new TextEncoder().encode('x'.repeat(65_520) + key);
      await expect(previewRequest(config, {
        kind: 'publish', project: id, digest: live.sha256, body,
      }, transport)).rejects.toMatchObject({ code: 'private_credential' });
    }
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('agent recovery after a refusal or uncertain response', () => {
  it.each([429, 503])('bounds HTTP %i delays and offers a read without replaying the claim', async status => {
    for (const wait of ['0', '60', '86400', '86401', '5.5', '-1', claimAccess]) {
      transport.mockClear().mockResolvedValueOnce(new Response(publishAccess, {
        status, headers: { 'Retry-After': wait },
      }));
      const result = await run(claim);
      expect(result).toMatchObject({
        ok: false, error: { httpStatus: status, autoRetry: false },
        next: { action: 'wait_then_status', argv: ['beacio', 'preview', 'status', ...target, '--json'] },
      });
      if (['0', '60', '86400'].includes(wait)) {
        expect(result).toHaveProperty('error.retryAfterSeconds', Number(wait));
      } else {
        expect(result).not.toHaveProperty('error.retryAfterSeconds');
      }
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });

  it.each([429, 503])('advises capacity or a local list for HTTP %i on reserve', async status => {
    transport.mockResolvedValueOnce(new Response(claimAccess, { status, headers: { 'Retry-After': '60' } }));
    const result = await run(reserve);
    expect(result).toMatchObject({
      ok: false, error: { httpStatus: status, autoRetry: false, retryAfterSeconds: 60 },
      next: status === 429 ? { action: 'wait_for_capacity', requiresApproval: true }
        : { action: 'list', argv: ['beacio', 'preview', 'list', '--json'] },
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
