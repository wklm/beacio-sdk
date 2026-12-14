#!/usr/bin/env node
// B1 recurrence pin (S5-CONDITIONS.md, blocker B1) — the CANONICAL fingerprint of the
// inputs `npm run build -w packages/core` compiles into dist/.
//
// WHY THIS EXISTS: three S5 stages measured a vendored bundle / SRI digest against a
// STALE dist — packages/core/src had changed with no rebuild — and recorded a
// born-stale allowlist adjudication from what they saw (the "esbuild inlines the
// factory" misreading). dist/integrity.json only hashed the OUTPUT bundles, so nothing
// could say "this dist was built from THAT src". This module hashes the build INPUTS;
// generate-integrity.mjs records the digest at build time, and
// scripts/ci/check-error-conditions.mjs recomputes it as a pre-flight, refusing to
// adjudicate generated artifacts when src has moved past the recorded build.
//
// HONEST LIMITS (recorded, not hidden): the fingerprint covers packages/core/src/**, the
// FINGERPRINT_CONFIG_FILES entries (the three tsdown configs, and tsconfig.build.json, the
// tsconfig all three name today) and every file the `extends` chain of a .json entry reaches
// (fingerprintConfigFiles; today packages/core/tsconfig.json and packages/tsconfig.base.json).
// Only `extends` is followed, and only from the .json entries: a tsdown config is hashed as
// bytes and never evaluated, so a tsconfig a tsdown config names is read only when it is a
// FINGERPRINT_CONFIG_FILES entry or on such an entry's chain. Arm 3 of
// scripts/ci/__tests__/source-fingerprint-tsconfig-chain.test.mjs checks that link at run
// time: it splits packages/core's build script on `&&`, imports the config of each command
// whose first word is `tsdown`, and fails when an edit in the chain of the tsconfig that config
// names leaves the digest unchanged. It matches script text and follows no indirection, so a
// tsdown run spelled another way is not checked; the misses include, among others, an `npx` or
// env-assignment prefix and a run after `;` (that file's arm-3 KNOWN MISS test pins those).
// Not covered, among others: toolchain drift (a tsdown/esbuild/TypeScript version bump that
// changes the output without an input edit); packages/core/package.json, which tsdown also
// reads (its dependencies and peerDependencies, none today, become externals); and the type
// packages the dts build reads from node_modules (@types/web-bluetooth, which
// tsconfig.json's `types` names).
// For those, the rebuild-and-diff guards (the demo bundle check, check:integrity-json), which the
// gate runs downstream of its build:packages DAG root, see a byte change in what they hash
// or vendor: dist/auto.mjs, dist/browser-auto.global.js, and the demo's vendored beacio-detect.js that
// the demo vendoring script rebuilds from src. A change in any other dist file reaches neither.
// tests/dist-strict-prologue.test.ts reads every dist .js/.mjs file but checks only its
// use-strict text.
// fingerprintConfigFiles throws, naming the file, on each of: an `extends` entry that is not a
// string starting with ./ or ../ (a package name, which TypeScript resolves through
// node_modules, or an absolute path); a tsconfig that is not a plain-JSON object (a comment or
// a trailing comma, which TypeScript accepts); a cycle; a target that is not a file. Then
// generate-integrity.mjs (the end of `npm run build -w packages/core`) and
// check-error-conditions.mjs exit non-zero on the uncaught error instead of hashing without
// the file.
// OS/editor litter (FINGERPRINT_SKIP_NAME) is skipped; any OTHER gitignored file
// left under src/ is still hashed, so a table built beside one is a digest a clean
// checkout never reproduces — `git clean -ndX packages/core/src` lists them.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * The build-input files, beyond src/**, named by hand: the three tsdown configs and
 * tsconfig.build.json. fingerprintConfigFiles adds every file the `extends` chain of a .json
 * entry reaches.
 */
const FINGERPRINT_CONFIG_FILES = Object.freeze([
  'tsdown.config.ts',
  'tsdown.browser.config.ts',
  'tsdown.browser-auto.config.ts',
  'tsconfig.build.json',
]);

/** A specifier fingerprintConfigFiles follows: one that starts with ./ or ../ (TypeScript resolves it as a path). */
const RELATIVE_SPECIFIER = /^\.\.?\//;

/** True when `abs` names a regular file (TypeScript's fileExists, which a directory does not satisfy). */
const isFile = (abs) => statSync(abs, { throwIfNoEntry: false })?.isFile() === true;

/** The tsconfig at `rel` (relative to `coreRootAbs`) parsed with JSON.parse; throws, naming it, unless it is a JSON object. */
function readTsconfig(coreRootAbs, rel) {
  const text = readFileSync(join(coreRootAbs, rel), 'utf8');
  let config;
  try {
    config = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `[source-fingerprint] ${rel} is not plain JSON (each file of a tsconfig extends chain is ` +
        `read with JSON.parse, so a comment or trailing comma fails here): ${error.message}`,
      { cause: error },
    );
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`[source-fingerprint] ${rel} is not a JSON object`);
  }
  return config;
}

/**
 * The file `spec` (an `extends` entry of `fromRel`) names, relative to `coreRootAbs` with
 * forward slashes. Resolved as TypeScript resolves a ./ or ../ specifier: against the
 * directory of `fromRel`, with `.json` appended when the path as written names no file and does
 * not end in .json. Throws, naming `fromRel` and `spec`, on a specifier that is not a ./ or ../
 * string (TypeScript also takes an absolute path or a package name) or a target that is not a
 * file.
 */
