import { isAbsolute, relative, resolve, sep } from 'node:path';
import { validatePreviewPath } from '../../preview/format.js';

/** Guidance for the agent. The CLI never copies project files into a public build. */
export const publicOutput = {
  action: 'stage_public_assets', suggestedDirectory: 'dist', publicAssetsOnly: true, singleFile: ['index.html'],
  message: 'Use a separate build directory under this project. For a single-file app copy only index.html into a new dist/ directory. Keep AGENTS.md, CLAUDE.md, project metadata, secrets and readings outside. Preserve existing files and use the actual output directory in argv.',
} as const;

/** Use the same path rules for suggestions and execution. Never echo sensitive path components. */
export function shareTarget(input: string) {
  if (!input?.trim() || input.startsWith('-') || input.includes('\0')) {return;}
  const directory = resolve(input);
  const local = relative(process.cwd(), directory).split(sep).join('/');
  if (!local || isAbsolute(local) || /^\d+$/.test(local) || validatePreviewPath(local, true)) {return;}
  const safe = /^[a-z0-9][a-z0-9./_-]{0,255}$/i.test(local) && !/private|token|key|password|credential|secret|[a-f0-9]{32}/i.test(local);
  return { directory, argument: safe ? local : '<directory>' };
}

export function shareAction(directory: string, spa: boolean, approval?: string) {
  return {
    argv: ['beacio', 'share', directory, ...(spa ? ['--spa'] : []), ...(approval ? ['--yes', approval] : []), '--json'],
    effect: approval ? 'change' : 'read', requiresApproval: !!approval,
  };
}

export function offlineShareReview(directory: string, spa: boolean) {
  const target = shareTarget(directory);
  return {
    action: 'review_share', offline: true, requiresApprovalBeforeSharing: true,
    ...shareAction(target?.argument ?? publicOutput.suggestedDirectory, spa),
    ...(!target ? { prepare: publicOutput } : {}),
    message: 'If no approved HTTPS preview is available, review the staged files offline. This starts no tunnel. Ask separately before opening a temporary public link for these exact files. Otherwise keep the bundle private.',
  };
}
