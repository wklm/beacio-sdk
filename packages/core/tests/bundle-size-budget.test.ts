/**
 * W15 (SIZE-01) — gzip tripwires for core's two SRI-pinnable bundles.
 * The gate builds packages before these tests; missing artifacts fail loudly.
 * The outer repository limits remain 10 KiB for auto.mjs and 22 KiB for the
 * classic browser-auto bundle (scripts/ci/check-package-bundles.mjs).
 *
 * Current mechanisms:
 * - browser-auto.ts imports ./auto and ./detect directly. Its dedicated tsdown
 *   config minifies and tree-shakes this closure, with no aliases or property
 *   mangling. B10-d removed the former _auto-core alias. That config builds
 *   against tsconfig.build.json (alwaysStrict false), so esbuild writes no
 *   per-module "use strict". tests/dist-strict-prologue.test.ts
 *   counts the use-strict text in the built bundle and requires exactly one,
 *   the IIFE's.
 * - The separate ESM/CJS tsdown.config.ts mangles an audited set of private
 *   properties and reserves public and browser API names.
 *
 * Do not raise a crossed budget without auditing entry points, dependency
 * closure, build settings and emitted bytes. A justified feature increase must
 * use identical baseline/current tooling and gzip level 9.
 *
 * browser-auto headroom policy: the cap is the audited baseline
 * gzip size plus 0.5 %, rounded up to the next 64 B (browserAutoCeiling below).
 * Baseline/cap are re-derived together, never edited apart, and only after the
 * audit above. Rationale (first-parent main, 2026-07..10, identical tooling):
 * routine fixes moved this bundle by at most +39 B; the copy-adding reload fix
 * by +162 B and feature PRs by +190..+844 B. 0.5 % (~130 B) absorbs three
 * routine fixes in a row, yet every jump of that fix's size or larger still trips
 * here and needs this audit.
 * Measurement: Node zlib gzipSync(level 9) of dist/browser-auto.global.js as
 * emitted by `npm run build -w packages/core` (tsdown 9.0.0, esbuild 0.28.2,
 * rollup 4.64.8; Node 24.11.1 zlib, the verify-gate image).
 * Evidence: Reload Copy Budget Review; Browser-auto Headroom
 * Review (with the history sweep).
 *
 * Adversarial control: lowering a cap below actual built gzip must fail here.
 * This oracle measures real artifacts, never source sizes or estimates.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const AUTO = path.join(ROOT, 'dist', 'auto.mjs');
const BROWSER_AUTO = path.join(ROOT, 'dist', 'browser-auto.global.js');

// Fixed audited bounds; the outer repository limits remain unchanged.
const MAX_AUTO_GZIP = 3072; // 3 KiB; unchanged by the reload presenter.
// Audited baseline: 19069 B after dropping 983 raw B of CSS comments
// that shipped inside <style> template strings (was 19580 B, 1 B headroom).
// Re-audit: +16 B, the one changed CSS string (.bc-btn:active tints its
// fill with an inset box-shadow instead of opacity .85); same inputs and tooling.
// Re-audit: -7 B, the error card's .bce-retry fill interpolates the shared
// DEFAULT_ACCENT (#006edb, now in the detect/accent.ts leaf) instead of hard-coding
// #007aff; same inputs and tooling.
// Re-audit: tooling moved (tsdown 8.5.1 -> 9.0.0, its esbuild 0.27.3 -> 0.28.2,
// rollup 4.60.1 -> 4.64.8); entry (src/browser-auto.ts) and closure unchanged. Main
// already sat at 19190 B under the old cap: +112 B since the audit,
// from the banner module splits with tooling
// unchanged. The emitted bundle equals main's byte for byte except esbuild's lazy-init
// helper (https://github.com/evanw/esbuild/issues/4461: a failed init now keeps its error and rethrows it): +53 raw,
// +21 gzip B. One setting changed: tsconfig.build.json (alwaysStrict false)
// drops the 19 per-module "use strict" directives rollup started keeping with that
// helper: -247 raw, -11 gzip B against the 19222 B the bump first emitted.
// Main 19190 -> 19211 B (59133 raw).
// Re-audit: +6 B, the pressed .bc-reload (fills with its label colour, and
// the label takes the sheet colour, light and dark) and .bce-retry (the earlier inset
// tint) rules replace their opacity fades; same inputs and tooling. 19211 -> 19217 B
// (59268 raw).
// Re-audit: native-independent SDK reconnect parsing and cancellable backoff.
// Same-toolchain baseline 19305 -> 19653 B (+348); no entry/build-setting change.
// The raw path imports a small TypeError-based parser, avoiding the SDK error table.
// E-7 re-audit: the reconnect loop (reconnect-options.ts, run by the raw supervisor and the
// wrapper) becomes a typed state machine that ends a backoff wait when the page becomes visible again.
// Same-toolchain builds of this change's base and of the change (verify-gate image, Node
// 26.12.1, gzip level 9): 19577 -> 20011 B (+434; raw 59896 -> 61645). No entry, closure or
// build-setting change. A compact variant without its exhaustive budget switches measured 19990 B.
// Not re-audited: the reconnect stop on a refusal (an injected PERMISSION_DENIED test, a terminal
// `refused` state) grows the bundle about +120 B over main; Node 24 local build 20140 of 20160 B. Baseline and cap kept.
// 2026-11-13 re-audit: that 20140 B was the refusal change on a main before the profile move. The move (the vendor profile out of
// core; pure-move splits of detect/index.ts and error-taxonomy.ts) adds three lazy-init module wrappers and no new
// strings: 20020 -> 20046 B (raw 61671 -> 61746). The refusal change on that main: 20046 -> 20177 B (+131; raw 61746 -> 62130):
// the `refused` state with its error, its exhaustive switch arms, and the DOMException NotAllowedError/SecurityError
// test. Together they crossed 20160 by 17 B. No entry, closure, dependency or build-setting change; main's build equals
// its vendored demo copy byte for byte. Same tooling, gzip level 9, Node 24.11.1 and 26.12.1 both 20177 B.
const BROWSER_AUTO_BASELINE_GZIP = 20_177;
const MAX_BROWSER_AUTO_GZIP = 20_288; // browserAutoCeiling(20177): 111 B headroom.

/** Headroom policy: baseline + 0.5 %, rounded up to the next 64 B. */
function browserAutoCeiling(baseline: number): number {
  return Math.ceil((baseline * 1.005) / 64) * 64;
}

