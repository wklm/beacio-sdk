/**
 * The install sheet's privacy body (EN_STRINGS / DE_STRINGS
 * `privacyBody`) said "No browsing data, device data, or personal information
 * is ever collected or transmitted." That was false: the beacio app and
 * extension the sheet asks users to install send crash reports unless the user
 * turns them off, and `initBeacio` with a `key` POSTed the page's hostname and
 * user agent (the key and that report are gone since). The heading above it (`privacySummary`) said
 * "Privacy: No data collected" / "Datenschutz: Keine Datenerfassung", false for
 * the same reasons. Decided 2026-11-03: keep a visible trust heading
 * (the themed sheet) with a true claim, "Privacy: Bluetooth data stays
 * on your device" / "Datenschutz: Bluetooth-Daten bleiben auf deinem Gerät".
 *
 * What this file checks, for each BUILT-IN pack in PACKS below (en, de):
 *  (a) privacyBody ends with a space and the privacy-policy pointer: the App
 *      Store privacy URL of record (fastlane/metadata/en-US/privacy_url.txt)
 *      without its `https://` scheme.
 *  (b) privacyBody and privacySummary each contain none of their locale's
 *      CLAIM_STEMS. This is a case-insensitive substring match against a listed
 *      set of word stems. It follows no meaning: a synonym outside the list
 *      passes it, and the list is examples, not complete. It does not check a
 *      caller's `strings` override or `BannerOptions.privacyBody`.
 *  (c) resolveStrings selects these same pack objects for 'en' and 'de', so the
 *      table is the pair the banner renders.
 *  The matcher's own negative fixtures feed it the sentences and headings the privacy
 *  rewrite removed; it must report the stems they contain.
 *  (d) Once, not per pack: the privacy policy page source
 *      (website-src/pages/privacy.html) contains the two POLICY_SENTENCES the
 *      heading restates, as exact substrings. A policy edit that drops or
 *      rewords one of them (for example for a diagnostics change) fails it,
 *      so the heading is looked at again. It matches text and follows no
 *      meaning: a new sentence elsewhere on the page that contradicts them
 *      passes it.
 *
 * Static half: `BuiltInPack` (src/detect/i18n.ts) is the type the built-in
 * packs are checked against with `satisfies BuiltInPack`, by the compiler
 * (`npm run typecheck -w packages/core`, whose `tsc -p tests/tsconfig.json`
 * also compiles this file). It requires privacyBody to end with
 * " beacio.com/privacy" and privacySummary to contain "Bluetooth"; it matches
 * that text and nothing else, so the other words are left to (b). The
 * `@ts-expect-error` lines below are its negative fixtures: one gives
 * privacyBody without the pointer, two give a heading the privacy rewrite removed (each with
 * a valid value in the other field). If BuiltInPack accepts one of them, that
 * directive is unused and tsc reports TS2578. The positive fixture gives the
 * agreed EN heading and a body ending with the pointer.
 *
 * Run: npm test -w packages/core -- tests/detect/privacy-copy.test.ts
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { EN_STRINGS, resolveStrings } from '../../src/detect/i18n';
import type { BuiltInPack, LocaleStrings } from '../../src/detect/i18n';
import { DE_STRINGS } from '../../src/detect/i18n/de';
import { isSdkMirror } from '../__testsupport__/sdk-checkout';

type Locale = 'en' | 'de';

const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
/** The policy pointer every built-in privacyBody ends with: the URL of record without its scheme. */
const POLICY = 'beacio.com/privacy';

/** (d) The policy sentences the heading "Bluetooth data stays on your device" restates. */
const POLICY_SENTENCES: ReadonlyArray<string> = [
  'beacio uploads no Bluetooth data.',
  'No Bluetooth device data, browsing history, or personal information is included in crash reports.',
];

const PACKS: ReadonlyArray<readonly [Locale, LocaleStrings]> = [
  ['en', EN_STRINGS],
  ['de', DE_STRINGS],
];

/**
 * Word stems of a collection or transmission statement, per locale. Matched as
 * case-insensitive substrings; examples, not a complete list (see header).
 */
const CLAIM_STEMS: Readonly<Record<Locale, ReadonlyArray<string>>> = {
  en: ['collect', 'transmit', 'send', 'sent', 'share', 'track', 'upload', 'leave'],
  de: ['erfass', 'übertrag', 'send', 'sammel', 'weitergegeben', 'teilen', 'verlässt', 'hochgeladen'],
};

/** The CLAIM_STEMS of `locale` that occur in `text` (case-insensitive substring match). */
function claimStemsIn(text: string, locale: Locale): Array<string> {
  const lower = text.toLowerCase();
  return CLAIM_STEMS[locale].filter((stem) => lower.includes(stem));
}

