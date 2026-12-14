import { installBannerHooks, clearBeacioStorage } from './__testsupport__/banner-fixture';
import { describe, it, expect } from 'vitest';
import { showInstallBanner, removeInstallBanner } from '../../src/detect/banner';

/**
 * REQ-SDK-11: the install sheet is themeable (tier-2 co-brand). For a co-branding
 * integrator (Acme Audio) the default beacio-accent, beacio-logo, "Set Up Bluetooth"
 * modal injected into THEIR site is the most visible objection to the free
 * integration. The prompt is already isolated in @beacio/detect, so the fix is
 * purely ADDITIVE (zero-consumer SDK): optional accentColor / brandLogoUrl
 * (URL-only, validated to forbid javascript: injection) / deviceName + copy
 * overrides flow through showBottomSheet (and showBarBanner). Plus two trust
 * surfaces the medical market needs: the privacy line ("Privacy: Bluetooth data
 * stays on your device") is surfaced VISIBLY (in place of the
 * collapsed <details>) and a "not affiliated with the device maker"
 * microcopy line is always present.
 *
 * These FAIL on the current tree: the option fields do not exist (TS compile
 * error) and the themed DOM / visible-privacy / no-affiliation nodes are absent.
 */
const DEFAULT_ACCENT = '#006edb';

// The beacio default icon is an inline <svg>; a themed prompt swaps it for an <img>.
const BEACIO_DEFAULT_BODY =
  'Follow the steps below to enable Bluetooth and return to {operator}.';

/** The themed sheet's root node, where --bc-accent / accent styling lives. */
function sheetEl(): HTMLElement {
  return document.getElementById('beacio-banner') as HTMLElement;
}

/** The text of `n`'s OWN text-node children (not its descendants'). */
function ownText(n: HTMLElement): string {
  return Array.from(n.childNodes)
    .filter((c) => c.nodeType === Node.TEXT_NODE)
    .map((c) => c.textContent || '')
    .join('');
}

/**
 * The sheet elements whose OWN text nodes contain `text` (or match it). textContent
 * would also match every ancestor, including the #beacio-overlay and #bc-s wrappers
 * that sit outside .bc-det, so this counts where the text is rendered, once per copy.
 */
function ownTextHolders(text: string | RegExp): Array<HTMLElement> {
  return Array.from(sheetEl().querySelectorAll<HTMLElement>('*')).filter((n) =>
    typeof text === 'string' ? ownText(n).includes(text) : text.test(ownText(n))
  );
}

/** `tag.class` of an element, for readable holder lists. */
function tagClass(n: HTMLElement): string {
  return `${n.tagName.toLowerCase()}.${n.className}`;
}

const PRIVACY_HEADING = 'Privacy: Bluetooth data stays on your device';

/**
 * The reassurance AC3 looks for. The absolute claims "no data collected"
 * and "never collected" are not accepted (crash reports are on by default).
 */
const REASSURANCE = /processed locally|stays on your/i;

const PRIVACY_BODY = 'beacio processes all Bluetooth data locally on your device.';

