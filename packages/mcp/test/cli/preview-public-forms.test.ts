import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preview, previewJson } from '../../src/cli/commands/preview.js';
import type { PreviewTransport } from '../../src/cli/utils/preview-api.js';
import type { PREVIEW_RELEASE } from '../../src/preview/release.js';
import { packPreview } from '../../src/preview/index.js';
import { grantResponse } from './preview-access.js';

// Exercise the future release in this test file alone. Keep the actual release
// disabled and fail if any operation attempts to leave the in-memory transport.
vi.mock('../../src/preview/release.js', async (importOriginal) => {
  const actual = await importOriginal<{ PREVIEW_RELEASE: typeof PREVIEW_RELEASE }>();
  return { ...actual, PREVIEW_RELEASE: { ...actual.PREVIEW_RELEASE, enabled: true } };
});

const id = 'a'.repeat(32);
const project = ['--project', id];
const transport = vi.fn<PreviewTransport>();
const clock = '2100-01-01T00:00:00.000Z';
let root: string;
let build: string;

beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'beacio-public-forms-'));
  const home = join(root, 'home');
  const app = join(root, 'app');
  build = join(app, 'dist');
  await mkdir(home, { mode: 0o700 });
  await mkdir(build, { recursive: true });
  await writeFile(join(build, 'index.html'), '<main>Device setup</main>');
  vi.stubEnv('HOME', home);
  vi.spyOn(process, 'cwd').mockReturnValue(app);
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'));
  transport.mockReset();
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

