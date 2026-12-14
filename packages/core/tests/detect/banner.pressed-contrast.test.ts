import { beforeEach, afterEach, expect, describe, it } from 'vitest';
import { showInstallBanner, removeInstallBanner } from '../../src/detect/banner';
import { clearBeacioStorage } from './__testsupport__/banner-fixture';
import { parseColour, parseRgba, contrastRgb, AA_TEXT } from './__testsupport__/banner-colour';
import { declarations, insetTint, sheetRules, styleRules, resolved, surfaceBehind } from './__testsupport__/banner-style-cascade';
import type { Scheme } from './__testsupport__/banner-style-cascade';

/**
 * Pressing the sheet's filled button must keep its label at WCAG AA. The old
 * `.bc-btn:active{opacity:.85}` faded white on #006edb into the sheet: 3.852:1 light,
 * 4.428:1 dark. The pressed look is read from the rendered `:active` rules and painted
 * in the browser's order: background, then an inset box-shadow over the fill (under the
 * label), then filter on fill and label, then opacity over the surface behind. Any other
 * declaration fails, so a new pressed style cannot pass unmeasured.
 */
interface Pressed {
  label: Array<number>;
  fill: Array<number>;
  rest: { label: Array<number>; fill: Array<number> };
  /** The pressed state looks different from the resting one. */
  feedback: boolean;
}

/** `top` (with alpha) source-over `bottom`. */
function sourceOver([r, g, b, a]: Array<number>, bottom: Array<number>): Array<number> {
  return [r, g, b].map((c, i) => c * a + bottom[i] * (1 - a));
}

function pressed(el: Element, scheme: Scheme, rules = sheetRules(scheme)): Pressed {
  const decls = new Map<string, string>();
  for (const d of rules) {
    if (!/:active\b/.test(d.selector) || !el.matches(d.selector.replaceAll(/:active\b/g, ''))) {continue;}
    for (const [prop, value] of declarations(d.style)) {
      decls.set(prop, value.replaceAll(/var\(\s*(--[\w-]+)\s*\)/g, (_, name: string) => resolved(el, name, scheme)));
    }
  }
  const surface = parseColour(surfaceBehind(el.parentElement!, scheme).colour);
  // An unfilled control (background:none, e.g. the outlined .bc-reload) shows the
  // surface behind it, so that is its resting fill. A pressed `color` sets the label.
  const unfilled = (v: string) => /^(none|transparent)$/i.test(v.trim());
  const ownFill = resolved(el, 'background', scheme);
  const rest = {
    label: parseColour(resolved(el, 'color', scheme)),
    fill: unfilled(ownFill) ? surface : parseColour(ownFill),
  };
  let { label, fill } = rest;
  let moved = false;
  for (const prop of decls.keys()) {
    if (!/^(background(-color)?|box-shadow|color|filter|opacity|transform|scale|translate)$/.test(prop)) {
      throw new Error(`pressed model does not measure ${prop}: ${decls.get(prop)}`);
    }
  }
  const bg = decls.get('background') ?? decls.get('background-color');
  if (bg) {fill = unfilled(bg) ? surface : parseColour(bg);}
  const colour = decls.get('color');
  if (colour) {label = parseColour(colour);}
  const shadow = decls.get('box-shadow');
  if (shadow) {
    // Only a full-cover inset tint: inset 0 0 0 <spread> <colour>. An inset spread
    // tints a ring that is <spread> deep, so it covers the label only once it reaches
    // half the button height. jsdom has no layout, so require 64 px: enough for a
    // button up to 128 px tall, ~5 wrapped lines (one .bc-btn line is 12+12 px padding
    // + ~19 px). An em spread is converted at the control's own declared font size
    // (.bc-btn 16px, .bc-reload 15px), not a fixed 16px. rem is rejected: it
    // follows the host page's root font size, which the sheet does not control.
    const tint = insetTint(shadow);
    if (!tint) {throw new Error(`pressed model does not measure box-shadow: ${shadow}`);}
    const fontPx = /^(\d+(?:\.\d+)?)px$/.exec(resolved(el, 'font-size', scheme).trim());
    if (!fontPx) {throw new Error(`pressed model needs a px font-size to measure an em spread: ${shadow}`);}
    const spreadPx = tint.spread * (tint.unit === 'em' ? Number(fontPx[1]) : 1);
    if (spreadPx < 64) {throw new Error(`inset tint spread ${tint.spread}${tint.unit} may not cover the label: ${shadow}`);}
    fill = sourceOver(parseRgba(tint.colour), fill);
  }
  const filter = decls.get('filter');
  if (filter) {
    const m = /^brightness\(\s*(\d*\.?\d+)(%?)\s*\)$/.exec(filter.trim());
    if (!m) {throw new Error(`pressed model does not measure filter: ${filter}`);}
    const k = Number(m[1]) / (m[2] ? 100 : 1);
    [label, fill] = [label, fill].map((c) => c.map((x) => Math.min(255, x * k)));
  }
  const opacity = decls.get('opacity');
  if (opacity) {
    const a = Number(opacity);
    [label, fill] = [label, fill].map((c) => sourceOver([...c, a], surface));
  }
  for (const prop of ['transform', 'scale', 'translate']) {
    if (decls.has(prop) && !/^none$/i.test(decls.get(prop)!)) {moved = true;}
  }
  const differs = (a: Array<number>, b: Array<number>) => a.some((x, i) => Math.abs(x - b[i]) >= 1);
  return { label, fill, rest, feedback: moved || differs(fill, rest.fill) || differs(label, rest.label) };
}

