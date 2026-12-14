import { failureInfo } from '../errors.js';
import type { Problem } from '../errors.js';
import { deviceProfiles } from '@beacio/core/devices';
import { deviceRecord } from '../tools/device-library.js';
import { PROFILES } from '../tools/example.js';
import { INTENTS, safariCapabilities } from '../tools/install-plan.js';
import type { Intent } from '../tools/install-plan.js';
import { safeSourcePath } from '../tools/patch-existing-app.js';
import { peripheralChecks } from '../tools/verify-integration.js';
import { createApp, projectNotice } from './commands/app.js';
import { checkArguments, inspectProject } from './commands/check.js';
import { previewArgs, updateGuidance } from './commands/guidance.js';
import type { GuidanceOptions } from './commands/guidance.js';
import { GuidanceError } from './commands/guidance-region.js';
import { initialize, parseInitArgs } from './commands/init.js';
import { applyMigration, planMigration } from './commands/migrate.js';
import { action, cliDescriptions } from './descriptions.js';
import type { CliCommand } from './descriptions.js';
import { publicOutput } from './utils/phone-review.js';

export { cliDescriptions, type CliCommand } from './descriptions.js';

const schema = 'beacio.cli.v1';
const check = cliDescriptions.check.actions.inspect;
const issueLimit = cliDescriptions.check.maxFindings;

function success<T extends CliCommand>(command: T) {
  return { schema, command, ok: true } as const;
}

function failure<T extends CliCommand>(command: T, code: Problem, message: string, recovery: string) {
  return { schema, command, ok: false, error: { ...failureInfo(code, message), recovery } } as const;
}

function invalid(command: CliCommand) {
  return failure(command, 'invalid_arguments', 'Use the documented arguments for this command.', 'beacio ' + command + ' --help --json');
}

function appResult(args: ReadonlyArray<string>) {
  const dryRun = args.includes('--dry-run');
  const inputs = args.filter(arg => arg !== '--dry-run');
  if (inputs.length > 1 || args.length !== inputs.length + Number(dryRun)) {return invalid('app');}
  const profile = PROFILES.find(name => name === (inputs[0] ?? 'custom'));
  if (!profile) {
    return failure('app', 'unknown_profile', 'Choose a listed example or use custom for another protocol.', 'beacio app --help --json');
  }
  const page = createApp(process.cwd(), profile, dryRun);
  if (page.blocker !== undefined) {
    return failure('app', 'existing_project', projectNotice(page.blocker, true), 'beacio check --json');
  }
  const intent: Intent = profile === 'beacon' ? 'beacons' : profile === 'peripheral-chat' ? 'peripheral' : 'connect';
  const next = dryRun ? { action: 'create', ...action('create', 'app', profile) }
    : page.simulationOnly ? { action: 'test_simulation', message: 'Test Cancel, then confirm one simulated action. This page sends no BLE commands.' }
    : { action: 'check', ...action('read', 'check', '--intent', intent) };
  return { ...success('app'), ...page, status: dryRun ? 'proposed' : 'created', next };
}

function devicesResult(args: ReadonlyArray<string>) {
  if (args.length > 1) {return invalid('devices');}
  if (!args.length) {
    const profiles = deviceProfiles.map(({ id, name, service, hardwareTested }) => ({
      id, name, service, hardwareTested, appProfile: PROFILES.find(profile => profile === id) ?? null,
    }));
    return {
      ...success('devices'), status: 'index', profiles,
      notice: 'Match the actual model and firmware locally. Shared services cannot establish identity. Use app custom for other protocols.',
      next: { action: 'lookup', ...cliDescriptions.devices.actions.lookup },
    };
  }
  const record = deviceProfiles.find(profile => profile.id === args[0]);
  if (!record) {
    return failure('devices', 'unknown_profile', 'Use a public profile ID. For an unlisted protocol, try the read-only app custom example.', 'beacio devices --json');
  }
  const starter = PROFILES.find(profile => profile === record.id) ?? 'custom';
  return {
    ...success('devices'), status: 'profile', ...deviceRecord(record.id),
    next: { action: 'review_example', ...action('read', 'app', starter, '--dry-run') },
  };
}

