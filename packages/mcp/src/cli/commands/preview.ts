import { createHash } from 'node:crypto';
import { renderUnicodeCompact } from 'uqr';
import type { PreviewTarget } from '../../preview/format.js';
import { packPreview } from '../../preview/index.js';
import { PREVIEW_ABUSE_URL } from '../../preview/release.js';
import { liveState, previewRequest, reservePreview } from '../utils/preview-api.js';
import type { PreviewAction, PreviewReceipt, PreviewTransport, Reservation } from '../utils/preview-api.js';
import { parsePreview } from '../utils/preview-args.js';
import type { Build, Command } from '../utils/preview-args.js';
import { PREVIEW_RELEASE, readPreviewConfig, savedPreviewProjects } from '../utils/preview-config.js';
import { hostingClosed as closed, PreviewError } from '../utils/preview-errors.js';
import {
  freeHostNotice, previewFailureJson, previewHelpJson, previewListJson, previewPlanJson,
  previewReceiptJson, previewReservationJson, previewReviewJson, safePreviewPath,
} from '../utils/preview-json.js';
import type { Operation, Snapshot } from '../utils/preview-json.js';

const publicAccess = 'A published preview is public. Anyone with the URL or QR code can open it and read the files.';
const persistent = 'Local data and device programs can survive expiry or deletion.';
const disclosure = [
  publicAccess,
  'Previews expire 24 hours after the first upload. Updates and requests for review do not extend that time.',
  'Remove secrets, personal data and device readings. Review the files yourself before approving.',
  freeHostNotice,
  persistent,
  'Avoid persistent registrations until people can stop them independently of this page.',
].join('\n');

const safari = 'Open the app in a regular Safari tab. Allow beacio on this site, then return to the tab.';
const help = `
  beacio preview <directory> [--spa]     Inspect finished static files offline
  beacio preview list                    List saved public project IDs offline
  beacio preview reserve --confirm-new   Reserve a new project with approval, without an upload
  beacio preview status --project <id>   Check this project, revision and active digest
  beacio preview plan <directory> [--spa] --project <id>   Review changes and check status only
  beacio preview <directory> [--spa] --publish <sha256> --project <id> [--replace <revision>]
  beacio preview claim --confirm <revision> --project <id>    Request operator review only
  beacio preview delete --confirm <revision> --project <id>   Delete permanently and retire the origin
  beacio preview --json                  Describe arguments, limits and approvals
  Add --json to any command for one machine-readable response.

  Run from your project root. Add --spa for single-page navigation.
  Prefix a directory matching an action name with ./ to review it.
  Choose a saved ID or confirm a new reservation. Never pass a credential here.
  Plain status reads the legacy single-project file only.
  Get approval for the project, action and exact files before making a change.`;

function assetName(path: string) {
  return JSON.stringify(safePreviewPath(path));
}

function showReview(result: Snapshot, planned = false) {
  const { manifest, size, sha256 } = result;
  console.log(`${planned ? 'Project plan' : 'Offline review'} · ${manifest.spa ? 'single-page app' : 'static site'} · no upload`);
  const count = manifest.files.length;
  console.log(`${count} ${count === 1 ? 'file' : 'files'} · ${manifest.totalBytes} asset bytes · ${size} upload bytes`);
  for (const file of manifest.files) {
    console.log(`  ${assetName(file.path)}  ${file.size} bytes`);
  }
  console.log('SHA-256 ' + sha256);
  console.log(disclosure);
  if (planned) {return;}
  if (result.hostingIssue) {
    console.log(assetName(result.hostingIssue.path) + '  ' + result.hostingIssue.message);
  } else if (!PREVIEW_RELEASE.enabled) {
    console.log(closed);
    console.log('With approval, serve only this reviewed static directory. ' + safari);
  } else {
    console.log('Use beacio preview list to choose an existing project or approve a new reservation. Run plan before publishing.');
  }
}

async function reviewed(build: Pick<Build, 'directory' | 'spa'>, target: PreviewTarget): Promise<Snapshot> {
  const result = await packPreview(build.directory, { spa: build.spa, target });
  if (!result.ok) {throw new PreviewError('invalid_build', undefined, result.issues);}
  return result;
}

