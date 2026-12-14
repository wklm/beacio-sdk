import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { preview, previewJson } from '../../src/cli/commands/preview.js';
import type { PreviewTransport } from '../../src/cli/utils/preview-api.js';
import { claimAccess, grantResponse, publishAccess as token } from './preview-access.js';

const id = 'a'.repeat(32);
const other = 'b'.repeat(32);
const second = 'beacio_publish_' + 'd'.repeat(64);
const future = '2100-01-01T00:00:00.000Z';
const past = '2000-01-01T00:00:00.000Z';
const endpoint = 'https://control.example';
const reserve = ['reserve', '--confirm-new'];
const target = ['--project', id];
const transport = vi.fn<PreviewTransport>();

let root: string;
let home: string;
let cwd: string;
let build: string;
let base: string;
let slots: string;
let slot: string;
let printed: ReturnType<typeof vi.spyOn>;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'beacio-projects-'));
  home = join(root, 'home');
  cwd = join(root, 'app');
  build = join(cwd, 'dist');
  base = join(home, '.config/beacio');
  slots = join(base, 'previews');
  slot = join(slots, id + '.publish');
  await mkdir(home, { mode: 0o700 });
  await mkdir(build, { recursive: true });
  await writeFile(join(build, 'index.html'), '<main>Hello</main>');
  vi.stubEnv('HOME', home);
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'));
  printed = vi.spyOn(console, 'log').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  transport.mockReset();
});

