import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { share, shareJson } from '../../src/cli/commands/share.js';
import { packPreview } from '../../src/preview/index.js';
import type { PreviewTransport } from '../../src/cli/utils/preview-api.js';
import { decodeQR } from './preview-qr.js';

const html = '<main>Reviewed output</main>';
const origin = 'https://test-page-only.trycloudflare.com';
const url = origin + '/';
const secret = 'private-test-input';
const banner = [
  'process.stderr.write("INF | https://test-page-");',
  'setTimeout(() => {',
  '  console.error("only.trycloudflare.com  |");',
  '  console.error("INF Registered tunnel connection connIndex=0");',
  '}, 5);',
].join('\n');

let root: string;
let cwd: string;
let directory: string;
let tools: string;
let trace: string;
let signal: AbortController;
let digest: string;
const transport = vi.fn<PreviewTransport>();
const print = vi.fn();
const args = (...flags: Array<string>) => ['dist', ...flags, '--yes', digest];
const environment = () => ({ signal: signal.signal, transport, startupMs: 4000 });
const run = async (input: Array<string>, timeoutMs?: number) => {
  const result = await shareJson(input, { ...environment(), ...(timeoutMs ? { startupMs: timeoutMs } : {}) });
  const json = JSON.stringify(result);
  expect(json).not.toContain(root);
  expect(json).not.toContain(secret);
  expect(json).not.toContain(html);
  if (!result.ok) {
    expect(result).not.toHaveProperty('url');
    expect(result).not.toHaveProperty('qr');
    expect(json).not.toContain(origin);
  }
  return result;
};

function stub(source = banner, ignoreStop = false) {
  const script = [
    '#!' + process.execPath,
    'const fs = require("node:fs");',
    'const path = require("node:path");',
    'const args = process.argv.slice(2);',
    'const config = fs.readFileSync(args[args.indexOf("--config") + 1], "utf8");',
    'const record = { cwd: process.cwd(), env: process.env, args, config, pid: process.pid };',
    'fs.writeFileSync(path.join(__dirname, "trace.json"), JSON.stringify(record));',
    'console.error("' + secret + '");',
    'console.log("' + secret + '");',
    ignoreStop ? 'process.on("SIGTERM", () => {});' : 'process.on("SIGTERM", () => process.exit(0));',
    'setInterval(() => {}, 1000);',
    source,
  ];
  writeFileSync(join(tools, 'cloudflared'), script.join('\n'), { mode: 0o700 });
}

function invocation() {
  const result = z.object({
    cwd: z.string(), args: z.array(z.string()), env: z.record(z.string(), z.string()), config: z.string(), pid: z.number(),
  }).parse(JSON.parse(readFileSync(trace, 'utf8')));
  const local = result.args[result.args.indexOf('--url') + 1];
  expect(local).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  return { ...result, local };
}

function localRead(path: string, method = 'GET', headers: Record<string, string> = {}) {
  const local = new URL(invocation().local);
  return new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port: local.port, path, method, headers, agent: false, timeout: 1000,
    }, response => {
      const chunks: Array<Buffer> = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode ?? 0, headers: response.headers, text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Loopback request timed out')));
    req.end();
  });
}

function page(text = html, type = 'text/html; charset=utf-8', address = url) {
  const response = new Response(text, { headers: { 'Content-Type': type } });
  Object.defineProperty(response, 'url', { value: address });
  return response;
}

async function stop() {
  signal.abort();
  if (!existsSync(trace)) {return;}
  const child = invocation();
  await vi.waitFor(() => {
    expect(() => process.kill(child.pid, 0)).toThrow();
    expect(existsSync(child.cwd)).toBe(false);
  }, { timeout: 4000 });
  await expect(localRead('/')).rejects.toThrow();
}

beforeEach(async () => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'beacio-share-'));
  cwd = join(root, 'project');
  directory = join(cwd, 'dist');
  tools = join(root, 'tools');
  trace = join(tools, 'trace.json');
  signal = new AbortController();
  mkdirSync(directory, { recursive: true });
  mkdirSync(tools);
  writeFileSync(join(directory, 'index.html'), html);
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No external network in tests'));
  vi.spyOn(console, 'log').mockImplementation(print);
  vi.spyOn(console, 'error').mockImplementation(print);
  vi.stubEnv('PATH', tools);
  vi.stubEnv('TUNNEL_TOKEN', secret);
  vi.stubEnv('TUNNEL_CONFIG', secret);
  vi.stubEnv('HTTPS_PROXY', secret);
  vi.stubEnv('CLOUDFLARE_API_TOKEN', secret);
  const review = await packPreview(directory);
  if (!review.ok) {throw new Error('Fixture must produce a valid build');}
  digest = review.sha256;
  transport.mockResolvedValue(page());
});