type Review = { command: 'review'; snapshot: Snapshot; directory: string };

async function prepare(build: Build): Promise<Review | Extract<PreviewAction, { kind: 'publish' }>> {
  // An offline review can also lead to a temporary public link. An ineligible
  // form still gets a usable private review without a public recommendation.
  const result = await reviewed(build, build.approval ? 'public-preview' : 'check-hosting');
  if (!build.approval) {return { command: 'review', snapshot: result, directory: build.directory };}
  // Capture once and bind the actual request body to the owner's approved
  // digest. No file is reopened for the upload, even if a build changes.
  const body = Uint8Array.from(result.bytes());
  const digest = createHash('sha256').update(body).digest('hex');
  if (digest !== build.approval.digest || digest !== result.sha256) {
    throw new PreviewError('digest_mismatch');
  }
  return { kind: 'publish', body, ...build.approval };
}

function show(result: PreviewReceipt, action: PreviewAction['kind']) {
  console.log(`Project ${result.id} · ${result.state} · revision ${result.revision}`);
  if (result.expiresAt !== null) {console.log('Expires ' + new Date(result.expiresAt).toISOString());}
  if (PREVIEW_RELEASE.enabled) {console.log('Report preview abuse · ' + PREVIEW_ABUSE_URL);}
  if (result.state === 'deleted') {
    console.log('Permanently deleted. The origin remains retired. Check the phone for saved data and active registrations.');
    return;
  }
  if (result.state === 'suspended') {
    console.log('The app is offline. Contact the operator about the suspension. Check the phone for active registrations.');
    return;
  }
  if (result.state === 'expired') {
    console.log('This project has expired. Check the phone for active registrations. Ask the owner for a new project if needed.');
    return;
  }
  if (result.expiresAt !== null && Date.parse(result.expiresAt) <= Date.now()) {
    console.log('The expiry time has passed. Check beacio preview status --project ' + result.id + ' before taking another action.');
    return;
  }
  if (result.state === 'reserved') {
    console.log('No upload yet. Run beacio preview plan <directory> --project ' + result.id + ' and get approval for the exact build.');
    return;
  }
  if (!liveState(result.state) || !result.sha256) {return;}
  if (result.state === 'pending') {console.log('Awaiting operator review. Updates are paused. No website registration requested.');}
  console.log('SHA-256 ' + result.sha256);
  if (action === 'status') {
    console.log('After an uncertain upload, match this project and digest to the approval before sharing. Stop if either differs.');
  }
  if (action !== 'publish') {console.log(publicAccess);}
  console.log(safari);
  console.log(result.url);
  console.log(renderUnicodeCompact(result.url, { border: 4, ecc: 'M' }));
}

function isHelp(args: ReadonlyArray<string>) {
  return args.length === 1 && (args[0] === '--help' || args[0] === '-h');
}

type Result =
  | { command: 'list'; saved: Awaited<ReturnType<typeof savedPreviewProjects>> }
  | { command: 'reserve'; reservation: Reservation }
  | Review
  | { command: 'plan'; snapshot: Snapshot; receipt: PreviewReceipt; directory: string }
  | { command: Operation; receipt: PreviewReceipt };

/** Identical validation and transport for human and JSON output. */
async function runPreview(
  parsed: Command,
  testTransport?: PreviewTransport,
  disclose?: (kind: PreviewAction['kind']) => void,
): Promise<Result> {
  if (parsed.kind === 'list') {return { command: 'list', saved: await savedPreviewProjects() };}
  const transport = testTransport ?? (PREVIEW_RELEASE.enabled ? fetch : undefined);
  if (parsed.kind === 'reserve') {
    if (!transport) {throw new PreviewError('hosting_disabled');}
    return { command: 'reserve', reservation: await reservePreview(transport) };
  }
  if (parsed.kind === 'plan') {
    if (!transport) {throw new PreviewError('hosting_disabled');}
    const snapshot = await reviewed(parsed, 'public-preview');
    const config = await readPreviewConfig(parsed.directory, parsed.project);
    const receipt = await previewRequest(config, { kind: 'status', project: parsed.project }, transport);
    return { command: 'plan', directory: parsed.directory, snapshot, receipt };
  }
  const action = parsed.kind === 'build' ? await prepare(parsed) : parsed;
  if ('command' in action) {return action;}
  if (!transport) {throw new PreviewError('hosting_disabled');}
  const config = await readPreviewConfig(
    parsed.kind === 'build' ? parsed.directory : undefined, action.project,
    action.kind === 'claim' ? 'claim' : 'publish',
  );
  disclose?.(action.kind);
  return {
    command: action.kind === 'publish' && action.revision !== undefined ? 'replace' : action.kind,
    receipt: await previewRequest(config, action, transport),
  };
}

