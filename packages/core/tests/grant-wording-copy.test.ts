/**
 * R-52 / SMELL-WEB-02 — copy-consistency guard for the iOS grant-control wording.
 *
 * One domain string — the label of Safari's per-extension grant control — was
 * hand-copied across the SDK's user-facing surfaces in three spellings:
 * the canonical "Allow on Every Website" (~30 live website surfaces, the
 * U9-DOCS-COHERENCE truth that R-43's GRANT_WORDING_CANONICAL anchor enforces),
 * the SDK's dropped-"on" "Allow Every Website" (errors.ts SUGGESTIONS,
 * detect/i18n.ts EN_STRINGS, packages/core/README.md), and a third form
 * "Other Websites to Allow" in examples/web-scanner/extension-detector.js.
 *
 * This guard pins the convergence: the canonical string is sourced from ONE
 * shared constant (IOS_GRANT_WORDING_CANONICAL in src/error-taxonomy.ts — the
 * shared leaf both the SDK entry and the detect subpath already bundle, so
 * neither grows), every live surface that names the control composes it (the
 * detect packs since 2026-11-12, and the errors.ts suggestions since Mac Safari support, name
 * only the destination), and the banned spellings
 * appear nowhere on the four surfaces.
 *
 * R-43 split respected: the Settings-app row is a DIFFERENT control — device
 * evidence (Onboarding-friction program outcome §F-B,
 * iOS 26.6) says it reads "Other Websites". The example's Settings walkthrough
 * keeps THAT label; it must only drop the third "Other Websites to Allow" form.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { IOS_GRANT_WORDING_CANONICAL } from '../src/error-taxonomy';
import { BeacioError } from '../src/errors';
import { EN_STRINGS } from '../src/detect/i18n';
import { isSdkMirror } from './__testsupport__/sdk-checkout';

/** The dropped-"on" SDK spelling — never a substring of the canonical form. */
const BANNED_ALLOW_EVERY = /Allow\s+Every\s+Website/;
/** The third form introduced into examples/ — a Settings-row walkthrough. */
const BANNED_SETTINGS_THIRD_FORM = 'Other Websites to Allow';

const repoRoot = resolve(__dirname, '..', '..', '..');
const read = (...segments: Array<string>): string =>
  readFileSync(join(repoRoot, ...segments), 'utf8');

/** Every .ts source under packages/core/src, as [relativePath, text] pairs. */
function coreSrcFiles(dir = join(repoRoot, 'packages', 'core', 'src')): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {out.push(...coreSrcFiles(full));}
    else if (entry.name.endsWith('.ts')) {out.push([relative(repoRoot, full), readFileSync(full, 'utf8')]);}
  }
  return out;
}

describe('R-52 / SMELL-WEB-02: the iOS grant-control wording has ONE canonical source', () => {
  it('the shared constant exists and IS the canonical ~30-site wording', () => {
    expect(IOS_GRANT_WORDING_CANONICAL).toBe('Allow on Every Website');
  });

  it('single source: the literal appears exactly once in packages/core/src (the constant itself)', () => {
    const hits = coreSrcFiles()
      .map(([file, text]) => ({ file, count: text.split(IOS_GRANT_WORDING_CANONICAL).length - 1 }))
      .filter((h) => h.count > 0);
    expect(hits).toEqual([
      // The constant moved with the pure-move split of error-taxonomy.ts.
      { file: join('packages', 'core', 'src', 'error-codes.ts'), count: 1 },
    ]);
  });

  it('no banned spelling survives in the live TS surfaces (source text, comments included)', () => {
    for (const file of [
      'packages/core/src/errors.ts',
      'packages/core/src/detect/i18n.ts',
      'packages/core/src/detect/i18n/de.ts',
    ]) {
      expect({ file, banned: BANNED_ALLOW_EVERY.test(read(file)) }).toEqual({ file, banned: false });
    }
  });

  // Since 2026-11-12: the detect packs say one thing on iPhone, iPad and Mac, so
  // they name the grant's destination, Safari's extension settings, never a control or route
  // (the Mac route is unconfirmed). Now that the Mac is served, BeacioError.suggestion says the
  // same. The R-52 single source above still holds for any surface that names the control.
  it('every EN surface about the grant names its destination, never a control or route', () => {
    const surfaces: Record<string, string> = {
      'BeacioError(EXTENSION_NOT_ENABLED).suggestion': new BeacioError('EXTENSION_NOT_ENABLED').suggestion,
      'states.denied.body': EN_STRINGS.states.denied.body,
      'steps[Allow website access].why': EN_STRINGS.steps[3].why,
      howBody: EN_STRINGS.howBody,
      'error.messages.EXTENSION_NOT_ENABLED': EN_STRINGS.error.messages.EXTENSION_NOT_ENABLED,
    };
    for (const [name, text] of Object.entries(surfaces)) {
      const facts = {
        name,
        destination: text.includes("Safari's extension settings"),
        everyWebsite: /\b(allow it|allow beacio|allowed) on every website\b/i.test(text),
        route: /Page Menu|address bar|→/.test(text),
        banned: BANNED_ALLOW_EVERY.test(text),
      };
      expect(facts).toEqual({ name, destination: true, everyWebsite: true, route: false, banned: false });
    }
  });

  it('packages/core/README.md error table uses the canonical spelling, never the banned one', () => {
    const readme = read('packages', 'core', 'README.md');
    expect(readme).toContain(IOS_GRANT_WORDING_CANONICAL);
    expect(readme).not.toMatch(BANNED_ALLOW_EVERY);
  });

  it.skipIf(isSdkMirror)('extension-detector.js keeps the device-true Settings label and drops the third form', () => {
    const detector = read('examples', 'web-scanner', 'extension-detector.js');
    expect(detector).not.toContain(BANNED_SETTINGS_THIRD_FORM);
    // OUTCOME F-B (iOS 26.6): the Settings row reads "Other Websites" — the
    // R-43 split forbids canonicalizing it into the Safari grant wording.
    expect(detector).toContain('Other Websites');
  });
});
