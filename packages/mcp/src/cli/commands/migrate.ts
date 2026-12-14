import { UsageError } from '../../errors.js';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { runPatchExistingApp, safeSourcePath } from '../../tools/patch-existing-app.js';
import { scriptSources } from '../../tools/source-analysis.js';
import type { Finding } from '../../tools/source-analysis.js';
import { projectSourceAt } from '../utils/project.js';
import { detectFramework } from '../utils/framework-detect.js';

const blocked = {
  no_entry: 'No supported static HTML entry. Keep the existing project and inspect its browser-side code manually.',
  unreadable: 'Could not inspect the source safely. No files changed.',
  too_many_scripts: 'Too many scripts for a bounded migration. Review locally. No files changed.',
};

interface FilePlan {
  path: string;
  source: string;
  proposed: string;
  findings: Array<Finding>;
  truncated?: boolean;
  edits: Array<{ start: number; end: number; note: string }>;
}

/** Keep source private to application of the plan. Return only file, offset and reason to the caller. */
export function planMigration(root: string) {
  const { entryFile, framework } = detectFramework(root);
  if (!entryFile || framework !== 'html') {
    return { status: 'no_entry', message: blocked.no_entry } as const;
  }
  const entry = projectSourceAt(root, entryFile);
  if (!entry) {
    return { status: 'unreadable', message: blocked.unreadable } as const;
  }
  // Restrict writes to the entry and its directly referenced local scripts.
  const allowed = new Set([entryFile]);
  for (const src of scriptSources(entry)) {
    if (!safeSourcePath(src.replace(/^\.\//, '')) || !/\.[cm]?[jt]s$/.test(src)) {continue;}
    allowed.add(posix.join(dirname(entryFile), src));
    if (allowed.size > 16) {
      return { status: 'too_many_scripts', message: blocked.too_many_scripts } as const;
    }
  }
  const files: Array<FilePlan> = [];
  for (const path of allowed) {
    const source = path === entryFile ? entry : projectSourceAt(root, path);
    if (!source) {continue;}
    const { files_to_edit, findings, truncated } = runPatchExistingApp({ entry_js: source, js_path: path });
    let proposed = source;
    for (const { start, end, find, insert } of files_to_edit) {
      if (proposed.slice(start, end) !== find) {throw new Error('Overlapping changes. Review manually.');}
      proposed = proposed.slice(0, start) + insert + proposed.slice(end);
    }
    if (files_to_edit.length) {
      const after = runPatchExistingApp({ entry_js: proposed, js_path: path });
      if (after.files_to_edit.length || after.findings.some(f => f.code === 'syntax')) {
        throw new Error('Could not verify the proposed change. Review manually.');
      }
    }
    const edits = files_to_edit.map(({ start, end, note }) => ({ start, end, note }));
    files.push({ path, source, proposed, findings, edits, ...(truncated ? { truncated } : {}) });
  }
  // The confirmation covers the project, entry and every inspected script.
  // Prepared source text must never be serialized into a diagnostic or CLI reply.
  const sha256 = files.some(f => f.edits.length)
    ? createHash('sha256').update(JSON.stringify([root, files])).digest('hex') : null;
  return { status: 'ready', sha256, files } as const;
}

export function applyMigration(root: string, files: ReadonlyArray<FilePlan>) {
  for (const { path, source, proposed, edits } of files) {
    if (!edits.length) {continue;}
    if (projectSourceAt(root, path) !== source) {throw new Error('Source changed during migration.');}
    writeFileSync(join(root, path), proposed);
  }
}

export async function migrate(args: Array<string>): Promise<void> {
  if (args.length > 1 || args.some(arg => arg !== '--dry-run')) {throw new UsageError('Use migrate or migrate --dry-run.');}
  const preview = args.includes('--dry-run');
  const root = process.cwd();
  const plan = planMigration(root);
  if (plan.status !== 'ready') {
    console.log(plan.message);
    return;
  }
  if (!preview) {applyMigration(root, plan.files);}
  for (const { path, findings, edits, truncated } of plan.files) {
    for (const issue of findings) {console.log(`  ${path} · ${issue.fix} ${issue.service_uuids?.join(', ') ?? ''}`);}
    if (truncated) {console.log(`  ${path} · More findings omitted. Fix these and recheck.`);}
    if (edits.length) {console.log(`${preview ? 'Would update' : 'Updated'} ${path}`);}
  }
  if (!plan.sha256) {console.log('No automatic edits indicated. Review any findings above.');}
  console.log('Run beacio check --brownfield, then test in Safari.');
}
