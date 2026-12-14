/**
 * REQ-SDK-07 — the localized-string (i18n) seam for @beacio/detect.
 *
 * The install banner is the SINGLE end-user-facing onboarding screen that
 * replaces an integrating app's Bluefy alert, and today it is hardcoded English: BannerOptions
 * exposes only `text`/`buttonText` overrides, and every other visible token
 * (STATE_COPY title/body, the SETUP_STEPS pills, the dismiss label, the two
 * <details> summaries+bodies, the return/clipboard/reload affordances, the ready
 * toast) is a hardcoded English literal. A German-market integrator's
 * users would see English at the make-or-break moment. error-presenter.ts
 * (REQ-SDK-05) already foreshadows this seam in its own header ("the i18n seam
 * REQ-SDK-07 later converges on") but its `strings` override is NOT lang-aware:
 * no `lang` field, no built-in German pack, no navigator.language derivation.
 *
 * This is that missing seam's GUARD. It pins:
 *   (1) showInstallBanner({ lang: 'de', … }) renders the German title/body/
 *       button/dismiss copy AND leaks NO hardcoded English token into the DOM;
 *   (2) the selection policy — explicit `lang` always wins; with no explicit
 *       lang, navigator.language='de-DE' selects the German pack; explicit
 *       lang='en' overrides back to English (AC2);
 *   (3) byte-identical English regression — no lang/strings supplied ⇒ rendered
 *       text equals today's English defaults (AC3, no regression for callers);
 *   (4) exhaustive pack parity — the `de` pack defines EXACTLY the keys the `en`
 *       pack defines, so a future English-only string cannot silently bypass
 *       i18n (the durable drift guard, analogous to EVERY_CODE in
 *       error-presenter-core-parity.test.ts);
 *   (5) presentError(coded error, { lang: 'de' }) renders German per-code copy +
 *       German dismiss/retry from the SAME shared module (AC4 shared seam).
 *
 * This test FAILS today: `../src/i18n` does not exist, BannerOptions and
 * PresentErrorOptions have no `lang` field (native TypeScript compile error), and the
 * English strings render — so it captures THIS issue and becomes the regression
 * fence. The fix makes it pass while the existing detect suite stays green.
 *
 * jsdom; vitest import style (explicit test imports) — `npm
 * run typecheck` compiles .test.ts but omits Vitest from `types`. Run via
 *   npm test -w packages/core -- detect/i18n
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeInstallBanner, showInstallBanner } from '../../src/detect/banner';
import type { BannerOptions } from '../../src/detect/banner';
import { presentError } from '../../src/detect/error-presenter';
// REQ-SDK-07: the shared locale module the banner + error presenter both consume.
// Does not exist yet — this import is the first reason the suite is RED.
import { EN_STRINGS, resolveStrings } from '../../src/detect/i18n';
import type { LocaleStrings } from '../../src/detect/i18n';
import { DE_STRINGS } from '../../src/detect/i18n/de';
import { BeacioError } from '../../src/errors';

const DISMISS_KEY = 'beacio_dismiss_until';
const RETURN_KEY = 'beacio_return';
const READY_SHOWN_KEY = 'beacio_ready_shown';

function clearBeacioStorage(): void {
  try {
    localStorage.removeItem(RETURN_KEY);
    localStorage.removeItem(DISMISS_KEY);
    localStorage.removeItem(READY_SHOWN_KEY);
  } catch {
    /* noop */
  }
}

/** Full rendered text of the banner currently in the DOM (normalised whitespace). */
function bannerText(): string {
  const el = document.getElementById('beacio-banner') || document.body;
  return (el.textContent || '').replaceAll(/\s+/g, ' ');
}

/** Full rendered text of the error card currently in the DOM. */
function errorCardText(): string {
  const el = document.getElementById('beacio-error') || document.body;
  return (el.textContent || '').replaceAll(/\s+/g, ' ');
}

/**
 * Render a banner for a given state with the given options. `state` is widened
 * through BannerOptions exactly as banner.test.ts does (showForState idiom).
 */
