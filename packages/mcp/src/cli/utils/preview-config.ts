import { constants } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, open, opendir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';

import { grantVersion, validPreviewKey } from '../../preview/grant.js';
import type { PreviewAuthority } from '../../preview/grant.js';
import { PREVIEW_RELEASE } from '../../preview/release.js';
import { PreviewError } from './preview-errors.js';
export { PREVIEW_RELEASE };

const binding = z.strictObject({
  apiOrigin: z.literal(PREVIEW_RELEASE.apiOrigin),
  appsDomain: z.literal(PREVIEW_RELEASE.appsDomain),
  id: z.string().regex(/^[a-f0-9]{32}$/),
});
const legacyConfig = binding.extend({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export type PreviewConfig = z.infer<typeof legacyConfig> & { authority: PreviewAuthority };
export const previewProjectId = binding.shape.id;

function inside(directory: string, file: string): boolean {
  const part = relative(directory, file);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

function invalid(cause?: unknown): never {
  if (cause instanceof PreviewError) {throw cause;}
  throw new PreviewError('invalid_config');
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {return null;}
    return invalid();
  }
}

function sameNode(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}

function verifyFile(stat: BigIntStats, uid: bigint, before: BigIntStats, empty = false) {
  if (!stat.isFile() || stat.nlink !== 1n || stat.uid !== uid ||
      (stat.mode & 0o7777n) !== 0o600n || stat.size < (empty ? 0n : 1n) || stat.size > 4096n ||
      !sameNode(stat, before) || stat.size !== before.size ||
      stat.mtimeNs !== before.mtimeNs || stat.ctimeNs !== before.ctimeNs) {
    invalid();
  }
}

// Walk one component at a time. Never follow a project-controlled link or
// change permissions on an existing directory. Old installations may have
// 0755 parent folders. Only the new per-project directory must be 0700.
async function settings(create: boolean, directory?: string) {
  const owner = process.getuid?.();
  if (owner === undefined) {throw new PreviewError('unsupported_platform');}
  const uid = BigInt(owner);
  const localHome = homedir();
  if (!isAbsolute(localHome) || (await lstat(localHome)).isSymbolicLink()) {return invalid();}
  const home = await realpath(localHome);
  const base = join(home, '.config', 'beacio');
  const slots = join(base, 'previews');
  const legacy = join(base, 'preview.json');
  const project = await realpath(process.cwd());
  const build = directory && await realpath(directory);
  if (inside(project, slots) || inside(project, legacy) || (build && (inside(build, slots) || inside(build, legacy)))) {
    return invalid();
  }
  for (const path of [home, join(home, '.config'), base, slots]) {
    let stat = await statIfPresent(path);
    if (!stat && create) {
      try {
        await mkdir(path, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {return invalid();}
      }
      stat = await statIfPresent(path);
      if (!stat) {return invalid();}
    }
    if (!stat) {return { legacy, slots, uid, parent: null };}
    if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o022n) !== 0n ||
        (path === slots && (stat.mode & 0o7777n) !== 0o700n) || await realpath(path) !== path) {
      return invalid();
    }
    if (path === slots) {return { legacy, slots, uid, parent: stat };}
  }
  return invalid();
}

function decodeAccess(text: string, authority?: PreviewAuthority): PreviewConfig {
  // Earlier JSON files can authorize publishing only. Never upgrade or
  // derive a claim grant from a publishing key.
  if (!authority) {return { ...legacyConfig.parse(JSON.parse(text)), authority: 'publish' };}
  const lines = text.split('\n');
  const [version, apiOrigin, appsDomain, id, token] = lines;
  if (lines.length !== 5 || version !== grantVersion || !validPreviewKey(token, authority)) {
    return invalid();
  }
  return { ...binding.parse({ apiOrigin, appsDomain, id }), authority, token };
}

async function readFile(file: string, uid: bigint, expectedId?: string, authority?: PreviewAuthority) {
  const before = await lstat(file, { bigint: true });
  verifyFile(before, uid, before);
  if (await realpath(file) !== file) {return invalid();}
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    verifyFile(await handle.stat({ bigint: true }), uid, before);
    const data = Buffer.alloc(Number(before.size));
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    if (bytesRead !== data.length || await realpath(file) !== file) {return invalid();}
    verifyFile(await handle.stat({ bigint: true }), uid, before);
    verifyFile(await lstat(file, { bigint: true }), uid, before);
    const result = decodeAccess(data.toString('utf8'), authority);
    if (expectedId !== undefined && result.id !== expectedId) {return invalid();}
    return result;
  } finally {
    await handle.close();
  }
}