// Paths are untrusted local data. Hide unusual names and token-shaped segments.
function reportPath(path: string) {
  return safeSourcePath(path) && path.length <= 512 && !/[a-f0-9]{64}/i.test(path) ? path : '[local file]';
}

function intentArgs(intent?: Intent) {
  return intent ? ['--intent', intent] : [];
}

function migrationReview(intent?: Intent) {
  try {
    const plan = planMigration(process.cwd());
    if (plan.status === 'ready' && plan.sha256) {
      return { action: 'review_migration', ...action('read', 'migrate', '--dry-run', ...intentArgs(intent)) };
    }
  } catch {
    // Keep the original findings when no automatic plan can be verified.
  }
}

const manualEdit = {
  action: 'manual_edit',
  message: 'Inspect the browser code and fix outstanding findings locally before running recheck.',
};

const reviewBuild = {
  action: 'review_build', ...action('read', 'preview', '<directory>'), prepare: publicOutput,
  message: 'Review the finished public files offline. Ask before sharing. Test over HTTPS in Safari with beacio enabled. Verify real results, cancellation, recovery and Stop.',
};

function checkResult(args: ReadonlyArray<string>) {
  const options = checkArguments(args);
  if (!options) {return invalid('check');}
  const { intent } = options;
  const { findings, operations, observed, missing, omitted } = inspectProject(intent);
  const errors = findings.filter(f => f.severity === 'error');
  const reviews = findings.filter(f => f.severity === 'review');
  const summary = {
    intent, operations, status: errors.length ? 'issues_found' : reviews.length ? 'review' : 'static_only',
    findingCount: findings.length + (omitted?.count ?? 0), errorCount: errors.length + (omitted?.errors ?? 0),
    truncated: !!omitted || findings.length > issueLimit,
    findings: findings.slice(0, issueLimit).map(({ path, ...issue }) => path ? { ...issue, path: reportPath(path) } : issue),
    hardwareVerified: false,
    ...peripheralChecks(intent, observed),
  };
  const recheck = action('read', 'check', ...args);
  if (errors.length) {
    const guide = missing && safariCapabilities.find(([role]) => role === intent);
    const patchable = findings.some(f => f.code === 'missing_grant' || f.code === 'browser_message');
    const next = guide ? { action: 'review_guide', ...action('read', 'guide', guide[2]) }
      : (patchable && migrationReview(intent)) || manualEdit;
    return {
      ...failure('check', 'issues_found', 'Resolve the static findings and recheck the project.', 'argv' in next ? next.argv.join(' ') : next.message),
      ...summary, next, recheck,
    };
  }
  if (reviews.length) {
    const grantReview = !summary.truncated && operations.some(operation => operation === 'central' || operation === 'sdk')
      && reviews.every(issue => ['dynamic_service', 'ambiguous', 'existing_grant'].includes(issue.code));
    const next = {
      action: 'review_findings',
      message: grantReview
        ? 'Trace each documented service to its grant locally. Keep intentional runtime choices. Recheck after changes. Only after resolving every finding locally, use afterLocalReview for an offline build review.'
        : 'Trace unresolved source and dynamic options locally before running recheck.',
      ...(grantReview ? { afterLocalReview: reviewBuild } : {}),
    };
    return { ...success('check'), ...summary, next, recheck };
  }
  return { ...success('check'), ...summary, next: reviewBuild };
}

function guidanceResult(root: string, options: GuidanceOptions) {
  try {
    const { applyArgs, ...update } = updateGuidance(root, options);
    const next = applyArgs ? { action: 'review_before_apply', ...action('change', 'init', ...applyArgs) }
      : { action: 'check', ...check };
    const result = update.status === 'stale'
      ? failure('init', 'stale_guidance', 'Review the proposed replacement for stale project guidance.', next.argv.join(' '))
      : success('init');
    return { ...result, mode: 'guidance', ...update, next };
  } catch (error) {
    if (!(error instanceof GuidanceError)) {throw error;}
    const review = previewArgs({ ...options, force: options.force || error.code === 'edited_guidance' });
    const next = error.code === 'invalid_guidance' ? { action: 'repair_markers' }
      : { action: 'preview', ...action('read', 'init', ...review) };
    return {
      ...failure('init', error.code, error.message, 'argv' in next ? next.argv.join(' ') : 'beacio init --help --json'),
      mode: 'guidance', changed: false, next,
    };
  }
}

