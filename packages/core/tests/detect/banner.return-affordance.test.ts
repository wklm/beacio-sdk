import type { Mock } from 'vitest';
import { bannerText, clearBeacioStorage } from './__testsupport__/banner-fixture';
import { surfaceBehind, resolved } from './__testsupport__/banner-style-cascade';
import { contrast, AA_TEXT, hex } from './__testsupport__/banner-colour';
import { describe, vi, expect, beforeEach, afterEach, it } from 'vitest';
import { EN_STRINGS } from '../../src/detect/i18n';
import { DE_STRINGS } from '../../src/detect/i18n/de';
import { removeInstallBanner, showInstallBanner } from '../../src/detect/banner';

/**
 * U66: the "Return to <operator>" affordance keeps its pre-tap visibility
 * (REQ-PRD-03/07 AC4, a co-brand commitment), but
 *   (a) the sheet may claim "Link also copied" only after a copy has SUCCEEDED. Before
 *       any copy, with no clipboard, or when the write is refused (iOS Safari refuses a
 *       write made without a user gesture, which is how a sheet shown on page load
 *       writes), no copy claim is shown; and
 *   (b) the affordance is an accent-coloured text link whose label clears AA on the
 *       surface actually behind it. White on its own #34c759 fill measured 2.22:1.
 */
describe('return affordance: no unearned copy claim, AA label', () => {
  const OPERATOR = 'ACME AUDIO';
  const copyClaims = [EN_STRINGS, DE_STRINGS].map((s) => s.clipboardHint.replace('{operator}', OPERATOR));
  const flush = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

  function setClipboard(writeText: (text: string) => Promise<void>): Mock<(text: string) => Promise<void>> {
    const mock = vi.fn(writeText);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mock } });
    return mock;
  }

  /** A refused write, as iOS Safari refuses one made without a user gesture. */
  function refusedWrite(): Promise<void> {
    const refusal = Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError'));
    refusal.catch(() => {}); // observed here too, so an unobserved refusal cannot fail the run
    return refusal;
  }

  function expectNoCopyClaim(): void {
    const text = bannerText();
    for (const claim of copyClaims) {expect(text).not.toContain(claim);}
    expect(text).not.toMatch(/\bcopied\b|kopiert/i);
  }

  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
    clearBeacioStorage();
    delete (navigator as unknown as { clipboard?: unknown }).clipboard;
  });

  it.each([
    ['English, no clipboard', undefined, null],
    ['German, no clipboard', 'de', null],
    ['English, the write is refused', undefined, refusedWrite],
    ['German, the write is refused', 'de', refusedWrite],
  ] as const)('(a) %s: the sheet never claims the link was copied', async (_label, lang, writeText) => {
    if (writeText) {setClipboard(writeText);}
    showInstallBanner({ mode: 'sheet', operatorName: OPERATOR, accentColor: '#c8102e', lang });

    // The return link itself is still shown before any tap (AC4 timing is kept).
    expect(document.querySelector('#beacio-banner #bc-return')).not.toBeNull();
    expectNoCopyClaim();
    await flush();
    expectNoCopyClaim();
  });

  it('(a) control: the claim appears only once the write has resolved, never in the first render', async () => {
    const writeText = setClipboard(() => Promise.resolve());
    showInstallBanner({ mode: 'sheet', operatorName: OPERATOR });

    expect(document.querySelector('#beacio-banner #bc-return')).not.toBeNull();
    expectNoCopyClaim();
    expect(writeText).toHaveBeenCalledTimes(1);
    // The copy is the page address itself, which a paste into Safari reopens.
    // link.beacio.com/return is no universal link when pasted: the api worker 302s it
    // to /setup-verify and drops `url`, so the "paste it into Safari" hint would lie.
    expect(writeText.mock.calls[0][0]).toBe(window.location.href);

    await flush();
    expect(bannerText()).toContain(copyClaims[0]);
  });

  it.each([
    ['light, unthemed', 'light', {}, '#006edb'],
    ['dark, unthemed', 'dark', {}, '#0a84ff'],
    ['light, ACME AUDIO accent', 'light', { accentColor: '#c8102e', lang: 'de' }, '#c8102e'],
    // In dark the integrator accent is mixed with 60% white (e.g. #c8102e -> #e99fab).
    ['dark, ACME AUDIO accent', 'dark', { accentColor: '#c8102e', lang: 'de' }, '#e99fab'],
  ] as const)('(b) %s: the return label is the accent colour on the sheet surface and clears AA', (_label, scheme, theme, accent) => {
    showInstallBanner({ mode: 'sheet', operatorName: OPERATOR, ...theme });
    const link = document.querySelector('#beacio-banner #bc-return')!;
    expect(link).not.toBeNull();

    const surface = surfaceBehind(link, scheme);
    const label = resolved(link, 'color', scheme);
    expect(contrast(label, surface.colour)).toBeGreaterThanOrEqual(AA_TEXT);
    // A text link on the sheet itself, not a label on a fill of its own.
    expect(surface.node.id).toBe('bc-s');
    expect(hex(label)).toBe(accent);
  });

  // Once the write has resolved, "Link also copied" is copy the user must read, so
  // its label clears AA on the sheet behind it (#8e8e93 on #fff measured 3.26:1). Dark
  // (#98989f on #1c1c1e) already clears AA; it is the control that the light fix stays light.
  it.each([
    ['light, unthemed', 'light', {}],
    ['light, ACME AUDIO accent', 'light', { accentColor: '#c8102e', lang: 'de' }],
    ['dark, unthemed', 'dark', {}],
  ] as const)('(c) %s: the "Link also copied" hint clears AA on the sheet surface', async (_label, scheme, theme) => {
    setClipboard(() => Promise.resolve());
    showInstallBanner({ mode: 'sheet', operatorName: OPERATOR, ...theme });
    await flush();
    const hint = document.querySelector('#beacio-banner #bc-cb')!;
    expect(copyClaims).toContain(hint.textContent);

    const surface = surfaceBehind(hint, scheme);
    expect(surface.node.id).toBe('bc-s');
    expect(contrast(resolved(hint, 'color', scheme), surface.colour)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  // The home-screen-web-app address caption shares the .bc-cb rule, so it too clears AA.
  it.each(['light', 'dark'] as const)('(c) %s: the home-screen-web-app address caption clears AA', (scheme) => {
    showInstallBanner({ mode: 'sheet', operatorName: OPERATOR, state: 'home-screen-web-app' });
    const caption = document.querySelector('#beacio-banner #bc-open-safari-fallback')!;
    expect(caption).not.toBeNull();

    const surface = surfaceBehind(caption, scheme);
    expect(surface.node.id).toBe('bc-s');
    expect(contrast(resolved(caption, 'color', scheme), surface.colour)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});
