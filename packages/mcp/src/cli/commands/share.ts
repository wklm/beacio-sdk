import { renderUnicodeCompact } from 'uqr';
import { packPreview } from '../../preview/index.js';
import type { PreviewIssue } from '../../preview/format.js';
import { publicOutput, shareAction as action, shareTarget } from '../utils/phone-review.js';
import { freeHostNotice, safePreviewPath } from '../utils/preview-json.js';
import { installConnector, shareCodes, ShareError } from '../utils/share-errors.js';
import { openTunnel } from '../utils/share-tunnel.js';
import type { ShareRuntime } from '../utils/share-tunnel.js';

const schema = { schema: 'beacio.cli.v1', command: 'share' } as const;
const fallback = 'Prefer an existing authorized HTTPS preview. Otherwise keep the reviewed build private, offer the static files and report phone access as blocked.';
const consent = {
  accountRequired: false, temporary: true, publicFiles: true, paidFallback: false,
  prompt: 'Anyone with the link can read every reviewed file through Cloudflare until I stop the tunnel. Open this temporary preview on your phone?',
  warnings: [
    'Ask for this exact build and a temporary public session separately from permanent publication.',
    'Inspect every file for secrets, personal data and device readings. Check dynamic forms manually. Never collect passwords on a public preview.',
    freeHostNotice,
    'Quick Tunnels have no uptime guarantee. Each new session has a new origin. Never register the temporary origin.',
    'Stop background activity separately before closing the session. Use persistent features only with independent Stop controls.',
  ],
};
const lifetime = 'Keep this process running while testing. Press Ctrl+C or send SIGTERM to stop sharing. Files already downloaded and phone data may remain.';
const safari = 'Open the HTTPS link directly in a regular Safari tab. Enable beacio for this site and test on the phone.';
const syntax = 'beacio share <directory> [--spa] [--yes <sha256>]';

function help() {
  const review = action('<directory>', false);
  return {
    ...schema, ok: true, help: true, syntax, description: 'Review a static build offline, then optionally start a temporary, public Cloudflare Quick Tunnel.',
    actions: { review, share: action('<directory>', false, '<sha256>') },
    arguments: {
      directory: { type: 'string', description: 'Use only a finished public output folder under this project. A port, URL or the project root cannot be shared.' },
      '--spa': { type: 'flag', default: false, description: 'Enable HTML navigation fallback. Use the same setting during review and sharing.' },
      '--yes': { type: 'string', pattern: '^[a-f0-9]{64}$', from: 'review.sha256', description: 'Use only after permission for this temporary public session and these files.' },
    },
    consent, lifetime, fallback, install: installConnector, errors: shareCodes,
    next: { action: 'review', ...review, prepare: publicOutput },
  } as const;
}

function parse(args: ReadonlyArray<string>) {
  const [input, ...flags] = args;
  const target = shareTarget(input);
  if (!target) {throw new ShareError('invalid_arguments');}
  let spa = false;
  let approval: string | undefined;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === '--spa' && !spa) {spa = true;}
    else if (flags[i] === '--yes' && !approval && /^[a-f0-9]{64}$/.test(flags[i + 1] ?? '')) {approval = flags[++i];}
    else {throw new ShareError('invalid_arguments');}
  }
  return { ...target, spa, approval };
}

function failure(error: ShareError, input?: ReturnType<typeof parse>, issues?: ReadonlyArray<PreviewIssue>) {
  // Resolve any private-build errors before suggesting a different host.
  const restriction = issues?.every(issue => issue.code === 'public-form') ? issues[0] : undefined;
  const retryReview = error.code === 'invalid_build' || error.code === 'digest_mismatch';
  const next = restriction ? { action: 'authorized_https', requiresApproval: true, reason: restriction.code, message: restriction.message }
    : retryReview && input ? { action: 'review', ...action(input.argument, input.spa) }
    : { action: 'authorized_https', message: fallback, ...(error.code === 'invalid_arguments' ? { prepare: publicOutput } : {}) };
  return {
    ...schema, ok: false, status: 'blocked', phoneAccess: 'blocked', hardwareVerified: false,
    error: { code: error.code, message: restriction?.message ?? error.message, exposurePossible: error.exposurePossible, autoRetry: false },
    ...(issues ? { issues: issues.map(({ code, message }) => ({ code, message })) } : {}),
    next, fallback,
  } as const;
}

/** The entry point owns serialization. A successful share keeps the foreground CLI alive. */
export async function shareJson(args: ReadonlyArray<string>, runtime?: ShareRuntime) {
  if (!args.length || (args.length === 1 && (args[0] === '--help' || args[0] === '-h'))) {return help();}
  let input;
  try {
    input = parse(args);
    const { directory, argument, spa, approval } = input;
    const snapshot = await packPreview(directory, { spa, target: 'public-preview' });
    if (!snapshot.ok) {return failure(new ShareError('invalid_build'), input, snapshot.issues);}
    const { sha256, manifest } = snapshot;
    if (!approval) {
      return {
        ...schema, ok: true, status: 'reviewed', public: false, hardwareVerified: false,
        sha256, spa, assetBytes: manifest.totalBytes, consent, fallback, lifetime,
        files: manifest.files.map(({ path, size, type }) => ({ path: safePreviewPath(path), size, type })),
        next: { action: 'ask_before_sharing', ...action(argument, spa, sha256) },
      } as const;
    }
    const url = await openTunnel(snapshot, approval, runtime ?? { transport: fetch });
    return {
      ...schema, ok: true, status: 'sharing', public: true, temporary: true, sha256, spa,
      hardwareVerified: false, url, origin: new URL(url).origin, qr: renderUnicodeCompact(url, { border: 4, ecc: 'M' }),
      lifetime, consent, next: { action: 'open_in_safari', message: safari },
    } as const;
  } catch (error) {
    return failure(error instanceof ShareError ? error : new ShareError('local_error'), input);
  }
}

export async function share(args: ReadonlyArray<string>, runtime?: ShareRuntime) {
  const result = await shareJson(args, runtime);
  if (!result.ok) {
    const warning = result.error.exposurePossible ? ' Some reviewed files may have been public briefly.' : '';
    const error = new ShareError(result.error.code, result.error.exposurePossible);
    error.message = result.error.message + warning + ('reason' in result.next ? '' : ' ' + result.fallback);
    throw error;
  }
  if ('help' in result) {
    console.log([syntax, result.description, fallback, installConnector, consent.prompt, lifetime].join('\n'));
    return;
  }
  if (result.status === 'reviewed') {
    console.log('Offline review · no public link');
    for (const file of result.files) {console.log(JSON.stringify(file.path) + ' · ' + file.size + ' bytes');}
    console.log([fallback, ...consent.warnings, consent.prompt, lifetime].join('\n'));
    console.log('After approval · ' + result.next.argv.slice(0, -1).join(' '));
    return;
  }
  console.log([result.url, result.qr, safari, lifetime, ...consent.warnings].join('\n'));
}