afterEach(async () => {
  try {
    await stop();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(print.mock.calls.flat().join(' ')).not.toContain(secret);
  } finally {
    signal.abort();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    print.mockReset();
    transport.mockReset();
    rmSync(root, { force: true, recursive: true });
  }
});

describe('private review', () => {
  it('describes the two steps and returns the preview digest without starting a connector', async () => {
    stub();
    for (const flags of [[], ['-h'], ['--help']]) {
      expect(await run(flags)).toMatchObject({
        schema: 'beacio.cli.v1', command: 'share', help: true, ok: true,
        actions: { review: { effect: 'read', requiresApproval: false }, share: { effect: 'change', requiresApproval: true } },
      });
    }
    const result = await run(['dist']);
    expect(result).toMatchObject({
      ok: true, command: 'share', status: 'reviewed', public: false, sha256: digest,
      files: [{ path: 'index.html', size: Buffer.byteLength(html) }],
      next: { requiresApproval: true, argv: ['beacio', 'share', ...args(), '--json'] },
    });
    expect(result).not.toHaveProperty('url');
    expect(await run(['dist', '--spa'])).toMatchObject({ ok: true, sha256: expect.not.stringMatching(digest) });
    await share(['dist'], environment());
    expect(print.mock.calls.flat().join(' ')).toContain('--yes ' + digest);
    expect(existsSync(trace)).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects project roots, ports, traversal, extra arguments, private assets and changed builds before network access', async () => {
    stub();
    await expect(share(['dist', '--yes', secret], environment())).rejects.toMatchObject({
      code: 'invalid_arguments', message: expect.not.stringContaining(secret),
    });
    writeFileSync(join(cwd, 'index.html'), html);
    mkdirSync(join(cwd, '8080'));
    writeFileSync(join(cwd, '8080', 'index.html'), html);
    symlinkSync(directory, join(cwd, 'alias'), 'dir');
    for (const input of [
      ['.'], ['dist/..'], ['..'], ['8080'], ['http://localhost:3000'], ['alias'], ['--port', '8080'],
      ['dist', '--yes'], ['dist', '--yes', secret], ['dist', '--yes', 'a'.repeat(64)],
      [...args(), '--yes', digest], [...args(), '--spa'], [...args(), '--help'], [...args(), secret],
      ['dist', '--spa', '--spa'], ['dist', '--publish', digest],
    ]) {expect(await run(input)).toMatchObject({ ok: false });}
    writeFileSync(join(directory, '.env'), secret);
    expect(await run(args())).toMatchObject({ ok: false, error: { code: 'invalid_build' } });
    rmSync(join(directory, '.env'));
    writeFileSync(join(directory, 'index.html'), '<p>Changed</p>');
    expect(await run(args())).toMatchObject({ ok: false, error: { code: 'digest_mismatch' } });
    writeFileSync(join(directory, 'index.html'), '<script>const password = "' + secret + '";</script>');
    expect(await run(['dist'])).toMatchObject({ ok: false, error: { code: 'invalid_build' } });
    expect(existsSync(trace)).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(['<input type="password">', '<input autocomplete="cc-number">'])(
    'blocks direct review and approved sharing of %s before starting a connector', async field => {
      stub();
      writeFileSync(join(directory, 'setup.html'), '<form>' + secret + field + '</form>');
      const local = await packPreview(directory, { spa: true });
      if (!local.ok) {throw new Error('Expected a valid private build');}
      for (const flags of [[], ['--yes', local.sha256]]) {
        const input = ['dist', '--spa', ...flags];
        const result = await run(input);
        expect(result).toMatchObject({
          ok: false, status: 'blocked', phoneAccess: 'blocked',
          error: { code: 'invalid_build', exposurePossible: false, autoRetry: false },
          issues: [{ code: 'public-form' }],
          next: {
            action: 'authorized_https', requiresApproval: true, reason: 'public-form',
            message: expect.stringMatching(/private.*approved HTTPS host/),
          },
        });
        expect(result).not.toHaveProperty('next.argv');
        expect(result).not.toHaveProperty('sha256');
        expect(JSON.stringify(result)).not.toContain('--yes');
        await expect(share(input, environment())).rejects.toMatchObject({
          code: 'invalid_build', message: expect.stringMatching(/password.*payment card.*private/i),
        });
      }
      expect(existsSync(trace)).toBe(false);
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it('requires local fixes first if restricted HTML also ships with private data', async () => {
    stub();
    writeFileSync(join(directory, 'index.html'), '<input type=password>');
    writeFileSync(join(directory, 'later.js'), 'const apiKey = "' + secret + '";');
    expect(await run(['dist', '--spa'])).toMatchObject({
      ok: false, issues: [{ code: 'public-form' }, { code: 'credentials' }],
      next: { action: 'review', argv: ['beacio', 'share', 'dist', '--spa', '--json'] },
    });
    expect(existsSync(trace)).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it('keeps output private when a trusted connector is absent and never executes project scripts', async () => {
    const projectBin = join(cwd, 'node_modules', '.bin');
    mkdirSync(projectBin, { recursive: true });
    tools = projectBin;
    stub();
    trace = join(tools, 'trace.json');
    vi.stubEnv('PATH', projectBin);
    const result = await run(args());
    expect(result).toMatchObject({
      ok: false, error: { code: 'cloudflared_missing', message: expect.stringContaining('brew install cloudflared') },
      next: { action: 'authorized_https', message: expect.stringContaining('private') },
    });
    expect(existsSync(trace)).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('controlled launch', () => {
  it('serves the approved snapshot on loopback, verifies the page, decodes the QR and stops cleanly', async () => {
    stub();
    transport.mockImplementation(async (endpoint, init) => {
      expect(endpoint).toBe(url);
      expect(init).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store' });
      expect(new Headers(init.headers).has('Authorization')).toBe(false);
      writeFileSync(join(directory, 'index.html'), '<main>New private work</main>');
      writeFileSync(join(directory, 'new.js'), secret);
      const local = await localRead('/');
      expect(local.status).toBe(200);
      return page(local.text);
    });
    const result = await run(args());
    expect(result).toMatchObject({
      ok: true, command: 'share', status: 'sharing', url, origin, sha256: digest, hardwareVerified: false,
      public: true, temporary: true, next: { action: 'open_in_safari' },
    });
    expect(decodeQR(z.object({ qr: z.string() }).parse(result).qr)).toBe(url);
    expect(transport).toHaveBeenCalledOnce();
    const child = invocation();
    expect(child.args[0]).toBe('tunnel');
    expect(child.args).toContain('--no-autoupdate');
    expect(child.args).toContain('127.0.0.1:0');
    expect(child.env.HOME).toBe(child.cwd);
    expect(child.env.XDG_CONFIG_HOME).toBe(child.cwd);
    expect(JSON.stringify(child.env)).not.toContain(secret);
    expect(child.cwd.startsWith(cwd)).toBe(false);
    expect(child.config.trim()).toBe('{}');
    expect(await localRead('/index.html?v=1')).toMatchObject({
      status: 200, text: html,
      headers: { 'cache-control': expect.stringContaining('no-store'), 'permissions-policy': 'bluetooth=(self)' },
    });
    expect(await localRead('/', 'HEAD')).toMatchObject({ status: 200, text: '' });
    for (const path of ['/new.js', '/.git', '/%2e%2e/index.html', '/x%2findex.html', '/%', '//other', '/no-page']) {
      expect((await localRead(path)).status).toBe(404);
    }
    for (const [method, headers] of [
      ['POST', {}], ['GET', { 'Service-Worker': 'script' }], ['GET', { 'Sec-Fetch-Dest': 'serviceworker' }],
      ['GET', { Authorization: 'test' }], ['GET', { Host: 'untrusted.invalid' }],
    ] as const) {
      expect((await localRead('/', method, headers)).status).not.toBe(200);
    }
    await stop();
  });

  it('supports an explicitly reviewed SPA with exact static assets, nested indexes and navigation-only fallback', async () => {
    stub();
    mkdirSync(join(directory, 'docs'));
    writeFileSync(join(directory, 'docs/index.html'), '<main>Docs</main>');
    writeFileSync(join(directory, 'app.js'), 'console.log(1)');
    const form = '<input name=pairingCode autocomplete=one-time-code inputmode=numeric>';
    writeFileSync(join(directory, 'pair.html'), form);
    const review = await run(['dist', '--spa']);
    if (!review.ok || !('sha256' in review)) {throw new Error('Expected valid SPA fixture');}
    expect(await run(['dist', '--spa', '--yes', review.sha256])).toMatchObject({ ok: true, spa: true });
    expect(await localRead('/pair.html')).toMatchObject({ status: 200, text: form });
    expect(await localRead('/docs/')).toMatchObject({ status: 200, text: '<main>Docs</main>' });
    expect(await localRead('/app.js')).toMatchObject({ status: 200, text: 'console.log(1)' });
    expect(await localRead('/app', 'GET', { Accept: 'text/html' })).toMatchObject({ status: 200, text: html });
    expect((await localRead('/app')).status).toBe(404);
    expect((await localRead('/app.js.map', 'GET', { Accept: 'text/html' })).status).toBe(404);
  });

  it.each([
    'http://test-page-only.trycloudflare.com',
    'https://test-page-only.trycloudflare.com.other.example',
    'https://test-page-only.trycloudflare.com@localhost',
    'https://test-page-only.trycloudflare.com:9090',
    'https://test-page-only.trycloudflare.com/path',
    'https://test-page-only.trycloudflare.com?secret=1',
    'https://sub.domain.trycloudflare.com',
    'https://localhost',
  ])('does not contact an untrusted announcement %s', async endpoint => {
    stub('console.log(' + JSON.stringify(endpoint) + '); setTimeout(() => process.exit(1), 25);');
    expect(await run(args())).toMatchObject({ ok: false });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(['redirect', 'wrong host', 'oversize', 'wrong bytes', 'wrong type', 'failed', 'unavailable'])('withholds the URL and cleans up on %s', async kind => {
    stub();
    if (kind === 'redirect') {transport.mockResolvedValue(Response.redirect('https://example.com/'));}
    if (kind === 'wrong host') {transport.mockResolvedValue(page(html, 'text/html', 'https://other.invalid/'));}
    if (kind === 'oversize') {transport.mockResolvedValue(page(html + 'x'));}
    if (kind === 'wrong bytes') {transport.mockResolvedValue(page(html.replace('Reviewed', 'Modified')));}
    if (kind === 'wrong type') {transport.mockResolvedValue(page(html, 'text/plain'));}
    if (kind === 'failed') {transport.mockRejectedValue(new Error(secret));}
    if (kind === 'unavailable') {transport.mockResolvedValue(new Response(secret, { status: 503 }));}
    expect(await run(args())).toMatchObject({ ok: false, error: { code: 'verification_failed' } });
    expect(transport).toHaveBeenCalledOnce();
    expect(existsSync(invocation().cwd)).toBe(false);
  });

  it('bounds startup and escalates cleanup when the connector ignores termination', async () => {
    stub('', true);
    expect(await run(args(), 400)).toMatchObject({ ok: false, error: { code: 'startup_timeout' } });
    expect(transport).not.toHaveBeenCalled();
    expect(existsSync(invocation().cwd)).toBe(false);
  }, 8000);

  it('bounds verification even if a transport never resolves', async () => {
    stub();
    transport.mockImplementation(() => new Promise<Response>(() => {}));
    expect(await run(args(), 1000)).toMatchObject({ ok: false, error: { code: 'startup_timeout' } });
    expect(transport).toHaveBeenCalledOnce();
    expect(existsSync(invocation().cwd)).toBe(false);
  });
});

const moduleUrl = new URL('../../dist/cli/commands/share.js', import.meta.url);
it.runIf(existsSync(moduleUrl)).each(['SIGINT', 'SIGTERM', 'connector'] as const)(
  'releases the CLI, connector, scratch directory and listener on %s', async mode => {
    stub();
    const program = [
      'import { shareJson } from ' + JSON.stringify(moduleUrl.href) + ';',
      'const transport = async url => {',
      '  const response = new Response(' + JSON.stringify(html) + ', { headers: { "Content-Type": "text/html" } });',
      '  Object.defineProperty(response, "url", { value: url });',
      '  return response;',
      '};',
      'const result = await shareJson(' + JSON.stringify(args()) + ', { transport });',
      'console.log(JSON.stringify(result));',
      'if (!result.ok) process.exitCode = 1;',
    ].join('\n');
    const cli = spawn(process.execPath, ['--input-type=module', '--eval', program], {
      cwd, env: { PATH: tools }, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const done = once(cli, 'close');
    let output = '';
    let errors = '';
    cli.stdout.on('data', chunk => {output += String(chunk);});
    cli.stderr.on('data', chunk => {errors += String(chunk);});
    try {
      await vi.waitFor(() => expect(output.endsWith('\n'), errors).toBe(true), { timeout: 5000 });
      expect(JSON.parse(output)).toMatchObject({ status: 'sharing', url });
      expect(cli.exitCode).toBeNull();
      if (mode === 'connector') {process.kill(invocation().pid, 'SIGTERM');}
      else {cli.kill(mode);}
      expect(await done).toEqual([mode === 'connector' ? 1 : 0, null]);
      expect(output.split('\n')).toHaveLength(2);
      expect(errors).toBe('');
      expect(existsSync(invocation().cwd)).toBe(false);
    } finally {
      if (cli.exitCode === null && cli.signalCode === null) {cli.kill('SIGTERM');}
    }
  }, 10_000,
);
