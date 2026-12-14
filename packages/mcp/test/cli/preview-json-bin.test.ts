import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PREVIEW_LIMITS } from '../../src/preview/format.js';

const entry = join(import.meta.dirname, '../../dist/cli/index.js');
const id = 'a'.repeat(32);
const secret = 'b'.repeat(64);
const digest = 'e12063501240f69cc70bd18e236dd2767e4a7d83deec471356f5b58c96168861';

// Exercise stdout through a real pipe. The build, status, unknown values and
// invalid approvals must all yield exactly one parseable result, even on failure.
describe.runIf(existsSync(entry))('beacio preview --json binary', () => {
  let root: string;
  let home: string;
  let project: string;
  let build: string;

  beforeEach(() => {
    root = mkdtempSync(join(realpathSync(tmpdir()), 'beacio-preview-bin-'));
    home = join(root, 'home');
    project = join(root, 'project');
    build = join(project, 'site');
    mkdirSync(build, { recursive: true });
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(join(build, 'index.html'), '<main>Hello</main>');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function run(args: Array<string>, ok: boolean, failure = 1) {
    const { error, stdout, stderr, status } = spawnSync(process.execPath, [entry, ...args], {
      cwd: project, env: { ...process.env, HOME: home }, encoding: 'utf8', timeout: 20_000,
    });
    expect(error).toBeUndefined();
    expect(stderr).toBe('');
    expect(status).toBe(ok ? 0 : failure);
    expect(stdout.split('\n')).toEqual([expect.any(String), '']);
    expect(stdout).not.toContain(root);
    expect(stdout).not.toContain(secret);
    expect(stdout).not.toMatch(/[▀▄█]|Bearer|<main>Hello/);
    const result: unknown = JSON.parse(stdout);
    expect(result).toMatchObject({ schema: 'beacio.preview.v1', ok, hostingEnabled: false });
    return result;
  }

  it('describes the exact command, constraints, approvals and disabled actions in either flag order', () => {
    const help = run(['--json', 'preview'], true);
    expect(run(['preview', '--help', '--json'], true)).toEqual(help);
    expect(help).toMatchObject({
      command: 'help',
      actions: {
        review: { available: true, effect: 'offline', optional: ['--spa'], requiresApproval: false },
        list: { available: true, effect: 'offline', argv: ['beacio', 'preview', 'list', '--json'] },
        reserve: {
          available: false, effect: 'change', requiresApproval: true,
          argv: ['beacio', 'preview', 'reserve', '--confirm-new', '--json'],
        },
        plan: {
          available: false, effect: 'read', requiresApproval: false, optional: ['--spa'],
          argv: ['beacio', 'preview', 'plan', '<directory>', '--project', '<id>', '--json'],
        },
        status: {
          available: false, effect: 'read', requiresApproval: false,
          argv: ['beacio', 'preview', 'status', '--project', '<id>', '--json'],
        },
        publish: { available: false, effect: 'change', requiresApproval: true, expectedRevision: 0 },
        replace: { available: false, approvalFields: ['project', 'sha256', 'spa', 'revision'] },
        claim: { available: false, approvalFields: ['project', 'revision'] },
        delete: { available: false, approvalFields: ['project', 'revision'] },
      },
      limits: {
        ...PREVIEW_LIMITS,
        buildsPerProjectRollingHour: 6,
        assetBytesPerProjectUtcHour: 134_217_728,
      },
      consent: {
        host: {
          provider: 'cloudflare', plan: 'free', paidFallback: false,
          creditCardCollectionOrProcessing: false, protectedHealthInformationStorageOrTransmission: false,
        },
        accountRequired: false, reservationHours: 24, reservationUploadsFiles: false,
        publicFiles: true, publicLink: true, updatesExtendExpiry: false, previewHoursFromFirstUpload: 24,
        claimRequestsReviewOnly: true, deletionRetiresOrigin: true,
      },
      errors: expect.arrayContaining(['invalid_build', 'hosting_disabled', 'revision_conflict', 'invalid_receipt']),
      next: { action: 'review', argv: ['beacio', 'preview', '<directory>', '--json'] },
      exitCodes: { success: 0, failure: 1 },
    });
  }, 50_000);

  it('keeps new projects unavailable without creating settings or inferring consent', () => {
    expect(run(['preview', 'list', '--json'], true)).toMatchObject({
      command: 'list', projects: [], actions: { reserve: { requiresApproval: true, available: false } },
      next: { action: 'review' },
    });
    expect(run(['preview', 'reserve', '--json'], false)).toMatchObject({
      command: 'reserve', error: { code: 'approval_required', outcome: 'not_sent' },
    });
    for (const command of [
      ['reserve', '--confirm-new'], ['plan', 'site', '--project', id], ['status', '--project', id],
    ]) {
      expect(run(['--json', 'preview', ...command], false)).toMatchObject({
        command: command[0], error: { code: 'hosting_disabled', outcome: 'not_sent', autoRetry: false },
      });
    }
    expect(readdirSync(home)).toEqual([]);
  }, 50_000);

  it('returns a deterministic offline review without reading a project file', () => {
    const result = run(['preview', 'site', '--json'], true);
    expect(result).toMatchObject({
      command: 'review', valid: true, uploaded: false, spa: false, sha256: digest,
      fileCount: 1, assetBytes: 18, uploadBytes: 215, issueCount: 0, issues: [],
      files: [{ path: 'index.html', size: 18, type: 'text/html; charset=utf-8' }],
      consent: { warnings: expect.arrayContaining([expect.stringMatching(/Cloudflare Free.*credit card.*protected health information/)]) },
      next: { action: 'authorized_https', requiresApproval: true },
    });
    const spa = run(['preview', '--json', 'site', '--spa'], true);
    expect(spa).toMatchObject({ valid: true, spa: true, uploaded: false, sha256: expect.not.stringMatching(digest) });
  }, 50_000);

  it('drains long error responses and never includes raw file contents or private values', () => {
    for (let n = 0; n < 600; n++) {
      writeFileSync(join(build, 'secret-' + n + '-' + secret + '.txt'), secret);
    }
    const result = run(['preview', 'site', '--spa', '--json'], false);
    expect(result).toMatchObject({
      command: 'review', valid: false, spa: true, uploaded: false, sha256: null, issueCount: 600,
      error: { code: 'invalid_build', outcome: 'not_sent', recovery: 'review', autoRetry: false },
      issues: expect.arrayContaining([expect.objectContaining({ code: 'credentials', path: 'secret-599-[hidden].txt' })]),
    });
    expect(JSON.stringify(result).length).toBeGreaterThan(65_536);
  }, 25_000);

  it('refuses unknown arguments, a changed review and all live operations with a valid project file', () => {
    const owner = join(home, '.config/beacio');
    mkdirSync(owner, { recursive: true, mode: 0o700 });
    writeFileSync(join(owner, 'preview.json'), JSON.stringify({
      apiOrigin: 'https://control.example', appsDomain: 'apps.example', id, token: secret,
    }), { mode: 0o600 });
    const publish = ['site', '--publish', digest, '--project', id];
    const confirmation = ['--confirm', '1', '--project', id];
    expect(run(['preview', 'site', '--token', secret, '--json'], false, 2)).toMatchObject({
      error: { code: 'invalid_arguments', outcome: 'not_sent' },
      next: { action: 'help', argv: ['beacio', 'preview', '--help', '--json'] },
    });
    expect(run(['preview', ...publish, '--spa', '--json'], false)).toMatchObject({
      command: 'publish', error: { code: 'digest_mismatch', outcome: 'not_sent', recovery: 'review' },
      next: { action: 'review', argv: ['beacio', 'preview', '<directory>', '--spa', '--json'] },
    });
    for (const args of [
      ['status'], publish, [...publish, '--replace', '1'], ['claim', ...confirmation], ['delete', ...confirmation],
    ]) {
      const recovery = args === publish ? 'authorized_https' : 'contact_owner';
      expect(run(['preview', ...args, '--json'], false)).toMatchObject({
        error: { code: 'hosting_disabled', outcome: 'not_sent', recovery, autoRetry: false },
        next: { action: recovery, requiresApproval: args === publish },
      });
    }
  }, 60_000);
});
