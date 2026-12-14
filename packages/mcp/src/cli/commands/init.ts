import { UsageError } from '../../errors.js';
import { detectFramework, FRAMEWORKS, isFramework } from '../utils/framework-detect.js';
import type { Framework } from '../utils/framework-detect.js';
import { projectGuidance } from './guidance.js';
import type { GuidanceOptions } from './guidance.js';
import { checkProject } from './check.js';
import { createApp, projectNotice } from './app.js';
import { printHelp } from '../help.js';

type InitArgs =
  | { readonly kind: 'help' }
  | ({ readonly kind: 'agents' } & GuidanceOptions)
  | { readonly kind: 'run'; readonly framework: Framework | undefined; dryRun: boolean };

const VALID_FRAMEWORKS = `valid: ${FRAMEWORKS.join(', ')}`;

export function parseInitArgs(args: ReadonlyArray<string>): InitArgs {
  if (args.some((arg) => arg === '--help' || arg === '-h')) {return { kind: 'help' };}
  const dryRun = args.includes('--dry-run');
  if (args.filter(arg => arg === '--dry-run').length > 1 || (dryRun && args.includes('--apply'))) {
    throw new UsageError('Use --dry-run once and separately from --apply.');
  }
  if (args.includes('--agents')) {
    const apply = args.includes('--apply');
    let review: string | undefined;
    if (new Set(args).size !== args.length) {throw new UsageError('Use each init option once.');}
    for (let i = 0; i < args.length; i++) {
      if (['--agents', '--apply', '--remove', '--force', '--dry-run'].includes(args[i])) {continue;}
      if (args[i] === '--review' && apply && /^[a-f0-9]{64}$/.test(args[i + 1] ?? '')) {
        review = args[++i];
      } else {
        throw new UsageError('Use init --agents [--remove] [--force] to preview. Add --apply --review <sha256> after approval.');
      }
    }
    return { kind: 'agents', apply, remove: args.includes('--remove'), force: args.includes('--force'), review };
  }
  let framework: Framework | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--dry-run') {continue;}
    if (arg !== '--framework') {throw new UsageError(`Unknown option for init. Run beacio init --help.`);}
    if (framework !== undefined) {throw new UsageError('--framework given more than once');}
    const value = args[i + 1];
    if (value === undefined || value.startsWith('-')) {
      throw new UsageError(`--framework needs a value (${VALID_FRAMEWORKS})`);
    }
    if (!isFramework(value)) {
      throw new UsageError(`Unknown framework for init (${VALID_FRAMEWORKS})`);
    }
    framework = value;
    i++;
  }
  return { kind: 'run', framework, dryRun };
}

export function initialize(root: string, override: Framework | undefined, dryRun: boolean) {
  const detected = detectFramework(root);
  const candidate = !override || override === 'html' || override === 'generic' ? createApp(root, 'custom', dryRun) : null;
  const starter = candidate && candidate.blocker === undefined ? candidate : null;
  const framework = override ?? (starter ? 'generic' : detected.framework);
  return {
    framework, entryFile: starter?.path ?? detected.entryFile,
    blocker: candidate?.blocker,
    starter, project: starter ? null : checkProject(root),
  };
}

export async function init(args: Array<string>): Promise<void> {
  const options = parseInitArgs(args);
  if (options.kind === 'help') {
    printHelp();
    return;
  }
  const projectPath = process.cwd();
  if (options.kind === 'agents') {return projectGuidance(projectPath, options);}

  const { framework, entryFile, project, blocker } = initialize(projectPath, options.framework, options.dryRun);
  if (!project) {
    console.log((options.dryRun ? 'Would create' : 'Created') + ' index.html with a read-only device chooser and optional service inspection.');
  } else {
    console.log((blocker ? projectNotice(blocker, false) : 'Preserved existing files.') + ' Framework · ' + framework);
    if (!project.operations.length) {
      console.log('Add a browser-side tap handler to ' + (entryFile ?? 'your app') + ' using https://beacio.com/docs-md/quickstart.md.');
    }
  }
  console.log('No SDK required. Run beacio check and test on HTTPS in Safari.');
  console.log('Preview optional project guidance with beacio init --agents.');
}
