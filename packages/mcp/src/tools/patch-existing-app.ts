import { z } from 'zod';
import { docsUrl, ToolInputError } from './_common.js';
import { analyzeSource, editSchema, findingSchema, MAX_SOURCE_SIZE } from './source-analysis.js';

export function safeSourcePath(path: string) {
  return /^[\w./ -]+$/.test(path) && !path.startsWith('/') && !path.split('/').some(s => !s || s === '..' || s === '.');
}

const pathSchema = z.string().min(1).max(512).refine(safeSourcePath, 'Use a repo-relative path');
export const patchSchema = z.object({
  entry_js: z.string().min(1).max(MAX_SOURCE_SIZE).describe('One local, redacted JS, TS or HTML source containing the chooser and service use. Never include secrets, device data or user records.'),
  js_path: pathSchema.describe('Relative source path. Use index.html for inline scripts.'),
  entry_html: z.string().max(MAX_SOURCE_SIZE).optional().describe('Legacy input. Omit for a standalone source module.'),
  html_path: pathSchema.optional(),
});
export const patchOutput = z.object({
  files_to_edit: z.array(editSchema.extend({ path: z.string() })),
  findings: z.array(findingSchema),
  truncated: z.boolean().optional(),
  steps: z.array(z.string()),
  source_url: z.url(),
});
export type PatchExistingAppOutput = z.infer<typeof patchOutput>;

export function runPatchExistingApp(input: z.infer<typeof patchSchema>): PatchExistingAppOutput {
  const validated = patchSchema.safeParse(input);
  if (!validated.success) {throw new ToolInputError('invalid_arguments', 'Supply one bounded client module and its repo-relative path.');}
  const { entry_js, js_path } = validated.data;
  const { operations, edits, findings, omitted } = analyzeSource(entry_js, js_path);
  const files_to_edit = edits.sort((a, b) => b.start - a.start).map(e => ({ ...e, path: js_path }));
  const steps = files_to_edit.length
    ? ['Review each edit. Apply in descending UTF-16 offset order only if the exact original slice still matches. Recheck before testing on the phone.']
    : [operations.length && !findings.length
      ? 'No changes indicated. Try the existing HTTPS site with beacio enabled in Safari.'
      : 'No automatic edit. Review the actual chooser, access to the documented service and any conditional options.'];
  return { files_to_edit, findings, ...(omitted ? { truncated: true } : {}), steps, source_url: docsUrl('/quickstart.md') };
}

export const patchExistingAppTool = {
  name: 'beacio_patch_existing_app',
  title: 'Preview minimal edits to an existing BLE app',
  description: 'Inspect one local source file for missing grants and stale Safari setup guidance. Return minimal edits only when supported by the code. Preserves native Web Bluetooth without an SDK. Use the CLI for local projects.',
  run: runPatchExistingApp,
};