function initResult(args: ReadonlyArray<string>) {
  let options;
  try {
    options = parseInitArgs(args);
  } catch {
    return invalid('init');
  }
  if (options.kind === 'help') {return invalid('init');}
  const root = process.cwd();
  if (options.kind === 'agents') {return guidanceResult(root, options);}
  const { dryRun } = options;
  const { framework, entryFile, project, starter, blocker } = initialize(root, options.framework, dryRun);
  const next = starter && dryRun ? { action: 'create', ...action('create', 'init', '--framework', framework) }
    : { action: 'check', ...check };
  return {
    ...success('init'), mode: 'project', framework, entryFile, created: !!starter?.created, dryRun,
    status: !starter ? 'preserved' : dryRun ? 'proposed' : 'created',
    guidance: cliDescriptions.init.actions.guidance,
    ...(blocker ? { notice: projectNotice(blocker, true) } : {}),
    ...(project ? { operations: project.operations } : { starter }), next,
  };
}

function migrateResult(args: ReadonlyArray<string>) {
  let intent: Intent | undefined;
  let apply: string | undefined;
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--intent' && !intent) {
      const value = args[++i];
      intent = INTENTS.find(role => role === value);
      if (!intent) {return invalid('migrate');}
    } else if (args[i] === '--apply' && !apply && !dryRun) {
      apply = args[++i];
      if (!apply || !/^[a-f0-9]{64}$/.test(apply)) {return invalid('migrate');}
    } else if (args[i] === '--dry-run' && !apply && !dryRun) {
      dryRun = true;
    } else {return invalid('migrate');}
  }
  const root = process.cwd();
  const plan = planMigration(root);
  const role = intentArgs(intent);
  if (apply && (plan.status !== 'ready' || plan.sha256 !== apply)) {
    const next = { action: 'review_migration', ...action('read', 'migrate', '--dry-run', ...role) };
    return { ...failure('migrate', 'stale_review', 'This project no longer matches the approved changes. No files changed.', next.argv.join(' ')), next };
  }
  const recheck = { action: 'check', ...action('read', 'check', '--brownfield', ...role) };
  if (plan.status !== 'ready') {
    if (plan.status !== 'no_entry') {
      return { ...failure('migrate', plan.status, plan.message, manualEdit.message), next: manualEdit, recheck };
    }
    return { ...success('migrate'), ...plan, dryRun: true, changed: false, files: [], next: manualEdit, recheck };
  }
  const { files, sha256 } = plan;
  if (apply) {applyMigration(root, files);}
  const next = apply ? recheck : sha256 ? {
    action: 'review_before_apply', ...action('change', 'migrate', '--apply', sha256, ...role),
  } : manualEdit;
  return {
    ...success('migrate'), status: apply ? 'applied' : sha256 ? 'proposed' : 'unchanged',
    dryRun: !apply, changed: !!apply, sha256,
    files: files.filter(file => file.edits.length).map(({ path, edits }) => ({ path: reportPath(path), edits })),
    ...(files.some(file => file.truncated) ? { truncated: true } : {}),
    findings: files.flatMap(file => file.findings.map(issue => ({ path: reportPath(file.path), ...issue }))),
    next, recheck,
  };
}

/** The entry point owns serialization and exit codes. Commands never print in this mode. */
export async function cliResult(command: CliCommand, args: ReadonlyArray<string>) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    return { ...success(command), help: true, ...cliDescriptions[command] };
  }
  try {
    switch (command) {
      case 'app': return appResult(args);
      case 'devices': return devicesResult(args);
      case 'init': return initResult(args);
      case 'check': return checkResult(args);
      case 'migrate': return migrateResult(args);
    }
  } catch {
    // Operating system errors can include absolute paths, file contents or arguments.
    return failure(command, 'project_error', 'Could not complete the local operation. Inspect files and permissions before retrying.', 'beacio ' + command + ' --help --json');
  }
}