afterEach(async () => {
  try {
    expect(globalThis.fetch).not.toHaveBeenCalled();
    for (const stream of [printed, errors]) {
      expectPrivate(JSON.stringify(stream.mock.calls));
    }
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

function expectPrivate(text: string) {
  expect(text).not.toContain(root);
  expect(text).not.toContain(token);
  expect(text).not.toContain(claimAccess);
  expect(text).not.toContain(second);
  expect(text).not.toMatch(/Bearer|control\.example|preview\.json|<main>Hello/);
}

async function run(args: ReadonlyArray<string>) {
  const result = await previewJson(args, transport);
  expectPrivate(JSON.stringify(result));
  if (!result.ok) {
    expect(result.error.autoRetry).toBe(false);
    expect(result).not.toHaveProperty('project');
    expect(result).not.toHaveProperty('confirmation');
    expect(result).not.toHaveProperty('url');
  }
  return result;
}

function status(changes: Record<string, unknown> = {}) {
  const project = changes.id ?? id;
  return Response.json({
    id: project, state: 'reserved', revision: 0, sha256: null, expiresAt: future,
    url: 'https://' + project + '.apps.example/', ...changes,
  });
}

function issued(changes: Record<string, unknown> = {}) {
  return grantResponse(id, changes);
}

async function newProject(changes: Record<string, unknown> = {}) {
  transport.mockResolvedValueOnce(issued(changes));
  const result = await run(reserve);
  if (!result.ok || result.command !== 'reserve') {throw new Error('Expected reservation');}
  expectTypeOf(result).not.toHaveProperty('token');
  expectTypeOf(result).not.toHaveProperty('claimToken');
  expect(result).not.toHaveProperty('url');
  expect(result).not.toHaveProperty('token');
  return result;
}

describe('new project reservation', () => {
  it('accepts one exact confirmation and keeps discovery, list and invalid requests offline', async () => {
    expect(await run(['list'])).toMatchObject({ ok: true, projects: [], unreadable: 0 });
    for (const args of [
      ['reserve'], ['reserve', '--confirm'], [...reserve, '--confirm-new'], [...reserve, ...target],
      [...reserve, token], ['reserve', '--token', token], ['list', ...target], ['status', '--project', token],
      ['plan', build], ['plan', build, ...target, ...target], ['plan', build, ...target, '--publish', token],
      ['plan', build, ...target, '--replace', '1'], ['plan', build, '--spa', '--spa', ...target],
    ]) {
      expect(await run(args)).toMatchObject({ ok: false, error: { outcome: 'not_sent' } });
    }
    expect(transport).not.toHaveBeenCalled();
    expect(await readdir(home)).toEqual([]);
  });

  it('works from a clean home with no account, body, credentials, cookies, origin, redirect or implicit upload', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const result = await newProject();
    expect(result).toMatchObject({
      project: id, revision: 0, expiresAt: future,
      next: { action: 'plan', argv: ['beacio', 'preview', 'plan', '<directory>', ...target, '--json'] },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const [address, request] = transport.mock.calls[0];
    expect(address).toBe(endpoint + '/v1/reservations');
    expect(request).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(timeout).toHaveBeenCalledWith(30_000);
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(request.body).toBeUndefined();
    expect([...new Headers(request.headers)]).toEqual([]);
    for (const directory of [join(home, '.config'), base, slots]) {
      expect((await lstat(directory)).mode & 0o7777).toBe(0o700);
    }
    expect((await lstat(slot)).mode & 0o7777).toBe(0o600);
    const claimSlot = join(slots, id + '.claim');
    expect((await lstat(claimSlot)).mode & 0o7777).toBe(0o600);
    expect((await readdir(slots)).sort()).toEqual([id + '.claim', id + '.publish']);
    const binding = ['beacio.preview.grant.v1', endpoint, 'apps.example', id];
    expect((await readFile(slot, 'utf8')).split('\n')).toEqual([...binding, token]);
    expect((await readFile(claimSlot, 'utf8')).split('\n')).toEqual([...binding, claimAccess]);
    expect(await readdir(cwd)).toEqual(['dist']);
    expect(await readdir(build)).toEqual(['index.html']);
    expect(await run(['list'])).toMatchObject({
      ok: true, projects: [id],
      actions: {
        reserve: { requiresApproval: true, argv: ['beacio', 'preview', ...reserve, '--json'] },
        plan: { requiresApproval: false, argv: ['beacio', 'preview', 'plan', '<directory>', '--project', '<id>', '--json'] },
      },
    });
    expect(await run(['status'])).toMatchObject({ ok: false, error: { code: 'missing_project', recovery: 'list' } });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('keeps projects independent, lists only public IDs and preserves legacy access', async () => {
    await newProject({ id: other, token: second });
    await newProject();
    const third = 'e'.repeat(32);
    const legacy = { apiOrigin: endpoint, appsDomain: 'apps.example', id: third, token: 'f'.repeat(64) };
    await writeFile(join(base, 'preview.json'), JSON.stringify(legacy), { mode: 0o600 });
    await writeFile(join(slots, token + '.json'), token);
    expect(await run(['list'])).toMatchObject({ ok: true, projects: [id, other, third], unreadable: 0 });
    for (const [project, secret] of [[id, token], [other, second], [third, legacy.token]]) {
      transport.mockResolvedValueOnce(status({ id: project }));
      expect(await run(['status', '--project', project])).toMatchObject({ ok: true, project, revision: 0 });
      const [address, request] = transport.mock.calls.at(-1)!;
      expect(address).toBe(endpoint + '/v1/apps/' + project);
      expect(new Headers(request.headers).get('authorization')).toBe('Bearer ' + secret);
    }
    transport.mockResolvedValueOnce(status({ id: third }));
    expect(await run(['status'])).toMatchObject({ ok: true, project: third });
    await preview(['list'], transport);
    expect(printed).toHaveBeenCalledWith([id, other, third].join('\n'));
    expect(transport).toHaveBeenCalledTimes(6);
  });

  it('refuses to overwrite a saved project, linked slot or legacy grant', async () => {
    await newProject();
    const original = await readFile(slot);
    transport.mockResolvedValueOnce(issued({ token: second }));
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'reservation_save_failed' } });
    expect(await readFile(slot)).toEqual(original);
    const old = join(base, 'preview.json');
    await rm(slot);
    await rm(join(slots, id + '.claim'));
    const previous = JSON.stringify({ apiOrigin: endpoint, appsDomain: 'apps.example', id, token: 'f'.repeat(64) });
    await writeFile(old, previous, { mode: 0o600 });
    transport.mockResolvedValueOnce(issued({ token: second }));
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'reservation_save_failed' } });
    expect(await readFile(old, 'utf8')).toEqual(previous);
    await symlink(old, slot);
    transport.mockClear();
    expect(await run(['status', ...target])).toMatchObject({ ok: false, error: { code: 'invalid_config' } });
    expect(transport).not.toHaveBeenCalled();
    expect(await readFile(old, 'utf8')).toEqual(previous);
  });

  it('keeps offline review available when private project ownership cannot be checked on this OS', async () => {
    const uid = process.getuid;
    process.getuid = undefined;
    try {
      expect(await run([])).toMatchObject({
        projectAccessSupported: false,
        actions: { review: { available: true }, list: { available: false }, reserve: { available: false } },
      });
      expect(await run(reserve)).toMatchObject({
        ok: false, error: { code: 'unsupported_platform', outcome: 'not_sent' },
        next: { action: 'review', argv: ['beacio', 'preview', '<directory>', '--json'] },
      });
      expect(await run([build])).toMatchObject({ ok: true, valid: true, uploaded: false });
      expect(transport).not.toHaveBeenCalled();
      expect(await readdir(home)).toEqual([]);
    } finally {
      process.getuid = uid;
    }
  });

  it('rejects unsafe parent paths or a settings directory inside the project before any request', async () => {
    const folder = join(home, '.config');
    await symlink(cwd, folder, 'dir');
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'invalid_config' } });
    expect(await readdir(cwd)).toEqual(['dist']);
    await rm(folder);
    await mkdir(folder, { mode: 0o700 });
    await chmod(folder, 0o777);
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'invalid_config' } });
    await chmod(folder, 0o700);
    vi.mocked(process.cwd).mockReturnValue(root);
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'invalid_config' } });
    expect(transport).not.toHaveBeenCalled();
  });

  it('rechecks the actual private save directory after waiting for the reply', async () => {
    transport.mockImplementationOnce(async () => {
      await rename(slots, slots + '-original');
      await symlink(cwd, slots, 'dir');
      return issued();
    });
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'reservation_save_failed' } });
    expect(await readdir(cwd)).toEqual(['dist']);
    expect(await readdir(slots + '-original')).toEqual([]);
  });

  it('does not disclose or reuse invalid, shared or mismatched slots', async () => {
    await newProject();
    transport.mockClear();
    const alias = join(root, 'duplicate');
    await link(slot, alias);
    expect(await run(['list'])).toMatchObject({ projects: [], unreadable: 1 });
    expect(await run(['status', ...target])).toMatchObject({ ok: false });
    await rm(alias);
    await chmod(slot, 0o644);
    expect(await run(['status', ...target])).toMatchObject({ ok: false });
    await chmod(slot, 0o600);
    await rename(slot, join(slots, other + '.publish'));
    expect(await run(['status', '--project', other])).toMatchObject({ ok: false });
    expect(await run(['list'])).toMatchObject({ projects: [], unreadable: 1 });
    expect(transport).not.toHaveBeenCalled();
  });

  it('treats a lost or malformed reply as unknown, without retrying, saving or rendering private values', async () => {
    transport.mockRejectedValueOnce(new Error(token));
    expect(await run(reserve)).toMatchObject({ ok: false, error: { code: 'reservation_unknown', outcome: 'unknown' } });
    for (const response of [
      Object.defineProperty(issued(), 'redirected', { value: true }),
      Object.defineProperty(issued(), 'url', { value: endpoint + '/elsewhere' }),
      issued({ id: id.slice(1) }), issued({ token: token.toUpperCase() }), issued({ token: undefined }),
      issued({ claimToken: undefined }), issued({ claimToken: token }), issued({ token: claimAccess }),
      issued({ version: 'other' }), issued({ claimToken: 'beacio_claim_' + token.slice(-64) }),
      issued({ expiresAt: 'tomorrow' }), issued({ expiresAt: '2100-01-01T03:00:00+03:00' }), issued({ expiresAt: past }),
      issued({ expiresAt: undefined }), issued({ metadata: token }), new Response(token, { status: 201 }),
      new Response(' '.repeat(4096) + await issued().text(), { status: 201, headers: { 'Content-Type': 'application/octet-stream' } }),
      Response.json({ id, expiresAt: future }, { status: 201 }),
    ]) {
      transport.mockClear().mockResolvedValueOnce(response);
      expect(await run(reserve)).toMatchObject({
        ok: false, error: { code: 'reservation_unknown', outcome: 'unknown' },
        next: { action: 'list', argv: ['beacio', 'preview', 'list', '--json'] },
      });
      expect(transport).toHaveBeenCalledTimes(1);
    }
    expect(await readdir(slots)).toEqual([]);
  });

  it.each([200, 302, 401, 409, 429, 503])('fails closed at HTTP %i with one attempt', async statusCode => {
    transport.mockResolvedValueOnce(new Response(await issued().text(), { status: statusCode }));
    expect(await run(reserve)).toMatchObject({
      ok: false, command: 'reserve',
      error: { code: 'reservation_unavailable', httpStatus: statusCode, autoRetry: false },
      next: { action: statusCode >= 400 && statusCode < 500 ? 'wait_for_capacity' : 'list' },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await readdir(slots)).toEqual([]);
  });
});

