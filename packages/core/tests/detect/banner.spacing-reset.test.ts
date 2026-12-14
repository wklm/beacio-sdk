import { styleRules, specificity, sheetRules, cascaded } from './__testsupport__/banner-style-cascade';
import type { Scheme } from './__testsupport__/banner-style-cascade';
import { clearBeacioStorage } from './__testsupport__/banner-fixture';
import { describe, beforeEach, afterEach, it, expect } from 'vitest';
import { removeInstallBanner, showInstallBanner } from '../../src/detect/banner';

/**
 * The sheet's reset (`* { margin:0; padding:0 }` scoped to the sheet) must not
 * outrank the sheet's own class rules. Scoped as `#bc-s *` it ranked (1,0,0) and beat
 * every class rule (0,1,0): the install button, the step bullets' indent, reload and
 * dismiss all lost their spacing, and the return / "still stuck" links were bare text
 * (~18 / 15 px, under the 24 px target of WCAG 2.5.8). The sheet lives in the host
 * page's light DOM, so the reset must still beat the host's element selectors.
 *
 * Every expected value is read from the class rule itself, and the cascade is resolved
 * across every sheet in the document (host page first, then the banner), shorthands
 * expanded, because jsdom's getComputedStyle ignores specificity.
 */
type Box = 'padding' | 'margin';

type Side = 'top' | 'right' | 'bottom' | 'left';

/** One side of `box` declared in `style`: its longhand, else the 1-4 value shorthand. */
function declaredSide(style: CSSStyleDeclaration, box: Box, side: Side): string {
  const longhand = style.getPropertyValue(`${box}-${side}`);
  if (longhand) {return longhand.trim();}
  const shorthand = style.getPropertyValue(box).trim();
  if (!shorthand) {return '';}
  const [top, right = top, bottom = top, left = right] = shorthand.split(/\s+/);
  return { top, right, bottom, left }[side];
}

/** The cascaded `box`-`side` of `el` over every document sheet: specificity, then source order. */
function boxSide(el: Element, box: Box, side: Side, scheme: Scheme): string {
  let best: { rank: number; order: number; value: string } | undefined;
  for (const d of styleRules(Array.from(document.styleSheets), scheme)) {
    const value = declaredSide(d.style, box, side);
    if (!value || !el.matches(d.selector)) {continue;}
    const rank = specificity(d.selector);
    if (!best || rank > best.rank || (rank === best.rank && d.order > best.order)) {
      best = { rank, order: d.order, value };
    }
  }
  if (!best) {throw new Error(`no ${box}-${side} declared for ${el.tagName}#${el.id}.${el.className}`);}
  return best.value;
}

/** The value the banner's own `selector` rule declares for `box`-`side`. */
function ruleSide(selector: string, box: Box, side: Side, scheme: Scheme): string {
  const rule = sheetRules(scheme).find((d) => d.selector === selector && declaredSide(d.style, box, side));
  if (!rule) {throw new Error(`the banner declares no ${box}-${side} on ${selector}`);}
  return declaredSide(rule.style, box, side);
}

describe('the sheet reset lets the sheet class rules set their spacing', () => {
  const BRAND_THEME = { accentColor: '#c8102e', deviceName: 'ACME SPEAKER', lang: 'de' } as const;
  const MIN_TARGET_PX = 24;

  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
    document.head.querySelectorAll('style[data-host]').forEach((s) => s.remove());
    clearBeacioStorage();
  });

  const cases = [
    ['light, unthemed', 'light', {}],
    ['dark, unthemed', 'dark', {}],
    ['light, ACME AUDIO theme', 'light', BRAND_THEME],
    ['dark, ACME AUDIO theme', 'dark', BRAND_THEME],
  ] as const;

  it.each(cases)('(%s) each control gets the spacing its class rule declares', (_label, scheme, theme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'ACME AUDIO', ...theme });
    const q = (selector: string) => {
      const el = document.querySelector(`#beacio-banner ${selector}`);
      expect(el).not.toBeNull();
      return el!;
    };
    const checks: Array<[Element, string, Box, Array<Side>]> = [
      [q('#bc-install'), '.bc-btn', 'padding', ['top', 'right', 'bottom', 'left']],
      [q('.bc-step'), '.bc-step', 'padding', ['bottom', 'left']],
      [q('#bc-reload'), '.bc-reload', 'padding', ['top', 'right', 'bottom', 'left']],
      [q('#bc-reload'), '.bc-reload', 'margin', ['top']],
      [q('#bc-dismiss'), '.bc-dis', 'padding', ['top', 'bottom']],
      [q('.bc-h'), '.bc-h', 'margin', ['bottom']],
    ];
    for (const [el, rule, box, sides] of checks) {
      for (const side of sides) {
        const declared = ruleSide(rule, box, side, scheme);
        // The rule really declares a spacing, so a reset that wins cannot pass as equal.
        expect(Number.parseFloat(declared)).toBeGreaterThan(0);
        expect([`${el.id || el.className} ${box}-${side}`, boxSide(el, box, side, scheme)]).toEqual([
          `${el.id || el.className} ${box}-${side}`,
          declared,
        ]);
      }
    }
  });

  it.each(cases)('(%s) the return and "still stuck" links are at least 24 px tall', (_label, scheme, theme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'ACME AUDIO', ...theme });
    for (const id of ['bc-return', 'bc-stuck']) {
      const link = document.getElementById(id)!;
      expect(link).not.toBeNull();
      // A line of text is at least its font size tall, so this is a lower bound on the target.
      const fontSize = Number.parseFloat(cascaded(link, ['font-size'], scheme)!);
      const height =
        fontSize + Number.parseFloat(boxSide(link, 'padding', 'top', scheme)) + Number.parseFloat(boxSide(link, 'padding', 'bottom', scheme));
      expect([id, height >= MIN_TARGET_PX, height]).toEqual([id, true, height]);
    }
  });

  it.each(cases)('(%s) control: the reset still zeroes spacing no class sets', (_label, scheme, theme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'ACME AUDIO', ...theme });
    const label = document.querySelector('#beacio-banner .bc-step-l')!;
    expect(Number.parseFloat(boxSide(label, 'margin', 'top', scheme))).toBe(0);
    expect(Number.parseFloat(boxSide(label, 'padding', 'left', scheme))).toBe(0);
  });

  it.each(cases)('(%s) control: host-page element rules do not reach into the sheet', (_label, scheme, theme) => {
    // The sheet is in the host's light DOM; an integrator page's own element styles must not leak in.
    const host = document.createElement('style');
    host.setAttribute('data-host', '');
    host.textContent = 'p{margin:0 0 16px}button{margin:4px}a{padding:3px}';
    document.head.append(host);
    showInstallBanner({ mode: 'sheet', operatorName: 'ACME AUDIO', ...theme });

    expect(Number.parseFloat(boxSide(document.getElementById('bc-cb')!, 'margin', 'bottom', scheme))).toBe(0);
    expect(Number.parseFloat(boxSide(document.getElementById('bc-install')!, 'margin', 'top', scheme))).toBe(0);
    expect(Number.parseFloat(boxSide(document.getElementById('bc-stuck')!, 'padding', 'left', scheme))).toBe(0);
  });
});