function requireBuiltArtifact(file: string, label: string) {
  if (!existsSync(file)) {
    throw new Error(
      `Missing build artifact ${file} — run \`npm run build -w packages/core\` first. (${label})`,
    );
  }
  return readFileSync(file);
}

function gzipBytes(file: string, label: string): number {
  const buf = requireBuiltArtifact(file, label);
  return gzipSync(buf, { level: 9 }).length;
}

describe('W15 SIZE-01 — @beacio/core gzip budget tripwire', () => {
  beforeAll(() => {
    // Fail loudly up-front if the build barrier was skipped — same posture as
    // tests/browser-auto.test.ts (the gate runs build:packages before tests).
    requireBuiltArtifact(AUTO, 'auto.mjs gzip budget');
    requireBuiltArtifact(BROWSER_AUTO, 'browser-auto.global.js gzip budget');
  });

  it('dist/auto.mjs gzip size stays under its package-level budget', () => {
    const size = gzipBytes(AUTO, 'auto.mjs');
    // Report the exact delta whether passing or failing — the failure message is
    // the fast culpability signal the outer cap lacks.
    const delta = size - MAX_AUTO_GZIP;
    expect(size).toBeLessThanOrEqual(MAX_AUTO_GZIP);
    if (delta > 0) {
      throw new Error(
        `auto.mjs gzip ${size} B exceeds budget ${MAX_AUTO_GZIP} B by ${delta} B — re-audit tsdown.config.ts's auto entry closure and minification (see test header).`,
      );
    }
  });

  it('dist/browser-auto.global.js gzip size stays under its package-level budget', () => {
    const size = gzipBytes(BROWSER_AUTO, 'browser-auto.global.js');
    const delta = size - MAX_BROWSER_AUTO_GZIP;
    expect(size).toBeLessThanOrEqual(MAX_BROWSER_AUTO_GZIP);
    if (delta > 0) {
      throw new Error(
        `browser-auto.global.js gzip ${size} B exceeds budget ${MAX_BROWSER_AUTO_GZIP} B by ${delta} B — audit tsdown.browser-auto.config.ts's closure, settings and emitted bytes, then re-derive baseline and cap together (see test header).`,
      );
    }
  });

  it('browser-auto cap is derived from its audited baseline by the headroom policy', () => {
    // A hand-bumped cap (or a baseline edited without its cap) fails here, so
    // headroom can only change through a re-audit that re-derives both.
    expect(MAX_BROWSER_AUTO_GZIP).toBe(browserAutoCeiling(BROWSER_AUTO_BASELINE_GZIP));
    expect(browserAutoCeiling(19_580)).toBe(19_712); // policy arithmetic pin
  });

  // esbuild strips JS comments, but a CSS comment written INSIDE a
  // <style> template literal is string data and ships verbatim to every page
  // (and into the localized DOM). Keep provenance notes as TS comments next to
  // the template instead. Scoped to the shipped <style> text so licence banners,
  // URLs or MIME strings such as '*/*' elsewhere in the bundle cannot trip it.
  it('dist/browser-auto.global.js ships no CSS comment bytes in its <style> blocks', () => {
    const text = requireBuiltArtifact(BROWSER_AUTO, 'browser-auto.global.js comments').toString('utf8');
    const styles = [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    // Non-vacuous: install sheet, ready toast and error card each inject one.
    expect(styles.length).toBeGreaterThanOrEqual(3);
    const comments = styles.flatMap((css) =>
      [...css.matchAll(/\/\*[\s\S]*?(?:\*\/|$)/g)].map((m) => m[0].slice(0, 60)),
    );
    expect(comments).toEqual([]);
  });
});
