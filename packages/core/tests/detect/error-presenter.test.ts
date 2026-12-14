
import { BeacioError, CARD_ID, cardEl, removeCard } from './__testsupport__/error-presenter-fixture';
/**
 * REQ-SDK-05: @beacio/detect#presentError — the drop-in, framework-free branded
 * error card a vanilla-JS integrator routes its generateErrorMsg() + connect-catch alerts through.
 *
 * The polished branded surface already exists (banner.ts) but is stranded behind
 * the @beacio/core API; an integrating app uses raw navigator.bluetooth across 202 call sites and
 * will not rewrite them. presentError converts the worst surface — a blocking,
 * stack-leaking window.alert() — into a non-blocking, dismissible, branded,
 * recovery-oriented card with ~1-line edits.
 *
 * This test holds the REQ-SDK-05 acceptance criteria so the presenter cannot
 * silently regress: a card (NOT alert), per-code human copy, no stack/no
 * competitor names, retry affordance for retriable codes, raw DOMException/string
 * normalisation, identical-error debounce, and the i18n copy-override seam.
 *
 * jsdom; mirrors banner.test.ts / events.test.ts import style (`vitest`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presentError } from '../../src/detect/error-presenter';
import type { PresentErrorOptions } from '../../src/detect/error-presenter';
// The REAL union + retriable set (src/error-taxonomy.ts) — this file used to
// re-declare both "because @beacio/core is an optional peer of @beacio/detect".
// That package never existed; `./detect` is a subpath of core. A local copy could
// only drift, so the test now asserts against the shipped tables themselves.
import { RETRIABLE_CODES } from '../../src/error-taxonomy';
import type { BeacioErrorCode } from '../../src/error-taxonomy';
// The shipped copy packs are typed `Record<BeacioErrorCode, string>` over that one
// union, so their keys ARE the union at runtime — the same derivation the sibling
// parity test uses (`error-presenter-core-parity.test.ts`). Restating the code list
// here would re-introduce exactly the hand-copied twin this file's header says was
// collapsed.
import { EN_STRINGS } from '../../src/detect/i18n';
import { ACTIVATION_RELOAD_REQUIRED, GRANT_WALL, beacioDomException } from '../../src/error-conditions';
import { BeacioError as CoreError } from '../../src/errors';


/**
 * Every code presentError must map to non-empty, stack-free human copy — DERIVED
 * from the shipped copy pack rather than restated, so a code added to
 * `BeacioErrorCode` cannot be silently skipped by this file.
 */
const ALL_CODES = Object.keys(EN_STRINGS.error.titles) as Array<BeacioErrorCode>;

/**
 * The retriable/non-retriable partition comes from the ONE `RETRIABLE_CODES` set
 * the presenter itself reads, so the two can never disagree. What the assertions
 * below still buy is behavioural: that a retry affordance is actually RENDERED for
 * one side and actually ABSENT for the other.
 */
const RETRIABLE: Array<BeacioErrorCode> = ALL_CODES.filter((c) => RETRIABLE_CODES.has(c));

const NON_RETRIABLE: Array<BeacioErrorCode> = ALL_CODES.filter((c) => !RETRIABLE_CODES.has(c));

/** Tokens that betray a leaked stack trace in the rendered card. */
const STACK_TOKENS = [
  '\n    at ',
  '.ts:',
  '.js:',
  'webkit',
  'WebKit',
  'http://',
  // Migrated from error-presenter-core-parity.test.ts when its content loop was
  // reduced to a per-code round-trip: the bare scheme is the STRONGER guard (the
  // shipped packs contain no URL at all), so no leaked native URL can pass.
  'https://',
  'eval (',
];

function cardText(): string {
  const el = cardEl();
  return (el?.textContent || '').replaceAll(/\s+/g, ' ');
}