describe('REQ-SDK-11 themeable install prompt (tier-2 co-brand)', () => {
  installBannerHooks();



  it('AC1/AC2: applies the integrator accent + logo <img> + device-specific copy (no default beacio theme)', () => {
    showInstallBanner({
      mode: 'sheet',
      operatorName: 'ACME AUDIO',
      accentColor: '#c8102e',
      brandLogoUrl: 'https://app.example.com/logo-acme.svg',
      deviceName: 'ACME SPEAKER',
      body: 'Connect your ACME SPEAKER in Safari to control it from app.example.com.',
    });
    const el = sheetEl();
    expect(el).not.toBeNull();
    const html = el.innerHTML;

    // (1) THEME-APPLIED — the integrator accent is routed through a CSS variable so
    // every accent rule switches to var(--bc-accent); the default beacio accent is
    // gone from the sheet markup entirely.
    expect(html).toMatch(/--bc-accent:\s*#c8102e/i);
    expect(html.toLowerCase()).not.toContain(DEFAULT_ACCENT);

    // (2) the operator logo renders as an <img> whose src is the brandLogoUrl, and
    // the hard-coded beacio inline <svg> chrome icon is gone.
    const img = el.querySelector<HTMLImageElement>('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('https://app.example.com/logo-acme.svg');
    expect(el.querySelector('.bc-ic svg')).toBeNull();

    // (3) the device-specific / overridden copy is shown verbatim (esc preserved).
    expect(el.textContent || '').toContain('ACME SPEAKER');
    expect(el.textContent || '').toContain('Connect your ACME SPEAKER in Safari');
    // …and the default beacio body is NOT present (it was overridden).
    expect(el.textContent || '').not.toContain('install beacio, open the app once');
  });

  it('AC3: surfaces a VISIBLE privacy line (outside <details>) + a "not affiliated" microcopy line', () => {
    showInstallBanner({
      mode: 'sheet',
      operatorName: 'ACME AUDIO',
      accentColor: '#c8102e',
      deviceName: 'ACME SPEAKER',
    });
    const el = sheetEl();

    // A visible reassurance line that is NOT nested under the collapsed
    // <details class="bc-det"> (medical-market trust angle), found by its own text
    // nodes (see ownTextHolders; the control below checks the unthemed sheet).
    const visible = ownTextHolders(REASSURANCE).filter((n) => n.closest('.bc-det') === null);
    expect(visible.map(tagClass)).toEqual(['p.bc-privacy']);

    // A "not affiliated with the device maker" microcopy line (no-affiliation rule).
    expect(el.textContent || '').toMatch(/not affiliated|not made by|independent/i);
    // No App-Store-approved/cleared/audited language (feedback_no_app_store_status_claims).
    expect(el.textContent || '').not.toMatch(/approved|cleared|audited|reviewed by/i);
  });

  it('AC3 control: an unthemed sheet holds the reassurance only in the collapsed disclosure', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });

    const holders = ownTextHolders(REASSURANCE);
    expect(holders.map((n) => n.tagName.toLowerCase())).toEqual(['summary']);
    expect(holders[0].closest('.bc-det')).not.toBeNull();
  });

  it('a themed sheet shows the privacy heading and body exactly once, as the visible line', () => {
    showInstallBanner({
      mode: 'sheet',
      operatorName: 'ACME AUDIO',
      accentColor: '#c8102e',
      deviceName: 'ACME SPEAKER',
    });

    for (const text of [PRIVACY_HEADING, PRIVACY_BODY]) {
      const holders = ownTextHolders(text);
      expect(holders.map(tagClass)).toEqual(['p.bc-privacy']);
      expect(holders[0].closest('.bc-det')).toBeNull();
    }
  });

  it('control: an unthemed sheet shows the privacy heading and body once, in the collapsed disclosure', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });

    expect(ownTextHolders(PRIVACY_HEADING).map((n) => n.tagName.toLowerCase())).toEqual(['summary']);
    const body = ownTextHolders(PRIVACY_BODY);
    expect(body).toHaveLength(1);
    expect(body[0].closest('.bc-det')).not.toBeNull();
  });

  it('AC2 (injection guard): a non-http brandLogoUrl (javascript:/data:) renders NO <img> with that src', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'ftp://x/y.svg']) {
      showInstallBanner({
        mode: 'sheet',
        operatorName: 'ACME AUDIO',
        accentColor: '#c8102e',
        brandLogoUrl: bad,
      });
      const el = sheetEl();
      const imgs = Array.from(el.querySelectorAll<HTMLImageElement>('img'));
      // The dangerous URL is dropped — no <img> carries it as its src.
      expect(imgs.some((i) => (i.getAttribute('src') || '') === bad)).toBe(false);
      // Falling back to the default beacio icon (the inline <svg>) is acceptable.
      removeInstallBanner();
      document.body.innerHTML = '';
      clearBeacioStorage();
    }
  });

  it('REGRESSION: omitting theme props preserves the default beacio theme + EN copy unchanged', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const el = sheetEl();
    const html = el.innerHTML;

    // Default beacio accent still present; no integrator accent variable override.
    expect(html.toLowerCase()).toContain(DEFAULT_ACCENT);
    // The default beacio inline <svg> chrome icon is present and there is NO <img>.
    expect(el.querySelector('.bc-ic svg')).not.toBeNull();
    expect(el.querySelector('img')).toBeNull();
    // Copy is the EN pack (operator interpolated), not an override.
    expect(el.textContent || '').toContain(BEACIO_DEFAULT_BODY.replace('{operator}', 'X'));
  });
});