function showForState(state: string, opts: BannerOptions = {}): HTMLElement | null {
  return showInstallBanner(({
	mode: 'sheet',
	...opts,
	state
}) as BannerOptions);
}

/**
 * Stub navigator.language for the derivation-policy assertions (AC2). jsdom lets
 * us redefine it per-test; restored in afterEach so no cross-test bleed.
 */
function setNavigatorLanguage(value: string | undefined): void {
  Object.defineProperty(navigator, 'language', {
    configurable: true,
    get: () => value,
  });
}

const HARDCODED_ENGLISH_TOKENS = [
  'Start Setup',
  'Not now',
  'How does setup work?',
  'Privacy: Bluetooth data stays on your device',
  'Reload page to re-check',
  'Still stuck?',
  'Set Up Bluetooth in Safari',
];

describe('REQ-SDK-07 — @beacio/detect localized-string seam', () => {
  let originalLanguage: PropertyDescriptor | undefined;

  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.beacioExtension;
    originalLanguage = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(navigator),
      'language'
    );
  });

  afterEach(() => {
    removeInstallBanner();
    document.getElementById('beacio-error')?.remove();
    document.body.innerHTML = '';
    clearBeacioStorage();
    if (originalLanguage) {
      Object.defineProperty(Object.getPrototypeOf(navigator), 'language', originalLanguage);
    }
  });

  // ── AC4 (drift guard): exhaustive pack parity ─────────────────────────────
  // The `de` pack must define EXACTLY the same keys as the `en` pack (deep, over
  // the nested `states`/`steps`/`error` maps), so a future English-only string
  // cannot silently bypass i18n. This is the structural analogue of the
  // compile-time EVERY_CODE Record in error-presenter-core-parity.test.ts.
  describe('AC4: built-in packs are key-exhaustive (no string can bypass i18n)', () => {
    // Flatten a locale pack to a sorted list of dotted key paths, ignoring the
    // leaf string VALUES (those legitimately differ per language) — only the
    // SHAPE must match. Step labels live in an array; key by index.
    function keyPaths(obj: unknown, prefix = ''): Array<string> {
      if (Array.isArray(obj)) {
        return obj.flatMap((v, i) => keyPaths(v, `${prefix}[${i}]`));
      }
      if (obj && typeof obj === 'object') {
        return Object.keys(obj as Record<string, unknown>)
          .sort()
          .flatMap((k) =>
            keyPaths((obj as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k)
          );
      }
      return [prefix]; // leaf
    }

    it('the de pack defines every key the en pack defines (and vice versa)', () => {
      const en = keyPaths(EN_STRINGS).sort();
      const de = keyPaths(DE_STRINGS).sort();
      expect(de).toEqual(en);
      // Sanity: a plausibly-rich pack, so an emptied object cannot pass vacuously.
      expect(en.length).toBeGreaterThanOrEqual(15);
    });

    it('every en leaf is a non-empty string and every de leaf is a non-empty string', () => {
      const assertNonEmptyLeaves = (obj: unknown): void => {
        if (Array.isArray(obj)) {return obj.forEach(assertNonEmptyLeaves);}
        if (obj && typeof obj === 'object') {
          return Object.values(obj as Record<string, unknown>).forEach(assertNonEmptyLeaves);
        }
        expect(typeof obj).toBe('string');
        expect((obj as string).trim().length).toBeGreaterThan(0);
      };
      assertNonEmptyLeaves(EN_STRINGS);
      assertNonEmptyLeaves(DE_STRINGS);
    });
  });

  // ── Onboarding copy says "every website" and names the real prompt ──
  // The grant is "Allow on Every Website", so no copy may describe a per-site
  // grant. After that grant Connect has no per-site Safari prompt; the only
  // prompt is the one-time iOS Bluetooth permission alert (and only if the
  // user has not already allowed Bluetooth in the app), so step 5 names that.
  describe('onboarding copy is every-website and names the real prompt', () => {
    const PER_SITE = /this site|diese Seite|dieser Seite/i;

    it.each([
      ['en', EN_STRINGS, /allowed on every website/i],
      ['de', DE_STRINGS, /auf allen Websites erlaubt ist/],
    ] as const)('%s howBody describes an every-website grant, not a per-site one', (_lang, pack, everyWebsite) => {
      expect(pack.howBody).not.toMatch(PER_SITE);
      expect(pack.howBody).toMatch(everyWebsite);
    });

    // The grant surfaces: "denied" and EXTENSION_NOT_ENABLED mean the extension is ON but this
    // site is not allowed, so they ask for the every-website grant and never to turn beacio on.
    it.each([
      ['en', EN_STRINGS, /allow (it|beacio) on every website/i, /turn on/i],
      ['de', DE_STRINGS, /auf allen Websites/, /\bAktiviere\b/],
    ] as const)('%s grant surfaces ask for every website, never to turn beacio on', (_lang, pack, everyWebsite, turnOn) => {
      for (const text of [pack.states.denied.body, pack.steps[3].why, pack.error.messages.EXTENSION_NOT_ENABLED]) {
        expect(text).toMatch(everyWebsite);
        expect(text).not.toMatch(turnOn);
      }
    });

    it.each([
      ['en', EN_STRINGS],
      ['de', DE_STRINGS],
    ] as const)('%s step 5 names the system Bluetooth prompt for beacio, not a per-site Safari prompt', (_lang, pack) => {
      // Since 2026-11-12: no device or OS name; the prompt is the one that
      // lets beacio use Bluetooth, which iPhone, iPad and Mac each show once.
      const why = pack.steps[4].why;
      expect(why).not.toMatch(PER_SITE);
      expect(why).not.toMatch(/Safari will ask|fragt Safari/);
      expect(why).toMatch(/beacio (use )?Bluetooth/);
    });
  });

  // ── AC2: the selection policy is PURE and testable in isolation ───────────
  describe('AC2: resolveStrings selection policy (explicit > navigator.language > English)', () => {
    it('explicit lang="de" selects the German pack', () => {
      const r: LocaleStrings = resolveStrings({ lang: 'de' });
      expect(r).toEqual(DE_STRINGS);
    });

    it('navigator.language="de-DE" with NO explicit lang selects the German pack', () => {
      setNavigatorLanguage('de-DE');
      const r = resolveStrings({});
      expect(r.buttonText).toBe(DE_STRINGS.buttonText);
      expect(r).toEqual(DE_STRINGS);
    });

    it('explicit lang="en" OVERRIDES navigator.language="de-DE" back to English', () => {
      setNavigatorLanguage('de-DE');
      const r = resolveStrings({ lang: 'en' });
      expect(r).toEqual(EN_STRINGS);
    });

    it('an unknown language falls back to English', () => {
      setNavigatorLanguage('fr-FR');
      expect(resolveStrings({})).toEqual(EN_STRINGS);
      expect(resolveStrings({ lang: 'zz' })).toEqual(EN_STRINGS);
    });

    it('a partial `strings` override deep-merges over the selected pack', () => {
      const r = resolveStrings({ lang: 'de', strings: { buttonText: 'Loslegen!' } });
      // The override wins for the one field …
      expect(r.buttonText).toBe('Loslegen!');
      // … and every other field still comes from the German pack (not English).
      expect(r.dismiss).toBe(DE_STRINGS.dismiss);
    });
  });

  // ── AC1 + AC5: lang='de' renders German and leaks no English ──────────────
  describe('AC1: showInstallBanner({ lang: "de" }) renders German, no English leak', () => {
    it('renders the German title/body/button/dismiss copy', () => {
      showForState('not-installed', { lang: 'de', operatorName: 'ACME AUDIO' });
      const text = bannerText();

      // The German lead title + CTA + dismiss labels are present …
      expect(text).toContain(DE_STRINGS.states['not-installed'].title);
      expect(text).toContain(DE_STRINGS.buttonText);
      expect(text).toContain(DE_STRINGS.dismiss);
      // … and the German privacy heading is the agreed text (2026-11-03).
      expect(text).toContain('Datenschutz: Bluetooth-Daten bleiben auf deinem Gerät');
    });

    it('leaks NO hardcoded English token into the DOM when lang="de"', () => {
      showForState('not-installed', { lang: 'de', operatorName: 'ACME AUDIO' });
      const text = bannerText();
      for (const token of HARDCODED_ENGLISH_TOKENS) {
        expect(text).not.toContain(token);
      }
    });

    // The Home Screen web-app diagnosis is the newest sheet state and the
    // only one carrying strings shared with NO other state (the x-safari- CTA label
    // + its copy/paste fallback line), so it is the likeliest to ship English-only.
    it('renders the German home-screen-web-app diagnosis and its "open in Safari" CTA', () => {
      showForState('home-screen-web-app', { lang: 'de', operatorName: 'ACME AUDIO' });
      const text = bannerText();

      expect(text).toContain(DE_STRINGS.states['home-screen-web-app'].title);
      expect(text).toContain(DE_STRINGS.states['home-screen-web-app'].body);
      expect(text).toContain(DE_STRINGS.openInSafari);
      expect(text).toContain(DE_STRINGS.openInSafariFallback);
      // … and NO English twin leaks into the German sheet. Every leaf the state
      // owns is asserted, not just the title/CTA: sourcing the positive
      // expectations from DE_STRINGS alone would let an English `body` or
      // `openInSafariFallback` copy-pasted INTO the German pack pass (deep key
      // parity and the non-empty-leaf guard cannot see that either).
      expect(text).not.toContain(EN_STRINGS.states['home-screen-web-app'].title);
      expect(text).not.toContain(EN_STRINGS.states['home-screen-web-app'].body);
      expect(text).not.toContain(EN_STRINGS.openInSafari);
      expect(text).not.toContain(EN_STRINGS.openInSafariFallback);
      // The shared chrome around the new state must stay German too — the sibling
      // leak test above runs only for 'not-installed'.
      for (const token of HARDCODED_ENGLISH_TOKENS) {
        expect(text).not.toContain(token);
      }
    });

    it('navigator.language="de-DE" with no explicit lang ALSO renders German (zero-config)', () => {
      setNavigatorLanguage('de-DE');
      showForState('not-installed', { operatorName: 'ACME AUDIO' });
      const text = bannerText();
      expect(text).toContain(DE_STRINGS.states['not-installed'].title);
      expect(text).not.toContain('Start Setup');
    });
  });

  // ── AC3: byte-identical English regression for current callers ────────────
  describe('AC3: no lang/strings ⇒ byte-identical to today\'s English defaults', () => {
    it('renders the exact English title/body/button/dismiss when nothing is supplied', () => {
      // navigator.language defaults to the jsdom 'en-US'; assert the English
      // defaults still render so existing callers are unchanged.
      setNavigatorLanguage('en-US');
      showForState('not-installed', { operatorName: 'ACME AUDIO' });
      const text = bannerText();
      expect(text).toContain(EN_STRINGS.states['not-installed'].title);
      expect(text).toContain('Start Setup');
      expect(text).toContain('Not now');
      expect(text).toContain('How does setup work?');
      // (2026-11-03): the heading is the accurate reassurance.
      expect(text).toContain('Privacy: Bluetooth data stays on your device');
    });
  });

  // ── AC4 (shared seam): presentError consumes the SAME i18n module ─────────
  describe('AC4: presentError({ lang: "de" }) renders German per-code copy + dismiss/retry', () => {
    it('renders the German per-code body and German dismiss/retry for a retriable code', () => {
      // DEVICE_DISCONNECTED is retriable (RETRIABLE_CODES) → the card shows a
      // retry affordance, so we can assert BOTH the dismiss and retry labels.
      presentError({ code: 'DEVICE_DISCONNECTED' }, { lang: 'de' });
      const text = errorCardText();

      expect(text).toContain(DE_STRINGS.error.messages.DEVICE_DISCONNECTED);
      expect(text).toContain(DE_STRINGS.error.dismiss);
      expect(text).toContain(DE_STRINGS.error.retry);
      // No English remediation leaks.
      expect(text).not.toContain('The connection to your device was lost. Reconnect to continue.');
      expect(text).not.toContain('Try again');
      expect(text).not.toContain('Dismiss');
    });
  });
});