describe('REQ-SDK-05 presentError renders a branded, non-blocking error card', () => {
  let alertSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    document.body.innerHTML = '';
    // The whole point of the issue: NEVER window.alert. Spy so every test can
    // assert the blocking dialog is not used.
    alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    removeCard();
    document.body.innerHTML = '';
    alertSpy.mockRestore();
    vi.useRealTimers();
  });

  it('shows German reload recovery for a late-document activation error', () => {
    const card = presentError(beacioDomException(ACTIVATION_RELOAD_REQUIRED), { lang: 'de' });
    expect(card?.textContent).toContain('Seite neu laden');
    expect(card?.textContent).toContain('Lade diese Seite neu und versuche es erneut.');
  });

  it.each([
    ['en', 'Reload this page', 'Reload this page and try again.'],
    ['de', 'Seite neu laden', 'Lade diese Seite neu und versuche es erneut.'],
  ])('preserves %s reload recovery after SDK error normalization', (lang, title, body) => {
    const error = CoreError.from(beacioDomException(ACTIVATION_RELOAD_REQUIRED));
    const card = presentError(error, { lang });
    expect(card?.dataset.beacioErrorCode).toBe('EXTENSION_NOT_ENABLED');
    expect(card?.textContent).toContain(title);
    expect(card?.textContent).toContain(body);
    expect(card?.textContent).not.toContain('not allowed on this site');
  });

  it('replaces site-permission advice with reload advice even within the coalescing window', () => {
    const grant = presentError(beacioDomException(GRANT_WALL), { lang: 'en' });
    expect(grant?.textContent).toContain('beacio is not allowed on this site yet.');
    const reload = presentError(beacioDomException(ACTIVATION_RELOAD_REQUIRED), { lang: 'en' });
    expect(reload).not.toBeNull();
    expect(reload?.textContent).toContain('Reload this page and try again.');
    expect(presentError(beacioDomException(ACTIVATION_RELOAD_REQUIRED), { lang: 'en' })).toBeNull();
  });

  it('preserves reload recovery for a structural error from another SDK realm', () => {
    const card = presentError({ code: 'EXTENSION_NOT_ENABLED', message: 'Reload this page and try again.' }, { lang: 'de' });
    expect(card?.textContent).toContain('Lade diese Seite neu und versuche es erneut.');
  });

  it('allows localized reload copy overrides without showing an operation retry', () => {
    const card = presentError(beacioDomException(ACTIVATION_RELOAD_REQUIRED), {
      lang: 'de',
      strings: { reloadRequired: { title: 'Neu öffnen', body: 'Bitte diese Seite neu laden.' } },
      onRetry: vi.fn(),
    });
    expect(card?.textContent).toContain('Neu öffnen');
    expect(card?.textContent).toContain('Bitte diese Seite neu laden.');
    expect(card?.textContent).not.toContain('Erneut versuchen');
  });

  // AC1: a non-blocking, dismissible, branded card — not window.alert — with an
  // id distinct from the install banner (#beacio-banner) so the two surfaces
  // never collide.
  it('AC1: renders a dismissible card into the DOM (not window.alert), id distinct from #beacio-banner', () => {
    const el = presentError(new BeacioError('DEVICE_DISCONNECTED'));

    expect(alertSpy).not.toHaveBeenCalled();
    expect(el).toBeTruthy();
    expect(cardEl()).not.toBeNull();
    expect(cardEl()!.id).toBe(CARD_ID);
    expect(cardEl()!.id).not.toBe('beacio-banner');

    // Dismissible: a control whose click removes the card.
    const dismiss = cardEl()!.querySelector<HTMLElement>(
      'button, [aria-label="Dismiss"], [aria-label="Close"]'
    );
    expect(dismiss).not.toBeNull();
    dismiss!.click();
    expect(cardEl()).toBeNull();
  });

  // AC6: each beacio error code maps to non-empty human copy, with NO stack text,
  // no literal 'undefined', and never the competitor name 'Bluefy'.
  it('AC6: every BeacioErrorCode maps to non-empty human copy with no stack/undefined/Bluefy', () => {
    for (const code of ALL_CODES) {
      removeCard();
      presentError(new BeacioError(code));
      const text = cardText();

      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toContain('undefined');
      expect(text).not.toMatch(/Bluefy/i);
      for (const tok of STACK_TOKENS) {
        expect(text).not.toContain(tok);
      }
    }
  });

  // AC1: retriable codes render a retry affordance; non-retriable codes do not.
  it('AC1: retriable codes render a retry affordance; non-retriable codes do not', () => {
    // Non-vacuity: both partitions are derived, so pin that neither collapsed to
    // empty (which would make the loop below assert nothing).
    expect(RETRIABLE.length).toBeGreaterThan(0);
    expect(NON_RETRIABLE.length).toBeGreaterThan(0);
    expect(RETRIABLE.length + NON_RETRIABLE.length).toBe(ALL_CODES.length);

    // One loop over BOTH partitions. The assertion carries `code` on both sides so
    // a failure NAMES the offending code instead of reporting "false !== true".
    for (const code of ALL_CODES) {
      removeCard();
      presentError(new BeacioError(code));
      const el = cardEl()!;
      const controls = Array.from(el.querySelectorAll<HTMLElement>('button, a'));
      const retry = controls.find((c) => /retry|try again|reconnect/i.test(c.textContent || ''));
      expect({ code, hasRetry: retry !== undefined }).toEqual({ code, hasRetry: RETRIABLE_CODES.has(code) });
    }
  });

  // AC1: the retry affordance invokes a caller-supplied onRetry handler (so an integrator
  // can re-run connect()), and dismisses the card.
  it('AC1: tapping retry invokes onRetry and dismisses the card', () => {
    const onRetry = vi.fn();
    presentError(new BeacioError('DEVICE_DISCONNECTED'), { onRetry });
    const el = cardEl()!;
    const retry = Array.from(el.querySelectorAll<HTMLElement>('button, a')).find((c) =>
      /retry|try again|reconnect/i.test(c.textContent || '')
    )!;
    expect(retry).toBeDefined();
    retry.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(cardEl()).toBeNull();
  });

  // AC1: a raw DOMException renders branded copy — NOT the raw .toString()
  // ("SecurityError: ...") and never a competitor name.
  it('AC1: a raw DOMException renders branded copy, not the raw .toString()', () => {
    const dom = new DOMException(
      'The Bluetooth operation could not be performed because Bluefy was required',
      'NetworkError'
    );
    presentError(dom);
    const text = cardText();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(text.length).toBeGreaterThan(0);
    // Branded body, not the verbatim DOMException string.
    expect(text).not.toMatch(/Bluefy/i);
    expect(text).not.toContain('NetworkError:');
  });

  // AC1: a bare string renders branded copy in a card (this is an integrating app's
  // generateErrorMsg(errMsg) path), not a window.alert of the raw string.
  it('AC1: a bare string message renders as a branded card, not window.alert', () => {
    presentError('Connection failed. Please move closer to the device.');
    expect(alertSpy).not.toHaveBeenCalled();
    const text = cardText();
    expect(text.length).toBeGreaterThan(0);
    expect(text).toContain('Connection failed');
  });

  // AC1/AC6: the bare-string path is an integrating app's generateErrorMsg(errMsg) ->
  // presentError(errMsg) chokepoint. The fork's real strings are built from the native
  // error (main.js historically appends `error.stack` and references the
  // competitor name), so a string handed to presentError can ITSELF carry a stack
  // frame, a native webkit:// URL, or "Bluefy". AC1 requires presentError to
  // "strip/omit any stack trace ... and never emit competitor names" for ANY input
  // — and the file's own contract promises the card NEVER leaks those. The branded
  // copy table protects the structured/DOMException paths, but a bare string was
  // rendered verbatim; these pin the bare-string sanitisation so the leak cannot
  // return on the very path an integrating app goes through.
  it('AC1/AC6: a bare string carrying a stack/native-URL is sanitised in the card (leading sentence kept)', () => {
    presentError(
      'GATT operation failed: the device disconnected.\n' +
        '    at BeacioDevice.read (webkit://internal/device.js:1018:23)\n' +
        '    at async onButtonClick (https://app.example.com/js/main.js:736:9)'
    );
    expect(alertSpy).not.toHaveBeenCalled();
    const text = cardText();
    // The human-meaningful first sentence survives (trailing punctuation is
    // trimmed, mirroring core's sanitizeNativeMessage)…
    expect(text).toContain('GATT operation failed: the device disconnected');
    // …but every stack/native-URL token is gone.
    for (const tok of STACK_TOKENS) {
      expect(text).not.toContain(tok);
    }
    expect(text).not.toContain('at BeacioDevice.read');
    expect(text).not.toContain('at async onButtonClick');
  });

  it('AC1/AC6: a bare string mentioning the competitor name never emits it in the card', () => {
    presentError('Bluetooth unavailable. Please use Bluefy or the Web BLE browser instead.');
    expect(alertSpy).not.toHaveBeenCalled();
    const text = cardText();
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/Bluefy/i);
    expect(text).not.toMatch(/web ble browser/i);
    // The non-competitor remainder of the caller's message is still shown.
    expect(text).toMatch(/Bluetooth unavailable/i);
  });

  it('AC1/AC6: a bare string that is ONLY a stack/competitor falls back to branded copy (never blank, never the leak)', () => {
    presentError('Bluefy\n    at eval (webkit://x:1:1)');
    const text = cardText();
    // Nothing meaningful survived sanitisation → branded generic copy, not a blank
    // card and not the leaked tokens.
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(/Bluefy/i);
    for (const tok of STACK_TOKENS) {
      expect(text).not.toContain(tok);
    }
  });

  // AC2: repeated identical errors within a short window are debounced/coalesced —
  // defends against an integrator app's 500ms backgrounding alert-storm.
  it('AC2: two identical errors fired within the debounce window produce a single card', () => {
    presentError(new BeacioError('DEVICE_DISCONNECTED'));
    presentError(new BeacioError('DEVICE_DISCONNECTED'));
    expect(document.querySelectorAll(`#${CARD_ID}`).length).toBe(1);
  });

  it('AC2: a burst of identical errors never stacks multiple cards (alert-storm suppression)', () => {
    for (let i = 0; i < 8; i += 1) {
      presentError(new BeacioError('GATT_OPERATION_FAILED'));
    }
    expect(document.querySelectorAll(`#${CARD_ID}`).length).toBeLessThanOrEqual(1);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  // AC1: caller-supplied operatorName + CTA/copy overrides (parity with
  // BannerOptions) appear in the card.
  it('AC1: honors operatorName and a CTA/copy override', () => {
    presentError(new BeacioError('DEVICE_DISCONNECTED'), {
      operatorName: 'ACME AUDIO',
      retryText: 'Reconnect now',
    });
    const text = cardText();
    expect(text).toContain('ACME AUDIO');
    expect(text).toContain('Reconnect now');
  });

  // AC1: caller-supplied `style` overrides (parity with BannerOptions, whose bar
  // banner applies options.style) must be merged onto the card container — not
  // accepted and silently dropped. Pins the style seam so an operator can theme
  // the card (e.g. brand background) without forking the package.
  it('AC1: a caller-supplied style override is applied to the card container', () => {
    presentError(new BeacioError('DEVICE_DISCONNECTED'), {
      style: { background: 'rgb(1, 2, 3)', 'border-radius': '4px' },
    });
    const el = cardEl()!;
    // The override lands on the card element's inline style (the visible surface),
    // taking precedence over the stylesheet default background.
    expect(el.style.background).toContain('rgb(1, 2, 3)');
    expect(el.style.borderRadius).toBe('4px');
  });

  // AC7/REQ-SDK-07: the dismiss control label is a user-visible string the override
  // object explicitly enumerates ("dismiss label"). It must be localizable via both
  // the dedicated dismissText option and strings.dismiss — and surface on the
  // rendered control (accessible name), not just be computed and discarded.
  it('AC7: the dismiss control label honors dismissText / strings.dismiss (localizable accessible name)', () => {
    // dismissText takes precedence.
    presentError(new BeacioError('USER_CANCELLED'), { dismissText: 'Verwerfen' });
    const dismiss = cardEl()!.querySelector<HTMLElement>('.bce-x, [aria-label]');
    expect(dismiss).not.toBeNull();
    expect(dismiss!.getAttribute('aria-label')).toBe('Verwerfen');
    removeCard();

    // strings.dismiss is honored when no dismissText is supplied.
    presentError(new BeacioError('USER_CANCELLED'), { strings: { dismiss: 'Schließen' } });
    const dismiss2 = cardEl()!.querySelector<HTMLElement>('.bce-x, [aria-label]');
    expect(dismiss2!.getAttribute('aria-label')).toBe('Schließen');
    removeCard();

    // No override → English default accessible name (no regression).
    presentError(new BeacioError('USER_CANCELLED'));
    const dismiss3 = cardEl()!.querySelector<HTMLElement>('.bce-x, [aria-label]');
    expect(dismiss3!.getAttribute('aria-label')).toBe('Dismiss');
  });

  // AC7: presentError accepts a copy/locale override object covering all
  // user-visible strings; supplying it replaces the visible copy, and omitting it
  // yields the English defaults (no regression).
  it('AC7: a copy/locale override replaces user-visible strings; omitting it yields English defaults', () => {
    // English default (no override): the disconnect card reads in English.
    presentError(new BeacioError('DEVICE_DISCONNECTED'));
    const def = cardText();
    expect(def).toMatch(/connect|disconnect|reconnect/i);
    removeCard();

    const strings: PresentErrorOptions['strings'] = {
      dismiss: 'Schließen',
      retry: 'Erneut verbinden',
      messages: { DEVICE_DISCONNECTED: 'Das Gerät wurde getrennt. Bitte erneut verbinden.' },
    };
    presentError(new BeacioError('DEVICE_DISCONNECTED'), { strings });
    const text = cardText();
    expect(text).toContain('Das Gerät wurde getrennt');
    expect(text).toContain('Erneut verbinden');
    // The overridden card no longer shows the English default body.
    expect(text).not.toBe(def);
  });
});
