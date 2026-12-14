import {
  closeSync, constants, fstatSync, ftruncateSync, lstatSync, openSync, readFileSync, realpathSync,
  unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const limit = 256 * 1024;
const names = { 'AGENTS.md': 'Codex', 'CLAUDE.md': 'Claude Code' } as const;

export interface Target {
  absolute: string;
  path: string;
  clients: Array<string>;
  original: string;
  exists: boolean;
  alias: boolean;
  docs?: string;
}

function unsafe(path: string): never {
  throw new Error('Review ' + path + ' manually. Guidance requires a regular project file of at most 256 KiB.');
}

function directories(root: string) {
  const paths = [root];
  for (let dir = root; ; dir = dirname(dir)) {
    const git = lstatSync(join(dir, '.git'), { throwIfNoEntry: false });
    if (git?.isDirectory() || git?.isFile()) {return paths;}
    if (dirname(dir) === dir || git) {return [root];}
    paths.push(dirname(dir));
  }
}

function label(root: string, path: string) {
  // Candidates contain only known instruction names and ../ components.
  return relative(root, path).split(sep).join('/');
}

function readRegular(absolute: string, path: string) {
  const file = lstatSync(absolute);
  if (!file.isFile() || file.nlink !== 1 || file.size > limit) {return unsafe(path);}
  const fd = openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== file.dev || opened.ino !== file.ino || opened.nlink !== 1 || opened.size > limit) {return unsafe(path);}
    const bytes = readFileSync(fd);
    const text = bytes.toString('utf8');
    if (!bytes.equals(Buffer.from(text))) {return unsafe(path);}
    return text;
  } finally {closeSync(fd);}
}

function localDocs(directory: string, ancestors: ReadonlyArray<string>, version: string) {
  for (const dir of ancestors) {
    const core = join(dir, 'node_modules', '@beacio', 'core');
    const manifest = join(core, 'package.json');
    if (!lstatSync(manifest, { throwIfNoEntry: false })) {continue;}
    try {
      const pkg = JSON.parse(readRegular(manifest, 'package.json')) as { name?: string; version?: string };
      if (pkg.name === '@beacio/core' && pkg.version === version && lstatSync(join(core, 'README.md')).isFile()) {
        return label(directory, join(core, 'README.md'));
      }
    } catch { /* Optional local documentation is unavailable. */ }
    break;
  }
}

// Recognize standalone imports, ignoring examples inside Markdown fences.
function imports(source: string) {
  const paths: Array<string> = [];
  let fence: string | undefined;
  for (const line of source.split(/\r?\n/)) {
    const delimiter = /^ {0,3}(\u0060{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) {fence = delimiter;}
      else if (delimiter.startsWith(fence)) {fence = undefined;}
    } else if (!fence) {
      const match = /^ {0,3}@((?:(?:\.\.?\/)*)AGENTS\.md)\s*$/.exec(line);
      if (match) {paths.push(match[1]);}
    }
  }
  return paths;
}

function addClient(file: Target, client: string) {
  if (!file.clients.includes(client)) {file.clients.push(client);}
}

export function guidanceTargets(cwd: string, version: string) {
  const root = realpathSync(cwd);
  const dirs = directories(root);
  const targets = new Map<string, Target>();
  const links: Array<{ path: string; client: string }> = [];
  for (const [index, dir] of dirs.entries()) {
    for (const [name, client] of Object.entries(names)) {
      const absolute = join(dir, name);
      const stat = lstatSync(absolute, { throwIfNoEntry: false });
      if (!stat) {continue;}
      if (stat.isSymbolicLink()) {links.push({ path: absolute, client }); continue;}
      const path = label(root, absolute);
      const original = readRegular(absolute, path);
      targets.set(absolute, {
        absolute, path, clients: [client], original, exists: true, alias: false,
        docs: localDocs(dir, dirs.slice(index), version),
      });
    }
  }
  // An alias is safe only when its destination independently passed all checks above.
  const resolved = new Map(targets);
  for (const { path, client } of links) {
    let dest: Target | undefined;
    try {dest = targets.get(realpathSync(path));} catch { /* Reject dangling or cyclic links. */ }
    if (!dest) {return unsafe(label(root, path));}
    dest.alias = true;
    addClient(dest, client);
    resolved.set(path, dest);
  }
  for (const [path, file] of targets) {
    if (!file.path.endsWith('CLAUDE.md') || file.alias || /<!--\s*(?:beacio:|(?:end )?beacio BLE guidance)/.test(file.original)) {continue;}
    for (const name of imports(file.original)) {
      const imported = resolved.get(join(dirname(path), name));
      if (!imported || imported === file || !imported.path.endsWith('AGENTS.md')) {continue;}
      addClient(imported, 'Claude Code');
      targets.delete(path);
      break;
    }
  }
  if (!targets.size) {
    const dir = dirs.at(-1) ?? root;
    const absolute = join(dir, 'AGENTS.md');
    targets.set(absolute, {
      absolute, path: label(root, absolute), clients: ['Codex'], original: '', exists: false, alias: false,
      docs: localDocs(dir, [dir], version),
    });
  }
  return Array.from(targets.values());
}

export function checkSize(text: string, file: Target) {
  if (Buffer.byteLength(text) > limit) {unsafe(file.path);}
}

export function writeTarget(file: Target, contents: string, remove: boolean) {
  const { absolute, path, original } = file;
  if (!file.exists) {
    writeFileSync(absolute, contents, { flag: 'wx' });
    return;
  }
  // Recheck identity and exact contents on the same descriptor used for writes.
  const fd = openSync(absolute, constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    const current = lstatSync(absolute);
    if (!info.isFile() || info.nlink !== 1 || info.size > limit || info.dev !== current.dev ||
      info.ino !== current.ino || !readFileSync(fd).equals(Buffer.from(original))) {return unsafe(path);}
    if (remove) {unlinkSync(absolute); return;}
    const bytes = Buffer.from(contents);
    for (let offset = 0; offset < bytes.length;) {
      offset += writeSync(fd, bytes, offset, bytes.length - offset, offset);
    }
    ftruncateSync(fd, bytes.length);
  } finally {closeSync(fd);}
}
