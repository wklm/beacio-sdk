import { createHash } from 'node:crypto';
import { validatePreviewContent } from './content.js';
import { comparePreviewPaths, PREVIEW_LIMITS, previewContentType } from './format.js';
import type { PreviewFile, PreviewIssue, PreviewManifest, PreviewTarget } from './format.js';
import { inspectTree, readAsset, verifyEntry } from './tree.js';

export type PreviewResult =
  | {
    readonly ok: true;
    readonly manifest: PreviewManifest;
    readonly sha256: string;
    readonly size: number;
    /** A local build can be valid even when public hosting is unavailable. */
    readonly hostingIssue?: PreviewIssue;
    /** A fresh copy of the exact reviewed snapshot. JSON output omits the body. */
    readonly bytes: () => Uint8Array;
  }
  | { readonly ok: false; readonly issues: ReadonlyArray<PreviewIssue> };

function failed(issues: Array<PreviewIssue>): PreviewResult {
  const sorted = issues.sort((a, b) => comparePreviewPaths(a.path, b.path));
  return Object.freeze({
    ok: false,
    issues: Object.freeze(sorted.map(issue => Object.freeze({
      ...issue,
      path: issue.path.replaceAll(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '\uFFFD'),
    }))),
  });
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function encode(manifest: PreviewManifest, assets: Array<Uint8Array>, hostingIssue?: PreviewIssue): PreviewResult {
  const header = new TextEncoder().encode(JSON.stringify(manifest));
  if (header.length > PREVIEW_LIMITS.headerBytes) {
    return failed([{ path: '.', code: 'header-size', message: 'Shorten asset paths to keep the manifest within 1 MiB.' }]);
  }
  const body = new Uint8Array(4 + header.length + manifest.totalBytes);
  new DataView(body.buffer).setUint32(0, header.length, false);
  body.set(header, 4);
  let offset = 4 + header.length;
  for (const data of assets) {
    body.set(data, offset);
    offset += data.length;
  }
  return Object.freeze({
    ok: true,
    manifest,
    sha256: sha256(body),
    size: body.length,
    ...(hostingIssue ? { hostingIssue } : {}),
    bytes: () => body.slice(),
  });
}

/**
 * Prepare one explicit build directory entirely in memory. No build scripts,
 * edits, uploads or credentials are required. Review the public file list and
 * the build itself before authorizing any separate publication step.
 */
export async function packPreview(
  directory: string, options: { spa?: boolean; target?: PreviewTarget } = {},
): Promise<PreviewResult> {
  if (typeof directory !== 'string' || !directory.trim() || directory.includes('\0')) {
    return failed([{ path: '.', code: 'directory', message: 'Specify the built directory containing index.html.' }]);
  }
  if (!options || typeof options !== 'object' || (options.spa !== undefined && typeof options.spa !== 'boolean')) {
    return failed([{ path: '.', code: 'spa', message: 'Set spa to true for a single-page app or omit it for a static site.' }]);
  }
  const spa = options.spa ?? false;
  const { files, directories, issues, totalBytes } = await inspectTree(directory);
  if (issues.length) {return failed(issues);}

  const descriptors: Array<PreviewFile> = [];
  const assets: Array<Uint8Array> = [];
  let hostingIssue: PreviewIssue | undefined;
  for (const file of files) {
    const type = previewContentType(file.path);
    if (!type) {
      issues.push({ path: file.path, code: 'file-type', message: 'Choose a supported static asset type.' });
      continue;
    }
    const bytes = await readAsset(file);
    if (!(bytes instanceof Uint8Array)) {issues.push(bytes); continue;}
    const problem = validatePreviewContent(file.path, bytes, hostingIssue ? 'offline' : options.target);
    if (problem?.code === 'public-form' && options.target === 'check-hosting') {
      // Stop offering a reservation. Continue checking every file for
      // problems affecting the independent build and its exact digest.
      hostingIssue = Object.freeze(problem);
    } else if (problem) {
      issues.push(problem);
      continue;
    }
    descriptors.push(Object.freeze({
      path: file.path,
      size: bytes.length,
      sha256: sha256(bytes),
      type,
    }));
    assets.push(bytes);
  }
  if (issues.length) {return failed(issues);}
  for (const entry of [...directories, ...files]) {
    const problem = await verifyEntry(entry);
    if (problem) {issues.push(problem);}
  }
  if (issues.length) {return failed(issues);}

  const manifest: PreviewManifest = Object.freeze({
    version: 1,
    spa,
    files: Object.freeze(descriptors),
    totalBytes,
  });
  return encode(manifest, assets, hostingIssue);
}
