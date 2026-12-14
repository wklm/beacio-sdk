import { createHash } from 'node:crypto';
import { chmod, link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preview } from '../../src/cli/commands/preview.js';
import { previewRequest } from '../../src/cli/utils/preview-api.js';
import type { PreviewTransport } from '../../src/cli/utils/preview-api.js';
import { readPreviewConfig } from '../../src/cli/utils/preview-config.js';
import { packPreview } from '../../src/preview/index.js';
import { decodeQR } from './preview-qr.js';
import { claimAccess, provideClaim } from './preview-access.js';

const id = 'a'.repeat(32);
const target = ['--project', id];
const token = 'b'.repeat(64);
const config = { apiOrigin: 'https://control.example', appsDomain: 'apps.example', id, token };
const endpoint = config.apiOrigin + '/v1/apps/' + id;
const url = `https://${id}.apps.example/`;
const html = '<main>Hello</main>';
const digest = 'e12063501240f69cc70bd18e236dd2767e4a7d83deec471356f5b58c96168861';
const success = { id, url, revision: 1, state: 'preview', sha256: digest, expiresAt: '2100-01-01T00:00:00.000Z' };

let root: string;
let project: string;
let build: string;
let file: string;
let output: Array<string>;
const transport = vi.fn<PreviewTransport>();

function receipt(changes: Record<string, unknown> = {}) {
  return Response.json({ ...success, ...changes }, { status: 200 });
}

async function provision(data = JSON.stringify(config)) {
  await mkdir(join(root, 'home/.config/beacio'), { recursive: true, mode: 0o700 });
  await writeFile(file, data, { mode: 0o600 });
}

function expectPrivate() {
  const log = output.join('\n');
  expect(log).not.toContain(token);
  expect(log).not.toContain(claimAccess);
  expect(log).not.toContain(root);
  expect(log).not.toContain('Bearer');
  expect(globalThis.fetch).not.toHaveBeenCalled();
}

function expectNoLink() {
  expect(output.join('\n')).not.toMatch(/https:|[▀▄█]/);
}

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'beacio-preview-'));
  project = join(root, 'project');
  build = join(project, 'dist');
  file = join(root, 'home/.config/beacio/preview.json');
  await mkdir(build, { recursive: true });
  await mkdir(join(root, 'home'), { mode: 0o700 });
  await writeFile(join(build, 'index.html'), html);
  vi.stubEnv('HOME', join(root, 'home'));
  vi.spyOn(process, 'cwd').mockReturnValue(project);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network access forbidden'));
  output = [];
  vi.spyOn(console, 'log').mockImplementation((...args: Array<unknown>) => {output.push(args.join(' '));});
  transport.mockReset();
  transport.mockImplementation(async () => receipt());
});