describe('beacio public preview eligibility', () => {
  it.each([
    '<INPUT data-hint="a > b" TyPe = PaSsWoRd>',
    '<input type="pass&#x77;ord" autocomplete="off">',
    '<input type=password type=text>',
    '<input autocomplete="section-personal current-password">',
    '<input name="confirm_password">',
    '<textarea autocomplete="new-password"></textarea>',
    '<input autocomplete="section-saved billing cc-number">',
    '<input autocomplete="CC&#45;CsC">',
    '<select autocomplete=cc-exp-month></select>',
    '<input type=tel name="cardNumber">',
    '<input name="cc_num">',
    '<input id="credit-card-number">',
    '<input aria-label="Credit card number">',
    '<input placeholder="CVV">',
    '<input name="cc_cvc">',
    '<script>const text = "password";</script><input type=password>',
    '<svg><title/></svg><input type=password>',
  ])('stops planning, first upload and replacement for %s', async field => {
    const privateText = 'owner-only sample';
    await writeFile(join(build, 'setup.HTM'), '<form>' + privateText + field + '</form>');
    const offline = await previewJson([build, '--spa']);
    if (!offline.ok || offline.command !== 'review') {throw new Error('Expected offline review');}
    expect(offline).toMatchObject({
      valid: true, uploaded: false, hostingEnabled: true,
      consent: { host: { passwordCollection: false, creditCardCollectionOrProcessing: false } },
      next: { action: 'authorized_https', requiresApproval: true, reason: 'public-form', path: 'setup.HTM' },
    });
    expect(offline.next).not.toHaveProperty('argv');
    expect(await readdir(join(root, 'home'))).toEqual([]);
    const publish = [build, '--spa', '--publish', offline.sha256, ...project];
    for (const args of [['plan', build, '--spa', ...project], publish, [...publish, '--replace', '1']]) {
      const result = await previewJson(args, transport);
      expect(result).toMatchObject({
        ok: false, valid: false, uploaded: false, spa: true, sha256: null,
        error: { code: 'invalid_build', outcome: 'not_sent', autoRetry: false },
        issues: [{ code: 'public-form', path: 'setup.HTM', message: expect.stringMatching(/approved HTTPS host/) }],
      });
      expect(result).not.toHaveProperty('url');
      expect(JSON.stringify(result)).not.toContain(privateText);
      expect(JSON.stringify(result)).not.toContain(root);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('keeps a successful static review independent of the public host', async () => {
    const privateName = 'b'.repeat(64);
    const path = privateName + '.html';
    await writeFile(join(build, path), '<input type=password>');
    const snapshot = await packPreview(build);
    if (!snapshot.ok) {throw new Error('Expected an independent build');}
    expect(snapshot).not.toHaveProperty('hostingIssue');
    const result = await previewJson([build]);
    expect(result).toMatchObject({ ok: true, sha256: snapshot.sha256, next: { path: '[hidden].html' } });
    expect(JSON.stringify(result)).not.toContain(privateName);
    const lines: Array<string> = [];
    vi.spyOn(console, 'log').mockImplementation(value => {lines.push(value);});
    await preview([build], transport);
    expect(lines.join('\n')).toContain('host that permits these fields');
    expect(lines.join('\n')).not.toContain(privateName);
    expect(lines.join('\n')).not.toMatch(/preview list|reserve a project/i);
    expect(transport).not.toHaveBeenCalled();
  });

  it('still withholds an independent build when another file includes an embedded credential', async () => {
    await writeFile(join(build, 'index.html'), '<input type=password>');
    await writeFile(join(build, 'later.js'), 'const apiKey = "fixture-value";');
    const result = await previewJson([build]);
    expect(result).toMatchObject({
      ok: false, uploaded: false, sha256: null, next: { action: 'review' },
      issues: [{ code: 'credentials', path: 'later.js' }],
    });
    expect(JSON.stringify(result)).not.toContain('fixture-value');
    expect(transport).not.toHaveBeenCalled();
  });

  it('preserves arbitrary BLE apps, local passcodes, inert text and other file types', async () => {
    const html = [
      '<!doctype html><title>Wallet, password and card number help</title>',
      '<p>Enter a device passcode. Never send a password or credit card number.</p>',
      '<!-- <input type=password> -->',
      '<script>const demo = "<input type=password>";</script>',
      '<style>p::before { content: "<input autocomplete=cc-number>" }</style>',
      '<pre>&lt;input type=password&gt;</pre>',
      '<textarea><input type=password></textarea>',
      '<a href="/password">Reset password</a>',
      '<button name=password>Change password</button>',
      '<input type="button" value="Pay" name="card-number">',
      '<input name=passcode autocomplete=one-time-code inputmode=numeric>',
      '<input name=wallet-address><input name=pairingCode><input name=cardReaderId>',
      '<input name=card><input name=payment><input name=securityCode>',
      '<input type=text type=password><input data-label="password">',
      '<input placeholder="Never use your password here">',
    ].join('');
    await writeFile(join(build, 'index.html'), html);
    await writeFile(join(build, 'example.js'), 'const note = "<input type=password>";');
    await writeFile(join(build, 'guide.txt'), '<input autocomplete=cc-number>');
    const packed = await packPreview(build);
    if (!packed.ok) {throw new Error('Offline packing failed');}
    expect(await previewJson([build])).toMatchObject({
      valid: true, uploaded: false, sha256: packed.sha256, next: { action: 'list' },
    });
    transport.mockResolvedValueOnce(grantResponse(id));
    expect(await previewJson(['reserve', '--confirm-new'], transport)).toMatchObject({ ok: true, project: id });
    transport.mockClear();
    const url = 'https://' + id + '.apps.example/';
    transport.mockResolvedValueOnce(Response.json({
      id, url, sha256: null, state: 'reserved', revision: 0, expiresAt: clock,
    }));
    expect(await previewJson(['plan', build, ...project], transport)).toMatchObject({
      ok: true, canPublish: true, sha256: packed.sha256, next: { action: 'publish' },
    });
    transport.mockResolvedValueOnce(Response.json({
      id, url, sha256: packed.sha256, state: 'preview', revision: 1, expiresAt: clock,
    }));
    expect(await previewJson([build, '--publish', packed.sha256, ...project], transport)).toMatchObject({
      ok: true, command: 'publish', shareable: true, sha256: packed.sha256, url,
    });
    expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT']);
  });
});
