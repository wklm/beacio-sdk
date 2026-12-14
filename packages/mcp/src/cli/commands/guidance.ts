import policy from '../../data/agent-guidance.json' with { type: 'json' };
import { createRequire } from 'node:module';
import { checkSize, guidanceTargets, writeTarget } from './guidance-files.js';
import { digest, GuidanceError, planRegion } from './guidance-region.js';

const { version } = createRequire(import.meta.url)('../../../package.json') as { version: string };

export interface GuidanceOptions {
  apply: boolean;
  remove: boolean;
  force: boolean;
  review?: string;
}

function guidance(docs?: string) {
  const quickstart = docs ? 'See ' + docs + ' for the installed SDK (' + version + ').'
    : 'Setup and grants · https://beacio.com/docs-md/quickstart.md';
  return [
    '## Bluetooth Low Energy',
    '',
    'Safari has no native Web Bluetooth. The beacio extension supplies navigator.bluetooth on iPhone and iPad over HTTPS. Keep existing browser support. SDK optional.',
    quickstart,
    'Without a local CLI, use `npx --yes --package=@beacio/mcp@' + version + ' beacio` for `beacio` once published.',
    'Use requestDevice from a tap or feature-test navigator.bluetooth.requestLEScan for broadcasts. For background connections, alerts, beacons and programs check window.beacioIOS.backgroundSync and beacio guide backgroundSync --json. Verify Stop in beacio.',
    'Advertise with window.beacioIOS.peripheral without a chooser. Check https://beacio.com/docs-md/premium.md for requirements and Stop.',
    'Try beacio devices or beacio app custom in a new directory for read-only discovery. Keep custom protocols.',
    'Discover actions with beacio --json. Check each role with beacio check --intent <intent> --json. Exit 0 may need review, 1 means failure, 2 means invalid usage. Keep data local. Verify on hardware.',
    policy.consent,
    policy.phone,
    'Use a regular Safari tab. Keep the same origin. Review files offline with beacio preview dist. Require independent Stop for persistent work.',
    '',
  ].join('\n');
}

export function previewArgs({ remove, force }: GuidanceOptions) {
  return ['--agents', ...(remove ? ['--remove'] : []), ...(force ? ['--force'] : [])];
}

export function updateGuidance(root: string, options: GuidanceOptions) {
  const { apply, remove, force, review } = options;
  // Validate all regions first. The review binds file names, original bytes and replacement text to this CLI release.
  const plans = guidanceTargets(root, version).map(file => {
    const plan = planRegion(file, version, guidance(file.docs), remove, force);
    checkSize(plan.updated, file);
    return { file, ...plan };
  });
  const sha256 = digest(JSON.stringify([version, root, remove, force, plans]));
  if (review && review !== sha256) {
    throw new GuidanceError('stale_review', 'Project instructions or generated guidance changed after review. Preview again before applying.');
  }
  const edits = plans.filter(plan => plan.updated !== plan.file.original);
  if (apply && edits.length && !review) {
    throw new GuidanceError('review_required', 'Preview the exact file list and changes with beacio init --agents before applying the approved --review digest.');
  }
  const replacement = edits.some(plan => plan.action === 'replace');
  const status = !edits.length ? 'preserved' : !apply ? replacement ? 'stale' : 'proposed'
    : remove ? 'removed' : replacement ? 'updated' : 'appended';
  if (apply) {
    for (const { file, updated, action } of edits) {writeTarget(file, updated, action === 'delete');}
  }
  const files = plans.map(({ file, action, addition, range }) => ({
    path: file.path, clients: file.clients, action,
    ...(range ? { range } : {}),
    ...(!apply && (action === 'append' || action === 'replace') ? { addition } : {}),
  }));
  const applyArgs = !apply && edits.length ? [...previewArgs(options), '--apply', '--review', sha256] : undefined;
  const primary = files.find(file => file.path.endsWith('AGENTS.md')) ?? files[0];
  const clients = 'For other clients, point project instructions at ' + primary.path + '.';
  return {
    status, changed: apply && edits.length > 0, dryRun: !apply, files, clients,
    ...(files.length === 1 ? { path: files[0].path, addition: files[0].addition } : {}),
    ...(applyArgs ? { sha256 } : {}), applyArgs,
    ...(!remove && edits.length ? { undo: 'beacio init --agents --remove' } : {}),
  };
}

export function projectGuidance(root: string, options: GuidanceOptions) {
  const result = updateGuidance(root, options);
  for (const { path, action, addition, clients, range } of result.files) {
    const where = path + ' · ' + clients.join(', ');
    if (action === 'current') {console.log(where + ' · already current'); continue;}
    if (action === 'absent') {console.log(where + ' · no beacio block'); continue;}
    const lines = range ? ' · lines ' + range.firstLine + '–' + range.lastLine : '';
    console.log(where + ' · ' + (result.dryRun ? 'proposed ' + action : result.status) + lines);
    if (addition) {console.log(addition);}
  }
  console.log(result.clients);
  if (result.applyArgs) {
    console.log('After approval run beacio init ' + result.applyArgs.join(' '));
    if (result.status === 'stale') {throw new Error('The installed guidance is stale. Review the proposed update.');}
  } else if (result.undo) {
    console.log('Preview removal with ' + result.undo + '.');
  }
}