afterEach(async () => {
  try {
    expectPrivate();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});

describe('beacio preview', () => {
  it('reviews a build offline and identifies the exact public snapshot without requiring a project', async () => {
    await preview([build], transport);
    const log = output.join('\n');
    expect(log).toContain('1 file · 18 asset bytes · 215 upload bytes');
    expect(log).toContain('"index.html"  18 bytes');
    expect(log).toContain('SHA-256 ' + digest);
    expect(log).toMatch(/public.*URL.*QR code/);
    expect(log).toContain('24 hours after the first upload');
    expect(log).toContain('personal data');
    expect(log).toContain('device programs can survive expiry or deletion');
    expect(log).toContain('stop them independently');
    expect(log).toContain('Hosting is disabled');
    expect(log).toContain('authorized HTTPS site');
    expect(log).toContain('regular Safari tab');
    expect(transport).not.toHaveBeenCalled();
    expectNoLink();
  });

  it('explains approvals and blocks every network operation in the ordinary CLI even with valid local config', async () => {
    await provision();
    await preview(['--help']);
    expect(output.join('\n')).toContain('--replace <revision>');
    expect(output.join('\n')).toContain('--project <id>');
    for (const command of [
      [build, '--publish', digest, ...target], ['status'], ['claim', '--confirm', '0', ...target],
      ['delete', ...target, '--confirm', '3'],
    ]) {
      await expect(preview(command)).rejects.toThrow('Hosting is disabled');
    }
    expectNoLink();
  });

  it('rejects ambiguous approvals and never quotes unknown arguments', async () => {
    for (const command of [
      [], ['--help', token], [build, '--token', token], [build, '--publish'], [build, '--publish', digest.toUpperCase()],
      [build, '--publish', digest, '--publish', digest], [build, '--spa', '--spa'], [build, '--replace', '1'],
      [build, '--publish', digest, '--replace', '0', '--replace', '1'], ['status', token], ['claim'], ['delete'],
      ['delete', '--confirm', '01'], ['delete', '--confirm', '-1'], ['claim', '--confirm', '1.1'],
      ['claim', '--confirm', '9007199254740992'], ['delete', '--confirm', '1', token],
      [build, ...target], ['status', ...target, ...target], [build, '--publish', digest, ...target, ...target],
      ['delete', '--confirm', '1', ...target, ...target], ['claim', '--replace', '1', ...target],
    ]) {
      await expect(preview(command, transport)).rejects.toThrow(/^Invalid preview command\. Run beacio preview --help for the exact syntax\.$/);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('reports packer issues safely and avoids printing a private value in a filename', async () => {
    await writeFile(join(build, token + '.js'), `const password = "${token}";`);
    await expect(preview([build, '--publish', digest, ...target], transport)).rejects.toThrow('Fix the build');
    expect(output.join('\n')).toContain('[credentials] "[hidden].js"');
    expect(transport).not.toHaveBeenCalled();
  });

  it('requires fresh review after a mode or file change', async () => {
    await preview([build, '--spa']);
    expect(output.join('\n')).toContain('single-page app');
    expect(output.join('\n')).not.toContain(digest);
    await expect(preview([build, '--spa', '--publish', digest, ...target], transport)).rejects.toThrow('Digest mismatch');
    // Same path, inode and size. Only a fresh digest binds the reviewed bytes.
    await writeFile(join(build, 'index.html'), '<main>Other</main>');
    await expect(preview([build, '--publish', digest, ...target], transport)).rejects.toThrow('Digest mismatch');
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects a project credential even when included literally in an otherwise valid approved asset', async () => {
    await provision();
    await writeFile(join(build, 'extra.txt'), token);
    const result = await packPreview(build);
    if (!result.ok) {throw new Error('Expected a valid fixture');}
    await expect(preview([build, '--publish', result.sha256, ...target], transport)).rejects.toThrow('Remove private credentials');
    expect(transport).not.toHaveBeenCalled();
  });

  it('binds the reviewed bytes to a create-only PUT and shows a QR containing only the public URL', async () => {
    await provision();
    transport.mockImplementationOnce(async (requestUrl, init) => {
      await writeFile(join(build, 'index.html'), '<main>Subsequent build</main>');
      expect(requestUrl).toBe(endpoint);
      expect(init).toMatchObject({ method: 'PUT', redirect: 'error', cache: 'no-store', credentials: 'omit' });
      const headers = new Headers(init.headers);
      expect(headers.get('Authorization')).toBe('Bearer ' + token);
      expect(headers.get('If-None-Match')).toBe('*');
      expect(headers.has('If-Match')).toBe(false);
      expect(headers.get('Content-Type')).toBe('application/octet-stream');
      expect(headers.get('X-Beacio-SHA256')).toBe(digest);
      if (!(init.body instanceof Uint8Array)) {throw new Error('Missing bytes');}
      expect(createHash('sha256').update(init.body).digest('hex')).toBe(digest);
      expect(Buffer.from(init.body).toString('utf8')).toContain(html);
      return Response.json(success, { status: 201 });
    });
    await preview([build, ...target, '--publish', digest], transport);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(output).toContain(url);
    expect(decodeQR(output.at(-1) ?? '')).toBe(url);
  });

  it('uses the exact conditional headers on replace, status, claim and permanent deletion', async () => {
    await provision();
    await provideClaim(join(root, 'home'), id);
    transport.mockResolvedValueOnce(receipt({ revision: 2 }))
      .mockResolvedValueOnce(receipt({ revision: 2 }))
      .mockResolvedValueOnce(receipt({ state: 'pending', revision: 3 }))
      .mockResolvedValueOnce(receipt({ state: 'deleted', revision: 4, expiresAt: null, sha256: null }));
    await preview([build, '--publish', digest, ...target, '--replace', '1'], transport);
    await preview(['status'], transport);
    await preview(['claim', '--confirm', '2', ...target], transport);
    expect(output.join('\n')).toContain('Awaiting operator review');
    output.length = 0;
    await preview(['delete', ...target, '--confirm', '3'], transport);
    expect(output.join('\n')).toContain('origin remains retired');
    expectNoLink();
    const requests = transport.mock.calls.map(([requestUrl, init]) => {
      const headers = new Headers(init.headers);
      expect(headers.get('Authorization')).toBe('Bearer ' + (init.method === 'POST' ? claimAccess : token));
      expect(headers.has('If-None-Match')).toBe(false);
      expect(init.redirect).toBe('error');
      return [requestUrl, init.method, headers.get('If-Match'), Boolean(init.body)];
    });
    expect(requests).toEqual([
      [endpoint, 'PUT', '"1"', true], [endpoint, 'GET', null, false],
      [endpoint + '/claim', 'POST', '"2"', false], [endpoint, 'DELETE', '"3"', false],
    ]);
  });
});

describe('project and receipt validation', () => {
  it('refuses every mutation when the project is missing, malformed or changed after status', async () => {
    await provision();
    await preview(['status'], transport);
    expect(output).toContain(`Project ${id} · preview · revision 1`);
    output.length = 0;
    transport.mockClear();
    const other = 'd'.repeat(32);
    await provision(JSON.stringify({ ...config, id: other, token: 'e'.repeat(64) }));
    for (const command of [
      [build, '--publish', digest], [build, '--publish', digest, '--replace', '1'],
      ['claim', '--confirm', '1'], ['delete', '--confirm', '1'],
    ]) {
      for (const suffix of [[], ['--project', token], ['--project', id.toUpperCase()]]) {
        await expect(preview([...command, ...suffix], transport)).rejects.toThrow(/^Use --project <id>.*Never pass a credential\.$/);
      }
      await expect(preview([...command, ...target], transport)).rejects.toThrow(
        command[0] === 'claim' ? 'Claim access is missing' : 'Project mismatch. No request sent.',
      );
    }
    const switched = await readPreviewConfig();
    // @ts-expect-error The same project check also protects direct callers.
    await expect(previewRequest(switched, { kind: 'delete', revision: 1 }, transport)).rejects.toThrow('Project mismatch');
    expect(transport).not.toHaveBeenCalled();
    expect(output.join('\n')).not.toContain(other);
    expect(output.join('\n')).not.toContain(switched.token);
    expectNoLink();
  });

  it('shows which build won after a lost reply without replaying the upload', async () => {
    await provision();
    const winner = 'c'.repeat(64);
    transport.mockRejectedValueOnce(new Error(token)).mockResolvedValueOnce(receipt({ sha256: winner }));
    await expect(preview([build, '--publish', digest, ...target], transport)).rejects.toThrow('Check beacio preview status');
    expectNoLink();
    await preview(['status'], transport);
    expect(transport.mock.calls.map(([, init]) => init.method)).toEqual(['PUT', 'GET']);
    expect(output).not.toContain('SHA-256 ' + digest);
    expect(output).toContain('SHA-256 ' + winner);
    expect(output.indexOf('SHA-256 ' + winner)).toBeLessThan(output.indexOf(url));
    expect(output.join('\n')).toContain('Stop if either differs');
  });

  it('requires an owner-only regular config file outside both project and build, including linked paths', async () => {
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    await provision();
    await expect(readPreviewConfig(join(root, 'home'))).rejects.toThrow('0600');
    const uid = process.getuid!();
    vi.spyOn(process, 'getuid').mockReturnValueOnce(uid + 1);
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    vi.mocked(process.cwd).mockReturnValue(root);
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    vi.mocked(process.cwd).mockReturnValue(project);
    await chmod(file, 0o640);
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    await chmod(file, 0o600);
    await link(file, join(project, 'shared'));
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    await rm(join(project, 'shared'));
    await rename(file, file + '.original');
    await symlink(file + '.original', file);
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    await rm(file);
    await mkdir(file);
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    expect(transport).not.toHaveBeenCalled();
  });

  it('refuses a config reached through a linked parent directory', async () => {
    await provision();
    const dir = join(root, 'home/.config/beacio');
    await rename(dir, join(root, 'elsewhere'));
    await symlink(join(root, 'elsewhere'), dir, 'dir');
    await expect(preview(['status'], transport)).rejects.toThrow('0600');
    expect(transport).not.toHaveBeenCalled();
  });

  it('requires the two reserved hosts and strictly validates the project and credential shape', async () => {
    for (const data of [
      token, ' '.repeat(4097), ...[
        { id: id.toUpperCase() }, { token: token.slice(1) }, { token: token.toUpperCase() }, { debug: true },
        { apiOrigin: 'https://control.example/' }, { apiOrigin: 'https://control.example:443' },
        { apiOrigin: 'https://user@control.example' }, { apiOrigin: 'https://control.example.evil.example' },
        { apiOrigin: 'https://CONTROL.example' }, { apiOrigin: 'http://control.example' },
        { appsDomain: 'control.example' }, { appsDomain: 'apps.example/' }, { appsDomain: 'other.example' },
      ].map(value => JSON.stringify({ ...config, ...value })),
    ]) {
      await provision(data);
      await expect(preview(['status'], transport)).rejects.toThrow('0600');
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('never retries or renders remote failures, including stale revisions and denied requests', async () => {
    await provision();
    for (const status of [302, 401, 403, 409, 412, 413, 429, 500]) {
      const response = new Response(token, { status, headers: { Location: url } });
      transport.mockResolvedValueOnce(response);
      await expect(preview(['delete', '--confirm', '2', ...target], transport)).rejects.toThrow(
        status === 429 ? /HTTP 429.*Wait before retrying.*No automatic retry/ : `HTTP ${status}`,
      );
      expect(response.bodyUsed).toBe(false);
    }
    transport.mockRejectedValueOnce(new Error(token));
    await expect(preview(['status'], transport)).rejects.toThrow(/^Could not confirm the preview request\./);
    expect(transport).toHaveBeenCalledTimes(9);
    expectNoLink();
  });

  it('rejects unverified endpoints, receipts, extra metadata and inconsistent revisions', async () => {
    await provision();
    await provideClaim(join(root, 'home'), id);
    const redirected = Object.defineProperty(receipt(), 'redirected', { value: true });
    const unexpected = Object.defineProperty(receipt(), 'url', { value: 'https://other.example/' });
    for (const response of [
      redirected, unexpected, new Response(), new Response(token), new Response(' '.repeat(4096) + JSON.stringify(success)),
      receipt({ id: 'c'.repeat(32) }), receipt({ url: url + '?' + token }), receipt({ url: url + 'path' }),
      receipt({ url: 'https://other.example/' }), receipt({ state: 'unknown' }), receipt({ expiresAt: 'tomorrow' }),
      receipt({ revision: -1 }), receipt({ revision: 1.5 }), receipt({ token }), receipt({ revision: 0 }),
      receipt({ state: 'reserved' }), receipt({ state: 'claimed' }), receipt({ expiresAt: null }),
      receipt({ sha256: token }), receipt({ sha256: null }), receipt({ sha256: undefined }),
      receipt({ sha256: digest.toUpperCase() }), receipt({ sha256: digest.slice(1) }),
      receipt({ state: 'deleted', expiresAt: null }), receipt({ state: 'reserved', revision: 0 }),
    ]) {
      transport.mockResolvedValueOnce(response);
      await expect(preview(['status'], transport)).rejects.toThrow('Could not verify');
    }
    for (const command of [
      [build, '--publish', digest, '--replace', '3'], ['claim', '--confirm', '0'], ['delete', '--confirm', '0'],
    ]) {
      await expect(preview([...command, ...target], transport)).rejects.toThrow('Could not verify');
    }
    expectNoLink();
  });

  it('accepts one exact update and rejects stale or skipped revisions and unexpected transitions', async () => {
    await provision();
    const replace = [build, '--publish', digest, '--replace', '4', ...target];
    for (const response of [
      receipt({ revision: 4 }), receipt({ revision: 6 }), receipt({ state: 'pending', revision: 5 }),
      receipt({ state: 'claimed', revision: 5 }), receipt({ state: 'suspended', revision: 5, expiresAt: null }),
      receipt({ revision: 5, sha256: 'c'.repeat(64) }),
    ]) {
      transport.mockResolvedValueOnce(response);
      await expect(preview(replace, transport)).rejects.toThrow('Could not verify');
    }
    transport.mockResolvedValueOnce(receipt({ state: 'claimed', expiresAt: null }));
    await expect(preview([build, '--publish', digest, ...target], transport)).rejects.toThrow('Could not verify');
    expectNoLink();
    transport.mockResolvedValueOnce(receipt({ state: 'claimed', revision: 5, expiresAt: null }));
    await preview(replace, transport);
    expect(output).toContain(url);
  });

  it('reveals a link only in a live, unexpired state', async () => {
    await provision();
    for (const response of [
      receipt({ state: 'reserved', revision: 0, sha256: null }), receipt({ state: 'deleted', expiresAt: null, sha256: null }),
      receipt({ state: 'expired', expiresAt: '2020-03-01T10:00:00Z', sha256: null }),
      receipt({ state: 'suspended', expiresAt: null, sha256: null }),
    ]) {
      transport.mockResolvedValueOnce(response);
      await preview(['status'], transport);
    }
    transport.mockResolvedValueOnce(receipt({ expiresAt: '2000-01-01T00:00:00Z' }));
    await preview(['status'], transport);
    expectNoLink();
    expect(output.join('\n')).not.toContain('SHA-256');
    for (const hint of ['No upload yet', 'origin remains retired', 'has expired', 'Contact the operator']) {
      expect(output.join('\n')).toContain(hint);
    }
    for (const state of ['preview', 'pending', 'claimed']) {
      output.length = 0;
      transport.mockResolvedValueOnce(receipt({ state, expiresAt: state === 'claimed' ? null : success.expiresAt }));
      await preview(['status'], transport);
      expect(output).toContain('SHA-256 ' + digest);
      expect(output).toContain(url);
    }
  });
});