function resolveExtends(coreRootAbs, fromRel, spec) {
  if (typeof spec !== 'string' || !RELATIVE_SPECIFIER.test(spec)) {
    throw new Error(
      `[source-fingerprint] ${fromRel} extends ${JSON.stringify(spec)}, and fingerprintConfigFiles ` +
        'follows only a string that starts with ./ or ../ (make the specifier relative, or teach ' +
        'fingerprintConfigFiles to resolve it)',
    );
  }
  let target = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  if (!isFile(join(coreRootAbs, target)) && !target.endsWith('.json')) {target += '.json';}
  if (!isFile(join(coreRootAbs, target))) {
    throw new Error(
      `[source-fingerprint] ${fromRel} extends ${spec}, but ${target} (relative to the core ` +
        'root) is not a file',
    );
  }
  return target;
}

/**
 * The config files computeCoreSourceFingerprint hashes, in hash order: each
 * FINGERPRINT_CONFIG_FILES entry, and after a .json entry that exists, every file its `extends`
 * chain reaches (depth first, in `extends` order; `extends` may be a string or an array). Each
 * path appears once, at its first position, relative to `coreRootAbs` with forward slashes
 * (packages/tsconfig.base.json is `../tsconfig.base.json`). An absent entry stays in the list
 * (it hashes as `<absent>`, which synthetic test trees rely on) and is not walked.
 * @param {string} coreRootAbs absolute path of the packages/core directory
 * @returns {string[]}
 * @throws {Error} naming the file, when a chain file is not a plain-JSON object, an `extends`
 *   entry is not a ./ or ../ string, a target is not a file, or a target is already on the
 *   chain that reached it (a cycle, every member named)
 */
export function fingerprintConfigFiles(coreRootAbs) {
  const out = [];
  const walked = new Set();
  const add = (rel) => {
    if (!out.includes(rel)) {out.push(rel);}
  };
  const walk = (rel, chain) => {
    if (walked.has(rel)) {return;}
    const { extends: ext } = readTsconfig(coreRootAbs, rel);
    for (const spec of ext === undefined ? [] : Array.isArray(ext) ? ext : [ext]) {
      const target = resolveExtends(coreRootAbs, rel, spec);
      if (chain.includes(target)) {
        throw new Error(
          `[source-fingerprint] extends cycle: ${[...chain, target].join(' -> ')} (${rel} extends ${spec})`,
        );
      }
      add(target);
      walk(target, [...chain, target]);
    }
    walked.add(rel);
  };
  for (const rel of FINGERPRINT_CONFIG_FILES) {
    add(rel);
    if (rel.endsWith('.json') && existsSync(join(coreRootAbs, rel))) {walk(rel, [rel]);}
  }
  return out;
}

/**
 * Names the walk skips: OS/editor litter that is never a build input — hidden entries
 * (`.DS_Store`, AppleDouble `._*`, vim's `.x.swp`) and backup/merge leftovers (`x~`, `x.swp`,
 * `x.swo`, `x.orig`). .gitignore hides only the macOS and vim names from `git status`; the rest
 * show as `??`, and all are skipped because none is a build input: a stray one would otherwise
 * bake a digest CI cannot reproduce, and check:integrity-json's "rebuild and commit" remedy
 * would re-bake the same digest. No tracked file under src/ matches (held by arm (h)
 * in check-integrity-json-gate-wired.test.mjs).
 */
export const FINGERPRINT_SKIP_NAME = /^\.|~$|\.(?:swp|swo|orig)$/;

/** Every file under `absDir` but the skipped litter, as sorted forward-slash paths relative to `relPrefix`. */
function listFilesSorted(absDir, relPrefix) {
  const out = [];
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (FINGERPRINT_SKIP_NAME.test(entry.name)) {continue;}
      const entryAbs = join(abs, entry.name);
      const entryRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {walk(entryAbs, entryRel);}
      else if (entry.isFile()) {out.push({ abs: entryAbs, rel: entryRel });}
    }
  };
  walk(absDir, relPrefix);
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

/**
 * sha384 over a deterministic serialization (rel path + NUL + bytes + NUL; src/** sorted,
 * then fingerprintConfigFiles in its order) of packages/core's build inputs. Pure:
 * `coreRootAbs` is injectable so the guard's unit tests drive synthetic trees.
 * @param {string} coreRootAbs absolute path of the packages/core directory
 * @returns {string} base64 sha384 digest
 */
export function computeCoreSourceFingerprint(coreRootAbs) {
  const hash = createHash('sha384');
  for (const file of listFilesSorted(join(coreRootAbs, 'src'), 'src')) {
    hash.update(file.rel);
    hash.update('\0');
    hash.update(readFileSync(file.abs));
    hash.update('\0');
  }
  for (const rel of fingerprintConfigFiles(coreRootAbs)) {
    const abs = join(coreRootAbs, rel);
    hash.update(rel);
    hash.update('\0');
    hash.update(existsSync(abs) ? readFileSync(abs) : '<absent>');
    hash.update('\0');
  }
  return hash.digest('base64');
}
