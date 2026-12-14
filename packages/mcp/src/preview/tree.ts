import { constants } from 'node:fs';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { comparePreviewPaths, PREVIEW_LIMITS, validatePreviewPath } from './format.js';
import type { PreviewIssue } from './format.js';

interface Entry {
  path: string;
  absolute: string;
  stat: BigIntStats;
}

interface Tree {
  files: Array<Entry>;
  directories: Array<Entry>;
  issues: Array<PreviewIssue>;
  totalBytes: number;
}

const link = (path: string): PreviewIssue => ({
  path, code: 'link', message: 'Use the real directory and regular files. Replace symbolic and hard links with copies of public assets.',
});
const changed = (path: string): PreviewIssue => ({
  path, code: 'changed', message: 'The build changed during preparation. Finish the build and try again.',
});
const unreadable = (path: string): PreviewIssue => ({
  path, code: 'read', message: 'Check that this entry is readable and the build is complete.',
});

function sameEntry(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mode === b.mode &&
    a.nlink === b.nlink && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;
}

/** Recheck directory and file identities before returning a snapshot. */
export async function verifyEntry(entry: Entry): Promise<PreviewIssue | undefined> {
  try {
    if (await realpath(entry.absolute) !== entry.absolute ||
      !sameEntry(entry.stat, await lstat(entry.absolute, { bigint: true }))) {
      return changed(entry.path);
    }
  } catch {
    return changed(entry.path);
  }
}

/** Inspect names, types and size limits before opening any candidate files. */
export async function inspectTree(directory: string): Promise<Tree> {
  const tree: Tree = { files: [], directories: [], issues: [], totalBytes: 0 };
  const issues = tree.issues;
  const root = resolve(directory);
  let visited = 0;
  let files = 0;
  let tooMany = false;

  async function visit(parent: Entry) {
    const children: Array<Dirent> = [];
    try {
      if (await realpath(parent.absolute) !== parent.absolute) {
        issues.push(link(parent.path));
        return;
      }
      tree.directories.push(parent);
      // Bound enumeration even for a directory containing only empty folders.
      for await (const item of await opendir(parent.absolute)) {
        visited += 1;
        if (item.isFile()) {files += 1;}
        if (files > PREVIEW_LIMITS.files || visited > PREVIEW_LIMITS.files * PREVIEW_LIMITS.segments) {
          tooMany = true;
          issues.push({ path: '.', code: 'file-count', message: 'Choose a smaller static build with at most 1,000 files and 20,000 total entries.' });
          return;
        }
        children.push(item);
      }
    } catch {
      issues.push(unreadable(parent.path));
      return;
    }
    // A wrong directory is common. Do not explore it for another build.
    if (parent.path === '.' && !children.some(child => child.name === 'index.html')) {
      issues.push({ path: 'index.html', code: 'entry', message: 'Choose a build with index.html at its root. File names are case-sensitive.' });
      return;
    }
    for (const child of children.sort((a, b) => comparePreviewPaths(a.name, b.name))) {
      if (tooMany) {return;}
      const path = parent.path === '.' ? child.name : parent.path + '/' + child.name;
      if (child.isSymbolicLink()) {issues.push(link(path)); continue;}
      if (!child.isFile() && !child.isDirectory()) {
        issues.push({ path, code: 'file-type', message: 'Remove special files. Only regular files and directories can be packed.' });
        continue;
      }
      if (path === 'index.html' && !child.isFile()) {
        issues.push({ path, code: 'entry', message: 'The root index.html must be a regular HTML file.' });
        continue;
      }
      const issue = validatePreviewPath(path, child.isDirectory());
      if (issue) {issues.push(issue); continue;}
      const absolute = join(parent.absolute, child.name);
      let stat: BigIntStats;
      try {
        stat = await lstat(absolute, { bigint: true });
      } catch {
        issues.push(unreadable(path));
        continue;
      }
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink !== 1n)) {
        issues.push(link(path));
      } else if (stat.isDirectory() !== child.isDirectory() || stat.isFile() !== child.isFile()) {
        issues.push(changed(path));
      } else if (stat.isDirectory()) {
        await visit({ path, absolute, stat });
      } else if (stat.size > PREVIEW_LIMITS.fileBytes) {
        issues.push({ path, code: 'file-size', message: 'Reduce this asset to at most 10 MiB.' });
      } else {
        tree.totalBytes += Number(stat.size);
        tree.files.push({ path, absolute, stat });
      }
    }
  }

  try {
    const stat = await lstat(root, { bigint: true });
    if (stat.isSymbolicLink()) {issues.push(link('.'));}
    else if (!stat.isDirectory()) {
      issues.push({ path: '.', code: 'directory', message: 'Select the built directory containing index.html.' });
    } else {
      await visit({ path: '.', absolute: root, stat });
    }
  } catch {
    issues.push({ path: '.', code: 'directory', message: 'Select an existing, readable static output directory.' });
  }
  if (tree.totalBytes > PREVIEW_LIMITS.totalBytes) {
    issues.push({ path: '.', code: 'total-size', message: 'Reduce the total public file size to at most 20 MiB.' });
  }
  tree.files.sort((a, b) => comparePreviewPaths(a.path, b.path));
  return tree;
}

/** Read exactly the inspected size. A growing or replaced file cannot increase the budget. */
export async function readAsset(entry: Entry): Promise<Uint8Array | PreviewIssue> {
  const { absolute, path, stat } = entry;
  try {
    const problem = await verifyEntry(entry);
    if (problem) {return problem;}
    const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!sameEntry(stat, await file.stat({ bigint: true }))) {return changed(path);}
      const bytes = new Uint8Array(Number(stat.size));
      let offset = 0;
      while (offset < bytes.byteLength) {
        const { bytesRead } = await file.read(bytes, offset, bytes.byteLength - offset, offset);
        if (bytesRead === 0) {return changed(path);}
        offset += bytesRead;
      }
      if (!sameEntry(stat, await file.stat({ bigint: true }))) {return changed(path);}
      return bytes;
    } finally {
      await file.close();
    }
  } catch {
    return unreadable(path);
  }
}
