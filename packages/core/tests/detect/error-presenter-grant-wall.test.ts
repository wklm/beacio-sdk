import { describe, expect, it } from 'vitest';
import { BeacioError } from '../../src/errors';

import type { BeacioErrorCode } from '../../src/error-taxonomy';
import { presentError } from '../../src/detect/error-presenter';
import { ACTIVATION_DISMISSED, ACTIVATION_ENABLE_TIMED_OUT, GRANT_WALL } from '../../src/error-conditions';
import { GRANT_WALL_MESSAGE, cardEl, cardText, clear, coreCode, presenterCode, errorPresenterFixture } from './__testsupport__/error-presenter';
import { isSdkMirror } from '../__testsupport__/sdk-checkout';

describe("GRANT-WALL: the \"extension not enabled for this origin\" NotFoundError is its own code", () => {
  errorPresenterFixture();

// `satisfies` pins each literal to core's real contract WITHOUT widening the
  // comparison sites: they keep their literal string types, so a typo — or a
  // future rename of a code — is a compile error here rather than an assertion
  // that can never be true.
  const EXTENSION_NOT_ENABLED = 'EXTENSION_NOT_ENABLED' satisfies BeacioErrorCode;

const USER_CANCELLED = 'USER_CANCELLED' satisfies BeacioErrorCode;

const DEVICE_NOT_FOUND = 'DEVICE_NOT_FOUND' satisfies BeacioErrorCode;

/**
   * The presenter's code for a value rendered in an EXPLICIT language — the
   * localized sibling of the module-level `presenterCode`, which lets
   * navigator.language (en-US under jsdom) select the pack.
   */
  function presenterCodeIn(input: unknown, lang: string): string {
    cardEl()?.remove();
    const el = presentError(input, { lang });
    expect(el).not.toBeNull();
    return el?.dataset.beacioErrorCode ?? '';
  }

function hasRetryAffordance(): boolean {
    const el = cardEl();
    if (!el) {return false;}
    return Array.from(el.querySelectorAll<HTMLElement>('button, a')).some((c) =>
      /retry|try again|reconnect|erneut/i.test(c.textContent || '')
    );
  }

it('never presents an un-enabled origin as the DEVICE_NOT_FOUND card', () => {
    // The concrete user-visible consequence of the defect, asserted directly.
    const err = new DOMException(GRANT_WALL_MESSAGE, 'NotFoundError');
    expect(coreCode(err)).not.toBe(DEVICE_NOT_FOUND);
    expect(presenterCode(err)).not.toBe(DEVICE_NOT_FOUND);
  });

it('does NOT reuse USER_CANCELLED for the grant wall (the explicit 2026-08-12 decision)', () => {
    // Nothing was cancelled: reusing USER_CANCELLED would make the SDK silently
    // swallow a setup failure that the caller must surface.
    const err = new DOMException(GRANT_WALL_MESSAGE, 'NotFoundError');
    expect(coreCode(err)).not.toBe(USER_CANCELLED);
    expect(presenterCode(err)).not.toBe(USER_CANCELLED);
  });

it('core carries a DISTINCT, non-retriable suggestion for the new code (errors.ts SUGGESTIONS + RETRIABLE_CODES)', () => {
    const err = BeacioError.from(new DOMException(GRANT_WALL_MESSAGE, 'NotFoundError'));
    expect(err.code).toBe(EXTENSION_NOT_ENABLED);
    // Non-retriable, like its EXTENSION_NOT_INSTALLED sibling: retrying without
    // finishing setup can only fail again.
    expect(err.isRetriable).toBe(false);
    expect(err.suggestion.length).toBeGreaterThan(0);
    expect(err.suggestion).not.toContain('undefined');
    // A real entry, not DEVICE_NOT_FOUND's copy borrowed by accident.
    expect(err.suggestion).not.toBe(new BeacioError('DEVICE_NOT_FOUND').suggestion);
  });

const LOCALES: ReadonlyArray<{ label: string; lang: string }> = [
    { label: 'English', lang: 'en' },
    { label: 'German', lang: 'de' },
  ];

it.each(LOCALES)('the $label card renders real copy for the new code — no retry, no "undefined" (i18n titles+messages)', ({ lang }) => {
    const err = new DOMException(GRANT_WALL_MESSAGE, 'NotFoundError');
    expect(presenterCodeIn(err, lang)).toBe(EXTENSION_NOT_ENABLED);
    const text = cardText().trim();
    // A code missing from the locale pack renders the literal string
    // "undefined" into the card (pack.titles[code] === undefined → esc()).
    expect(text).not.toContain('undefined');
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/Bluefy/i);
    // Not retriable ⇒ no retry affordance (pins the shared RETRIABLE_CODES).
    expect(hasRetryAffordance()).toBe(false);
    // Distinct copy, not DEVICE_NOT_FOUND's card text reused.
    clear();
    presentError(new DOMException('No Devices Found', 'NotFoundError'), { lang });
    expect(text).not.toBe(cardText().trim());
  });

/**
   * Layer 3 — the page realm's condition SENTENCES. A1 (U5, DD-41): the facade's serialized
   * PAGE_BOOTSTRAP_CONDITIONS projection lost its only consumer with page-bootstrap.ts (the dead
   * export stays in error-conditions.ts so the vendored detect digest holds; a later change deletes it); page.js's
   * gate mints these rows directly through the shared factory (its row inventory is pinned by
   * 'the A1 gate emitter rows' below, its outcome wiring by site-gate.test.ts), so the anti-collapse
   * property is stated over the CONDITIONS rows themselves.
   */
  describe('the page-realm condition sentences', () => {
    it('the page-realm condition SENTENCES do NOT collapse onto one code', () => {
      // THE DEFECT, stated structurally: the page realm rejects NotFoundError for categorically
      // different situations. Every DISTINCT sentence must classify to its own
      // non-DEVICE_NOT_FOUND code in both layers. No two rows share a sentence:
      // activation-dismissed carries the frozen cancel sentence (USER_CANCELLED), and
      // activation-enable-timed-out carries its OWN beacio-owned sentence (EXTENSION_NOT_ENABLED),
      // so two DISTINCT sentences legitimately reach EXTENSION_NOT_ENABLED (grant-wall AND
      // enable-timed-out).
      const rows = [GRANT_WALL, ACTIVATION_DISMISSED, ACTIVATION_ENABLE_TIMED_OUT];
      const distinctSentences = [...new Set(rows.map((row) => row.message))];
      expect(distinctSentences.length).toBe(3);

      const codes = rows.map((row) => {
        expect(row.message.length).toBeGreaterThan(0);
        const err = new DOMException(row.message, row.domName);
        const fromCore = coreCode(err);
        expect(presenterCodeIn(err, 'en')).toBe(fromCore);
        return fromCore;
      });

      expect(codes).not.toContain(DEVICE_NOT_FOUND);
      // grant-wall (EXTENSION_NOT_ENABLED), the shared cancel sentence (dismissed →
      // USER_CANCELLED), the enable-timeout's own sentence (EXTENSION_NOT_ENABLED). Two DISTINCT
      // sentences reach EXTENSION_NOT_ENABLED, so there is NO uniqueness invariant over codes.
      expect(codes).toEqual([EXTENSION_NOT_ENABLED, USER_CANCELLED, EXTENSION_NOT_ENABLED]);
    });
  });

/**
   * A1 (DD-41, A18's U3 half): the page realm's NEXT emitter is the gate beneath the live
   * class (`src/extension/page/site-gate.ts`, wired by page.js in U4). It mints ONLY through the
   * shared factory with a literal row const. Source checks guard the row inventory;
   * site-gate.test.ts verifies outcome and deadline behavior. The messages come from the rows
   * themselves, classified through both layers.
   */
  describe('the A1 gate emitter rows', async () => {
    const SITE_GATE = 'src/extension/page/site-gate.ts';
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const REPO_ROOT: string = resolve(__dirname, '..', '..', '..', '..');
    const rows = await import('../../src/error-conditions');

    function siteGateSource(): string {
      return readFileSync(resolve(REPO_ROOT, SITE_GATE), 'utf8');
    }

    function mintedRows(src: string): Array<string> {
      return [...src.matchAll(/beacioDomException\(\s*([^)]*?)\s*\)/g)].map((match) => match[1]);
    }

    it.skipIf(isSdkMirror)('mints the four §1.4 rows plus the reload row, each through a literal row const, with ONE grant-wall site', () => {
      const minted = mintedRows(siteGateSource());
      // Anti-vacuity: a gate that mints nothing (or through a variable) fails here, loudly.
      for (const argument of minted) {
        expect(argument).toMatch(/^[A-Z][A-Z0-9_]*$/);
      }
      expect([...new Set(minted)].sort()).toEqual(
        ['ACTIVATION_DISMISSED', 'ACTIVATION_ENABLE_TIMED_OUT', 'ACTIVATION_RELOAD_REQUIRED', 'BRIDGE_UNAVAILABLE', 'GRANT_WALL']
      );
      // Scan and companion refusals share ONE grant-wall site.
      expect(minted.filter((argument) => argument === 'GRANT_WALL')).toHaveLength(1);
    });

    it('every gate row classifies to its own code through BOTH layers; the timeout and dismissal never collapse onto DEVICE_NOT_FOUND', () => {
      const expected: ReadonlyArray<readonly [keyof typeof rows, string]> = [
        ['GRANT_WALL', EXTENSION_NOT_ENABLED],
        ['ACTIVATION_ENABLE_TIMED_OUT', EXTENSION_NOT_ENABLED],
        ['ACTIVATION_RELOAD_REQUIRED', EXTENSION_NOT_ENABLED],
        ['ACTIVATION_DISMISSED', USER_CANCELLED],
        ['BRIDGE_UNAVAILABLE', DEVICE_NOT_FOUND],
      ];
      for (const [name, code] of expected) {
        const row = rows[name] as { domName: string; message: string; code: string };
        expect([name, row.code]).toEqual([name, code]);
        const err = new DOMException(row.message, row.domName);
        expect([name, coreCode(err)]).toEqual([name, code]);
        expect([name, presenterCodeIn(err, 'en')]).toEqual([name, code]);
      }
    });
  });
});