describe('pressed sheet button keeps its label at AA', () => {
  const SCHEMES: Array<Scheme> = ['light', 'dark'];

  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
    clearBeacioStorage();
  });

  it.each(SCHEMES)('unthemed (%s): the pressed install button gives feedback and its label clears AA', (scheme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const p = pressed(document.getElementById('bc-install')!, scheme);
    expect(p.feedback).toBe(true);
    expect(contrastRgb(p.label, p.fill)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(SCHEMES.flatMap((scheme) => ['#c8102e', '#006edb', '#34c759', '#001f5b', '#000000'].map((a) => [scheme, a])))(
    '%s, accentColor %s: pressing never lowers the button contrast',
    (scheme, accent) => {
      showInstallBanner({ mode: 'sheet', operatorName: 'X', accentColor: accent });
      const p = pressed(document.getElementById('bc-install')!, scheme as Scheme);
      // A darker tint has nothing to darken on pure black; every other accent visibly presses.
      expect(p.feedback).toBe(accent !== '#000000');
      expect(contrastRgb(p.label, p.fill)).toBeGreaterThanOrEqual(contrastRgb(p.rest.label, p.rest.fill) - 1e-9);
    },
  );

  it.each([
    ['light', 3.852],
    ['dark', 4.428],
  ] as const)('model control (%s): the old opacity:.85 rule measures %s:1, below AA', (scheme, ratio) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const old = document.createElement('style');
    old.textContent = '.bc-btn:active{opacity:.85}';
    document.head.append(old);
    try {
      const rules = [
        ...sheetRules(scheme).filter((d) => !/:active\b/.test(d.selector)),
        ...styleRules([old.sheet as CSSStyleSheet], scheme),
      ];
      const p = pressed(document.getElementById('bc-install')!, scheme, rules);
      expect(contrastRgb(p.label, p.fill)).toBeCloseTo(ratio, 3);
      expect(contrastRgb(p.label, p.fill)).toBeLessThan(AA_TEXT);
    } finally {
      old.remove();
    }
  });
});

/**
 * The sheet's outlined reload button (accent label, no fill) must keep its
 * label at WCAG AA while pressed. The old `.bc-reload:active{opacity:.7}` faded the
 * label into the sheet: 2.982:1 light, 2.914:1 dark (resting 4.937 / 4.665). The
 * The pressed model measures the pressed label against the fill it is painted on.
 */
describe('pressed reload button keeps its label at AA', () => {
  const SCHEMES: Array<Scheme> = ['light', 'dark'];

  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
    clearBeacioStorage();
  });

  it.each(SCHEMES)('unthemed (%s): the pressed reload button gives feedback and its label clears AA', (scheme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const p = pressed(document.getElementById('bc-reload')!, scheme);
    expect(p.feedback).toBe(true);
    expect(contrastRgb(p.label, p.fill)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(SCHEMES.flatMap((scheme) => ['#c8102e', '#006edb', '#34c759', '#001f5b', '#000000'].map((a) => [scheme, a])))(
    '%s, accentColor %s: pressing gives feedback and never lowers the reload contrast',
    (scheme, accent) => {
      showInstallBanner({ mode: 'sheet', operatorName: 'X', accentColor: accent });
      const p = pressed(document.getElementById('bc-reload')!, scheme as Scheme);
      expect(p.feedback).toBe(true);
      expect(contrastRgb(p.label, p.fill)).toBeGreaterThanOrEqual(contrastRgb(p.rest.label, p.rest.fill) - 1e-9);
    },
  );

  it.each([
    ['light', 2.982],
    ['dark', 2.914],
  ] as const)('model control (%s): the old opacity:.7 rule measures %s:1, below AA', (scheme, ratio) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const old = document.createElement('style');
    old.textContent = '.bc-reload:active{opacity:.7}';
    document.head.append(old);
    try {
      const rules = [
        ...sheetRules(scheme).filter((d) => !/:active\b/.test(d.selector)),
        ...styleRules([old.sheet as CSSStyleSheet], scheme),
      ];
      const p = pressed(document.getElementById('bc-reload')!, scheme, rules);
      expect(contrastRgb(p.label, p.fill)).toBeCloseTo(ratio, 3);
      expect(contrastRgb(p.label, p.fill)).toBeLessThan(AA_TEXT);
    } finally {
      old.remove();
    }
  });
});