// Since 2026-11-12: one string per message for iPhone, iPad and Mac;
// nothing selects copy by platform. So no built-in string may name a device or OS, use
// a touch- or pointer-only verb, or describe a route to a control (a Settings path, the
// Page Menu, the address bar); the copy names the destination, Safari's extension
// settings (2026-11-12, the iPad P2 form). (The Home
// Screen and Private Browsing states are iOS-only funnel positions a Mac never reaches;
// their copy passes this check too.) A type cannot express it (the packs' values widen
// to string), so this walks every string of both packs, and every BeacioError.suggestion
// (Mac Safari support serves the Mac, and pages and agents relay `err.suggestion`).
describe('no built-in string is worded for one platform', () => {
  const PLATFORM_ONLY =
    /\b([Tt]ap\w*|\w*[Tt]ipp\w*|[Cc]lick\w*|[Kk]lick\w*|[Tt]ouch\w*|Berührung|iPhones?|iPads?|iPadOS|iOS|Macs?|MacBook\w*|macOS)\b|(Settings|Einstellungen)(-?\s*[Aa]pp)?\s*(→|›|>)|→\s*Apps\s*→|Page Menu|Seitenmenü|address bar|Adressleiste/;

  function strings(value: unknown, path: string): Array<[string, string]> {
    if (typeof value === 'string') {return [[path, value]];}
    if (Array.isArray(value)) {return value.flatMap((v, i) => strings(v, `${path}[${i}]`));}
    if (value && typeof value === 'object')
      {return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));}
    return [];
  }
  const offenders = (pack: unknown, name: string): Array<string> =>
    strings(pack, name)
      .filter(([, text]) => PLATFORM_ONLY.test(text))
      .map(([path, text]) => `${path}: ${text}`);

  it.each([
    ['EN_STRINGS', EN_STRINGS],
    ['DE_STRINGS', DE_STRINGS],
  ] as const)('%s names no device or OS, no "tap" and no Settings path', (name, pack) => {
    expect(strings(pack, name).length).toBeGreaterThan(50);
    expect(offenders(pack, name)).toEqual([]);
  });

  it('every BeacioError.suggestion passes the same check', () => {
    const codes = Object.keys(EN_STRINGS.error.messages) as Array<keyof typeof EN_STRINGS.error.messages>;
    const suggestions = Object.fromEntries(codes.map((code) => [code, new BeacioError(code).suggestion]));
    expect(codes.length).toBeGreaterThan(15);
    expect(offenders(suggestions, 'suggestion')).toEqual([]);
  });

  it('CONTROL: the check rejects the iPhone-only wording it replaced', () => {
    for (const text of [
      'Tap Connect to try again.',
      'This registers the Safari extension with iOS.',
      'Open Settings → Apps → Safari → Extensions.',
      'Tippe auf „Verbinden“.',
      'beacio uses a one-time iPhone app.',
      'Click Connect.',
      'Bluetooth erfordert eine Berührung.',
      'Open the Settings app → Safari.',
      'Öffne Einstellungen → Apps → Safari.',
      'Use the Page Menu button at the left end of the address bar → beacio.',
      'Nutze die Seitenmenü-Taste am linken Ende der Adressleiste.',
      'Get beacio for your Mac.',
      'Install the Beacio iOS app and enable the Safari extension.',
      'In Safari tap the Page Menu button, then beacio, then Allow on Every Website.',
    ]) {
      expect(offenders({ text }, 'x')).toHaveLength(1);
    }
    expect(offenders({ text: 'Select Connect, then choose Allow.' }, 'x')).toEqual([]);
  });
});