describe('built-in privacy copy', () => {
  it.skipIf(isSdkMirror)('reads the policy URL of record as an https URL', () => {
    const url = readFileSync(resolve(REPO_ROOT, 'fastlane/metadata/en-US/privacy_url.txt'), 'utf8');
    expect(url.trim()).toBe(`https://${POLICY}`);
  });

  it.each(PACKS)('(c) resolveStrings selects the %s pack this table checks', (locale, pack) => {
    expect(resolveStrings({ lang: locale })).toBe(pack);
  });

  it.each(PACKS)('(a) %s privacyBody ends with the privacy-policy pointer', (_locale, pack) => {
    expect(pack.privacyBody.slice(-(POLICY.length + 1))).toBe(` ${POLICY}`);
  });

  it.each(PACKS)('(b) %s privacyBody contains no listed collection/transmission stem', (locale, pack) => {
    expect(claimStemsIn(pack.privacyBody, locale)).toEqual([]);
  });

  it.each(PACKS)('(b) %s privacySummary contains no listed collection/transmission stem', (locale, pack) => {
    expect(claimStemsIn(pack.privacySummary, locale)).toEqual([]);
  });

  it.skipIf(isSdkMirror).each(POLICY_SENTENCES)('(d) the privacy policy page still contains: %s', (sentence) => {
    expect(readFileSync(resolve(REPO_ROOT, 'website-src/pages/privacy.html'), 'utf8')).toContain(sentence);
  });
});

describe('negative fixtures', () => {
  // The sentences and headings the privacy rewrite removed (core EN and DE packs, and the
  // react wizard's former default literal). The stem matcher must report what
  // they contain.
  const REMOVED: ReadonlyArray<readonly [Locale, string, ReadonlyArray<string>]> = [
    [
      'en',
      'beacio processes all Bluetooth data locally on your device. No browsing data, device data, or personal information is ever collected or transmitted.',
      ['collect', 'transmit'],
    ],
    [
      'en',
      'Beacio processes all Bluetooth data locally on your device. No browsing data, device data, or personal information is ever collected or transmitted.',
      ['collect', 'transmit'],
    ],
    [
      'de',
      'beacio verarbeitet alle Bluetooth-Daten lokal auf deinem Gerät. Es werden niemals Browserdaten, Gerätedaten oder persönliche Informationen erfasst oder übertragen.',
      ['erfass', 'übertrag'],
    ],
    ['en', 'Privacy: No data collected', ['collect']],
    ['de', 'Datenschutz: Keine Datenerfassung', ['erfass']],
  ];

  it.each(REMOVED)('the stem matcher rejects a removed %s sentence or heading', (locale, sentence, stems) => {
    expect(claimStemsIn(sentence, locale)).toEqual(stems);
  });

  /** The agreed EN heading (2026-11-03): the valid value the fixtures below pair with an invalid field. */
  const HEADING = 'Privacy: Bluetooth data stays on your device';
  const BODY = 'x. Details: beacio.com/privacy';

  it('BuiltInPack rejects a privacyBody without the pointer and accepts one that ends with it (tsc)', () => {
    const absolute = 'beacio processes all Bluetooth data locally on your device. Nothing is ever collected or transmitted.';
    // @ts-expect-error BuiltInPack: privacyBody must end with " beacio.com/privacy" (negative fixture).
    const rejected = { ...EN_STRINGS, privacySummary: HEADING, privacyBody: absolute } satisfies BuiltInPack;
    const accepted = { ...EN_STRINGS, privacySummary: HEADING, privacyBody: BODY } satisfies BuiltInPack;
    expect(claimStemsIn(rejected.privacyBody, 'en')).toEqual(['collect', 'transmit']);
    expect(accepted.privacyBody.endsWith(` ${POLICY}`)).toBe(true);
  });

  it('BuiltInPack rejects the two headings the privacy rewrite removed (tsc)', () => {
    // @ts-expect-error BuiltInPack: privacySummary "Privacy: No data collected" was removed (negative fixture).
    const en = { ...EN_STRINGS, privacySummary: 'Privacy: No data collected', privacyBody: BODY } satisfies BuiltInPack;
    // @ts-expect-error BuiltInPack: privacySummary "Datenschutz: Keine Datenerfassung" was removed (negative fixture).
    const de = { ...DE_STRINGS, privacySummary: 'Datenschutz: Keine Datenerfassung', privacyBody: BODY } satisfies BuiltInPack;
    expect(claimStemsIn(en.privacySummary, 'en')).toEqual(['collect']);
    expect(claimStemsIn(de.privacySummary, 'de')).toEqual(['erfass']);
  });
});