/** The root CLI owns flag handling, one JSON line and the exit code. */
export async function previewJson(args: ReadonlyArray<string>, testTransport?: PreviewTransport) {
  if (!args.length || isHelp(args)) {return previewHelpJson();}
  let parsed: Command | undefined;
  try {
    parsed = parsePreview(args);
    const result = await runPreview(parsed, testTransport);
    switch (result.command) {
      case 'review': return previewReviewJson(result.snapshot, result.directory);
      case 'plan': return previewPlanJson(result.snapshot, result.receipt, result.directory);
      case 'list': return previewListJson(result.saved);
      case 'reserve': return previewReservationJson(result.reservation);
      default: return previewReceiptJson(result.command, result.receipt);
    }
  } catch (error) {
    if (!parsed) {
      const known = (['status', 'list', 'plan', 'reserve', 'claim', 'delete'] as const).find(name => name === args[0]);
      return previewFailureJson(known ?? 'unknown', error);
    }
    if (parsed.kind === 'build') {
      const command = !parsed.approval ? 'review' : parsed.approval.revision === undefined ? 'publish' : 'replace';
      return previewFailureJson(command, error, parsed.spa, parsed.approval?.project);
    }
    return previewFailureJson(parsed.kind, error, 'spa' in parsed ? parsed.spa : undefined,
      'project' in parsed ? parsed.project : undefined);
  }
}

/** Local CLI only. An in-memory test transport exercises the reserved hosts. */
export async function preview(args: ReadonlyArray<string>, testTransport?: PreviewTransport): Promise<void> {
  if (isHelp(args)) {
    if (!PREVIEW_RELEASE.enabled) {console.log(closed);}
    console.log(help);
    console.log(disclosure);
    return;
  }
  try {
    const result = await runPreview(parsePreview(args), testTransport, kind => {
      if (kind === 'publish') {console.log(disclosure);}
      if (kind === 'delete') {console.log('Deletion is irreversible. The origin will stay retired. ' + persistent);}
    });
    switch (result.command) {
      case 'review':
        return showReview(result.snapshot);
      case 'list':
        console.log(result.saved.projects.join('\n') || 'No saved projects.');
        if (result.saved.unreadable) {console.log('Some project settings could not be verified.');}
        return;
      case 'reserve':
        console.log('Reserved project ' + result.reservation.project + ' · revision 0 · no upload');
        console.log('Expires ' + result.reservation.expiresAt);
        console.log('Run beacio preview plan <directory> --project ' + result.reservation.project + ' --json.');
        return;
      case 'plan': {
        const plan = previewPlanJson(result.snapshot, result.receipt, result.directory);
        showReview(result.snapshot, true);
        console.log('Project ' + plan.project + ' · ' + plan.state + ' · revision ' + plan.revision);
        if (plan.canPublish) {console.log('Get approval for this project, revision and build before ' + plan.next.action + '.');}
        else {console.log('No upload available. Next step · ' + plan.next.action);}
        return;
      }
      default:
        show(result.receipt, result.command === 'replace' ? 'publish' : result.command);
    }
  } catch (error) {
    if (error instanceof PreviewError && error.issues) {
      for (const issue of error.issues) {
        console.log(`[${issue.code}] ${assetName(issue.path)}  ${issue.message}`);
      }
    }
    throw error;
  }
}
