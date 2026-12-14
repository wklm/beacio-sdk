import { previewDigest } from './preview-api.js';
import type { PreviewAction, PublishApproval } from './preview-api.js';
import { previewProjectId } from './preview-config.js';
import { PreviewError } from './preview-errors.js';

export type Build = { kind: 'build'; directory: string; spa: boolean; approval?: PublishApproval };
export type Command =
  | { kind: 'list' }
  | { kind: 'reserve' }
  | { kind: 'plan'; directory: string; project: string; spa: boolean }
  | Build
  | Exclude<PreviewAction, { kind: 'publish' }>;

function usage(): never {
  // Do not echo unrecognized arguments. They could contain credentials.
  throw new PreviewError('invalid_arguments');
}

function revision(text?: string): number {
  if (!text || !/^(?:0|[1-9]\d*)$/.test(text) || !Number.isSafeInteger(Number(text))) {
    return usage();
  }
  return Number(text);
}

function requiredProject(value?: string): string {
  const project = previewProjectId.safeParse(value);
  if (!project.success) {
    throw new PreviewError('invalid_project');
  }
  return project.data;
}

export function parsePreview(args: ReadonlyArray<string>): Command {
  const [first, ...flags] = args;
  if (!first?.trim() || first.startsWith('-')) {return usage();}
  if (first === 'list') {return flags.length ? usage() : { kind: first };}
  if (first === 'reserve') {
    if (!flags.length) {throw new PreviewError('approval_required');}
    if (flags.length !== 1 || flags[0] !== '--confirm-new') {return usage();}
    return { kind: first };
  }
  if (first === 'status') {
    if (!flags.length) {return { kind: first };}
    if (flags.length !== 2 || flags[0] !== '--project') {return usage();}
    return { kind: first, project: requiredProject(flags[1]) };
  }
  const control = first === 'claim' || first === 'delete';
  const directory = first === 'plan' ? flags.shift() : first;
  if (!directory?.trim() || directory.startsWith('-')) {return usage();}
  let project: string | undefined;
  let digest: string | undefined;
  let current: number | undefined;
  let spa = false;
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (flag === '--project' && project === undefined) {
      project = flags[++i];
      if (!project) {return usage();}
    } else if (first !== 'plan' && flag === (control ? '--confirm' : '--replace') && current === undefined) {
      current = revision(flags[++i]);
    } else if (!control && flag === '--spa' && !spa) {
      spa = true;
    } else if (!control && first !== 'plan' && flag === '--publish' && !digest) {
      const parsed = previewDigest.safeParse(flags[++i]);
      if (!parsed.success) {return usage();}
      digest = parsed.data;
    } else {
      return usage();
    }
  }
  if (first === 'plan') {
    return { kind: 'plan', directory, spa, project: requiredProject(project) };
  }
  if (control) {
    if (current === undefined) {return usage();}
    return { kind: first, project: requiredProject(project), revision: current };
  }
  if (!digest) {
    if (current !== undefined || project !== undefined) {return usage();}
    return { kind: 'build', directory: first, spa };
  }
  const approval = { project: requiredProject(project), digest, revision: current };
  return { kind: 'build', directory: first, spa, approval };
}