/** An explicit ID selects one slot. Never guess a default from saved projects. */
export async function readPreviewConfig(
  directory?: string, project?: string, authority: PreviewAuthority = 'publish',
): Promise<PreviewConfig> {
  try {
    const { legacy, slots, uid, parent } = await settings(false, directory);
    if (project !== undefined && parent) {
      const base = join(slots, previewProjectId.parse(project));
      const file = base + '.' + authority;
      if (await statIfPresent(file)) {return await readFile(file, uid, project, authority);}
      if (authority === 'publish' && await statIfPresent(base + '.json')) {
        return await readFile(base + '.json', uid, project);
      }
    }
    if (authority === 'claim') {throw new PreviewError('missing_claim');}
    // A previous single-project install remains usable. The request boundary
    // compares its ID with the supplied project before sending anything.
    if (!await statIfPresent(legacy)) {throw new PreviewError('missing_project');}
    return await readFile(legacy, uid);
  } catch (error) {
    return invalid(error);
  }
}

/** Local recovery. Ignore unrelated files. Only verified public IDs leave this module. */
export async function savedPreviewProjects() {
  try {
    const { legacy, slots, uid, parent } = await settings(false);
    const ids = new Set<string>();
    let unreadable = 0;
    async function add(file: string, expectedId?: string, authority?: PreviewAuthority) {
      try {
        ids.add((await readFile(file, uid, expectedId, authority)).id);
      } catch {
        unreadable++;
      }
    }
    if (await statIfPresent(legacy)) {await add(legacy);}
    if (parent) {
      for await (const entry of await opendir(slots)) {
        const match = /^([a-f0-9]{32})\.(json|publish)$/.exec(entry.name);
        if (match) {
          await add(join(slots, entry.name), match[1], match[2] === 'publish' ? 'publish' : undefined);
        }
      }
    }
    return { projects: [...ids].sort(), unreadable };
  } catch (error) {
    return invalid(error);
  }
}

/** Validate storage before requesting an origin. Bind the reply to that
 * directory and create fresh 0600 files without replacing earlier grants. */
export async function prepareReservation() {
  let target;
  try {
    target = await settings(true);
    // A previous project must also be verifiable before spending a limited invitation.
    if (await statIfPresent(target.legacy)) {await readFile(target.legacy, target.uid);}
  } catch (error) {
    return invalid(error);
  }
  const { legacy, slots, uid, parent } = target;
  if (!parent) {return invalid();}
  const verifyParent = async () => {
    const current = await settings(false);
    if (!current.parent || current.slots !== slots || !sameNode(parent, current.parent)) {invalid();}
  };
  async function save(id: string, authority: PreviewAuthority, token: string) {
    if (!validPreviewKey(token, authority)) {invalid();}
    const { apiOrigin, appsDomain } = PREVIEW_RELEASE;
    const file = join(slots, id + '.' + authority);
    const flags = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW;
    await verifyParent();
    const handle = await open(file, flags, 0o600);
    try {
      await verifyParent();
      const initial = await handle.stat({ bigint: true });
      verifyFile(await lstat(file, { bigint: true }), uid, initial, true);
      await handle.writeFile([grantVersion, apiOrigin, appsDomain, id, token].join('\n'));
      await handle.sync();
      await verifyParent();
      verifyFile(await lstat(file, { bigint: true }), uid, await handle.stat({ bigint: true }));
    } finally {
      await handle.close();
    }
  }
  return async (id: string, token: string, claimToken: string) => {
    try {
      previewProjectId.parse(id);
      await verifyParent();
      if (await statIfPresent(legacy) && (await readFile(legacy, uid)).id === id) {invalid();}
      for (const suffix of ['.json', '.publish', '.claim']) {
        if (await statIfPresent(join(slots, id + suffix))) {invalid();}
      }
      // Write the claim first. Only the publisher can make an app live
      // or appear in list, so an interrupted save cannot publish anything.
      await save(id, 'claim', claimToken);
      await save(id, 'publish', token);
    } catch {
      throw new PreviewError('reservation_save_failed');
    }
  };
}
