import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { MAX_SOURCE_SIZE } from '../../tools/source-analysis.js';
import { safeSourcePath } from '../../tools/patch-existing-app.js';

const excluded = new Set(['node_modules', 'dist', 'build', 'vendor', 'coverage', 'fixtures', 'test', 'tests', '__tests__']);
const source = /\.(?:[cm]?[jt]sx?|html?|vue|svelte)$/i;
const generated = /\.(?:test|spec|min|bundle|d)\.[^.]+$/i;

/** Read an entry or a referenced script only when every path component is local and real. */
export function projectSourceAt(root: string, path: string) {
  const parts = path.split('/');
  if (!safeSourcePath(path) || path.length > 512 || parts.length > 9 || !source.test(path) || generated.test(path)) {return;}
  let abs = root;
  for (const [index, part] of parts.entries()) {
    if (part.startsWith('.') || excluded.has(part.toLowerCase())) {return;}
    abs = join(abs, part);
    const stat = lstatSync(abs, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) {return;}
    if (index === parts.length - 1) {
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_SOURCE_SIZE) {return;}
      return readFileSync(abs, 'utf8');
    }
    if (!stat.isDirectory()) {return;}
  }
}

/** Traverse only real directories beneath cwd. Never resolve a supplied HTML URL as a filesystem path. */
export function projectSources(root: string) {
  const sources: Array<{ path: string; text: string }> = [];
  let incomplete = false;
  let budget = 4 * 1024 * 1024;
  let visited = 0;
  function collect(dir: string, depth: number) {
    if (depth > 8) { incomplete = true; return; }
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (++visited > 2000 || budget <= 0) { incomplete = true; return; }
      if (entry.name.startsWith('.') || excluded.has(entry.name)) {continue;}
      if (entry.isSymbolicLink() && /\.html?$/i.test(entry.name)) {incomplete = true;}
      const path = posix.join(dir, entry.name);
      if (entry.isDirectory()) {collect(path, depth + 1);}
      if (!entry.isFile() || !source.test(path) || generated.test(path)) {continue;}
      const abs = join(root, path);
      const stat = lstatSync(abs);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_SOURCE_SIZE || stat.size > budget) {
        incomplete = true;
        continue;
      }
      budget -= stat.size;
      sources.push({ path, text: readFileSync(abs, 'utf8') });
    }
  }
  collect('', 0);
  return { sources, incomplete };
}