describe('publication plan', () => {
  it('turns the reviewed SPA into an exact, approval-gated first upload and replacement', async () => {
    const reservation = await newProject();
    const args = reservation.next.argv.slice(2, -1).map(arg => arg === '<directory>' ? build : arg);
    for (const revision of [0, 1]) {
      const first = revision === 0;
      const state = first ? 'reserved' : 'preview';
      const previous = first ? null : 'e'.repeat(64);
      transport.mockClear().mockResolvedValueOnce(status({ revision, state, sha256: previous }));
      const plan = await run([...args, '--spa']);
      if (!plan.ok || plan.command !== 'plan' || !('argv' in plan.next)) {throw new Error('No plan');}
      const command = first ? 'publish' : 'replace';
      expect(plan).toMatchObject({
        command: 'plan', ok: true, uploaded: false, project: id, revision, state, spa: true,
        canPublish: true, liveSha256: previous,
        next: {
          action: command, requiresApproval: true, approval: { project: id, revision, sha256: plan.sha256, spa: true },
          argv: ['beacio', 'preview', 'dist', '--publish', plan.sha256, ...target, '--spa',
            ...(first ? [] : ['--replace', '1']), '--json'],
        },
      });
      expect(plan).not.toHaveProperty('confirmed');
      expect(plan).not.toHaveProperty('url');
      expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET']);
      transport.mockResolvedValueOnce(status({ revision: revision + 1, state: 'preview', sha256: plan.sha256 }));
      expect(await run(plan.next.argv!.slice(2, -1))).toMatchObject({
        command, ok: true, confirmed: true, project: id, revision: revision + 1, sha256: plan.sha256,
      });
      expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT']);
    }
  });

  it('withholds all upload actions while blocked and never reports a plan as a publication', async () => {
    await newProject();
    const sha256 = 'f'.repeat(64);
    for (const change of [
      { state: 'pending', revision: 2, sha256 }, { state: 'preview', revision: 1, sha256, expiresAt: past },
      { state: 'suspended', revision: 2, expiresAt: null }, { state: 'expired', revision: 2, expiresAt: past },
      { state: 'deleted', revision: 2, expiresAt: null },
    ]) {
      transport.mockClear().mockResolvedValueOnce(status(change));
      const result = await run(['plan', build, ...target]);
      expect(result).toMatchObject({ ok: true, command: 'plan', uploaded: false, canPublish: false });
      expect(result).not.toHaveProperty('next.argv');
      expect(result).not.toHaveProperty('url');
      expect(result).not.toHaveProperty('confirmed');
      expect(transport).toHaveBeenCalledTimes(1);
    }
    transport.mockResolvedValueOnce(new Response(token, { status: 403 }));
    const denied = await run(['plan', build, ...target]);
    expect(denied).toMatchObject({ ok: false, command: 'plan', error: { code: 'access_denied' } });
    expect(denied).not.toHaveProperty('sha256');
    expect(denied).not.toHaveProperty('confirmed');
  });

  it('keeps private directory names out of argv and prevents a review from reading unrelated settings', async () => {
    await newProject();
    const privateBuild = join(cwd, token);
    await rename(build, privateBuild);
    transport.mockClear().mockResolvedValueOnce(status());
    expect(await run(['plan', privateBuild, ...target])).toMatchObject({
      command: 'plan', next: { argv: ['beacio', 'preview', '<directory>', '--publish', expect.any(String), ...target, '--json'] },
    });
    transport.mockClear();
    await writeFile(join(privateBuild, '.env'), token);
    expect(await run(['plan', privateBuild, ...target])).toMatchObject({ ok: false, error: { code: 'invalid_build' } });
    expect(transport).not.toHaveBeenCalled();
  });
});
