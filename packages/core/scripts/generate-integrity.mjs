#!/usr/bin/env node
// AIDEV-NOTE: W15 (SRI-01) — regenerate `packages/core/dist/integrity.json`,
// the committed SRI content-hash table for the two SRI-pinnable `@beacio/core`
// browser bundles (`auto.mjs`, `browser-auto.global.js`).
//
// This file is REGENERATED at build + publish time — the committed copy in the
// repo is the LATEST deterministic build's hashes. Drift of the committed copy is
// caught by `npm run check:integrity-json` (the table must be tracked, then a
// `git diff --exit-code` of it), which both gates run right after build:packages
// rewrites it;
// `tests/sri-integrity-table.test.ts` re-hashes the freshly-built bundles against
// the regenerated table. tsdown minified output is byte-reproducible
// for a given source + esbuild version, so a rebuild reproduces these exact
// bytes; the committed copy goes stale whenever the bundles, the fingerprinted
// build inputs (src/** and the fingerprintConfigFiles list: the FINGERPRINT_CONFIG_FILES
// configs plus the tsconfig extends chain they reach) or packages/core's version (the
// table's `version` field) change — at which point you rebuild and commit the updated
// table.
//
// The integrity.json file is TRACKED under the otherwise-ignored `dist/` dir via
// a `.gitignore` negation that re-includes the integrity.json filename; the
// bundles themselves stay gitignored. Operators pin SRI on a CDN/self-hosted
// <script> load by reading the `sha384` digest here and assembling
// `integrity="sha384-<digest>"`.
//
// Wired into:
//   - packages/core `build`  (so `build:packages` keeps the table synced live)
//   - packages/core `prepublishOnly` (belt-and-suspenders: always fresh on publish)
//   - packages/core `integrity` (manual: `npm run integrity -w packages/core`)

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

import { computeCoreSourceFingerprint, fingerprintConfigFiles } from './source-fingerprint.mjs';

const __dirname_self = import.meta.dirname;
const ROOT = path.resolve(__dirname_self, '..');
const DIST = path.join(ROOT, 'dist');
const PKG_JSON = path.join(ROOT, 'package.json');

const ENTRIES = ['auto.mjs', 'browser-auto.global.js'];

const pkg = JSON.parse(readFileSync(PKG_JSON, 'utf8'));

// The config files the digest covers, in hash order. fingerprintConfigFiles throws, naming the
// file, on an extends target that is not a file, so an absent path here is a
// FINGERPRINT_CONFIG_FILES entry. computeCoreSourceFingerprint hashes an absent entry as
// `<absent>` (synthetic test trees rely on that), so a misspelled or deleted entry would bake
// a digest that never sees the real file. This loop exits 1 instead, naming the entry, which
// fails `npm run build -w packages/core`.
const CONFIG_FILES = fingerprintConfigFiles(ROOT);
for (const rel of CONFIG_FILES) {
  if (!existsSync(path.join(ROOT, rel))) {
    console.error(
      `[generate-integrity] FINGERPRINT_CONFIG_FILES names ${rel}, which does not exist under packages/core — fix scripts/source-fingerprint.mjs`,
    );
    process.exit(1);
  }
}

const table = {
  version: pkg.version,
  // U3 (closure decision 7.2c): NO `generatedAt` wall clock. This table is a
  // COMMITTED artefact a build regenerates, so any build-time state in it dirties
  // the tree on every `build:packages`; tests/sri-integrity-table.test.ts pins its
  // absence (d) and pins regeneration as a fixed point (e).
  // B1 recurrence pin: the sha384 of the BUILD INPUTS (src/** + the fingerprintConfigFiles
  // list) these dist bundles were compiled from; `inputs` is derived from that same list.
  // check-error-conditions.mjs recomputes this as a staleness pre-flight so no guard
  // adjudicates a dist/vendored artifact whose source has moved past the recorded build.
  // See scripts/source-fingerprint.mjs.
  sourceFingerprint: {
    algo: 'sha384',
    inputs: ['src/**', ...CONFIG_FILES].join(' + '),
    digest: computeCoreSourceFingerprint(ROOT),
  },
  entries: {},
};

for (const name of ENTRIES) {
  const file = path.join(DIST, name);
  if (!existsSync(file)) {
    console.error(`[generate-integrity] missing build artifact ${file} — run \`npm run build -w packages/core\` first.`);
    process.exit(1);
  }
  const bytes = readFileSync(file);
  const sha384 = createHash('sha384').update(bytes).digest('base64');
  table.entries[name] = { sha384, size: bytes.length };
}

const out = path.join(DIST, 'integrity.json');
writeFileSync(out, JSON.stringify(table, null, 2) + '\n', 'utf8');

console.log(`[generate-integrity] wrote ${path.relative(ROOT, out)} (version ${table.version})`);
for (const name of ENTRIES) {
  const e = table.entries[name];
  console.log(`  ${name}: size=${e.size} sha384=${e.sha384}`);
}