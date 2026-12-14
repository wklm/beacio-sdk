/**
 * The use-strict text in every built dist JS file.
 *
 * The tsdown configs build against tsconfig.build.json (it extends ./tsconfig.json and adds only
 * alwaysStrict false), so esbuild writes no per-module "use strict" directive. Under tsconfig.json,
 * esbuild 0.28's try-based lazy-init helper made rollup (tsdown's treeshake pass) keep one such directive
 * per __esm init body: 19 in dist/auto.js, 16 in dist/detect/index.js and 19 in
 * dist/browser-auto.global.js. Each sat inside code that was already strict. Rollup's cjs and iife
 * output opens with 'use strict' (output.strict, on by default; tsdown passes no strict option), and .mjs
 * files are ES modules, which are strict code.
 *
 * What this test matches: the text 'use strict' or "use strict", counted over the whole file. A Use
 * Strict Directive can only be spelled those two ways (ECMA-262 allows no escape sequence in one), so a
 * directive anywhere in a file adds a match. It does not parse: a string literal or comment with that
 * text also counts and fails here loudly. The rule depends on the output kind, read from the file name:
 *   - *.global.js (rollup iife): exactly one match, right after the first `{`, which opens the IIFE body.
 *     Known miss: position is read from text, so if the first `{` ever opened something other than the
 *     IIFE body, a directive right after it would still pass.
 *   - any other *.js (rollup cjs): exactly one match, at offset 0, where it is the file's directive
 *     prologue.
 *   - *.mjs (ESM): no match.
 * The gate builds packages before tests; a missing dist fails here loudly.
 */
import { describe, expect, it } from 'vitest';

// Node builtins; typed by @types/node through tests/tsconfig.json.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const USE_STRICT_TEXT = /(['"])use strict\1/g;

type OutputKind = 'iife' | 'cjs' | 'esm';

function kindOf(rel: string): OutputKind {
  if (rel.endsWith('.global.js')) {return 'iife';}
  if (rel.endsWith('.mjs')) {return 'esm';}
  return 'cjs';
}

/** Every .js / .mjs file under dist/, as sorted forward-slash paths relative to dist/. */
function distScripts(): Array<string> {
  if (!existsSync(DIST)) {
    throw new Error(`Missing build output ${DIST} — run \`npm run build -w packages/core\` first.`);
  }
  const out: Array<string> = [];
  const walk = (rel: string): void => {
    for (const entry of readdirSync(path.join(DIST, rel), { withFileTypes: true })) {
      const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {walk(entryRel);}
      else if (/\.m?js$/.test(entry.name)) {out.push(entryRel);}
    }
  };
  walk('');
  return out.sort();
}

/** The JS files package.json publishes by name, plus browser.global.js (tsdown.browser.config.ts). */
function namedScripts(): Array<string> {
  const pkg: {
    main: string;
    module: string;
    unpkg: string;
    jsdelivr: string;
    exports: Record<string, Record<string, string>>;
  } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const targets = new Set<string>([pkg.main, pkg.module, pkg.unpkg, pkg.jsdelivr]);
  for (const conditions of Object.values(pkg.exports)) {
    for (const [condition, target] of Object.entries(conditions)) {
      if (condition !== 'types') {targets.add(target);}
    }
  }
  const rel = [...targets].map((t) => t.replace(/^\.\//, '').replace(/^dist\//, ''));
  return [...new Set([...rel, 'browser.global.js'])].sort();
}

/** null when `text` carries exactly the use-strict text its output kind needs; else a message. */
function violation(rel: string, text: string): string | null {
  const count = [...text.matchAll(USE_STRICT_TEXT)].length;
  const kind = kindOf(rel);
  switch (kind) {
    case 'iife':
      return count === 1 && /^[^{]*\{\s*(['"])use strict\1;/.test(text)
        ? null
        : `${rel} (iife): ${count} use-strict matches; expected one, right after the first {`;
    case 'cjs':
      return count === 1 && /^(['"])use strict\1;/.test(text)
        ? null
        : `${rel} (cjs): ${count} use-strict matches; expected one, at offset 0`;
    case 'esm':
      return count === 0 ? null : `${rel} (esm): ${count} use-strict matches; expected none`;
    default: {
      const unhandled: never = kind;
      throw new Error(`unhandled output kind: ${String(unhandled)}`);
    }
  }
}

describe('the use-strict text in each dist JS file (a text match; known miss in the header)', () => {
  it('the dist walk sees every JS file package.json names, and browser.global.js', () => {
    const seen = distScripts();
    expect(namedScripts().filter((f) => !seen.includes(f))).toEqual([]);
  });

  it('each dist .js/.mjs file has one use-strict match at its prologue (cjs, iife) or none (.mjs)', () => {
    const violations = distScripts()
      .map((rel) => violation(rel, readFileSync(path.join(DIST, rel), 'utf8')))
      .filter((v): v is string => v !== null);
    expect(violations).toEqual([]);
  });
});
