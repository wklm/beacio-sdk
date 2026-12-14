import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { presentError } from '../../src/detect/error-presenter';
import { removeInstallBanner, showInstallBanner } from '../../src/detect/banner';
import { BeacioError, cardEl, removeCard } from './__testsupport__/error-presenter-fixture';
import { parseRgba } from './__testsupport__/banner-colour';
import { declarations, insetTint } from './__testsupport__/banner-style-cascade';

/**
 * The retry button's white label must clear WCAG AA (4.5:1, normal-size
 * text) on its fill. The old hard-coded #007aff measured 4.02:1. Both colours are
 * read from the rendered card's <style> (light and prefers-color-scheme:dark
 * cascades; the pressed state is the nested pressed suite) and measured with the
 * WCAG 2.x luminance formula. The fill must also be the install banner's unthemed
 * accent, so the two surfaces cannot drift apart again.
 */
describe('retry button meets WCAG AA', () => {
  const AA_TEXT = 4.5;
  type Scheme = 'light' | 'dark';

  function rgb(value: string): Array<number> {
    const v = value.trim().toLowerCase();
    if (v === 'white') {return [255, 255, 255];}
    const hex = /^#[0-9a-f]{3}$/.test(v) ? v.replaceAll(/[0-9a-f]/g, '$&$&') : v;
    if (/^#[0-9a-f]{6}$/.test(hex)) {return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));}
    const m = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(v);
    if (m) {return m.slice(1, 4).map(Number);}
    throw new Error(`unsupported colour value ${value}`);
  }

  function contrast(a: string, b: string): number {
    const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = ([r, g, b]: Array<number>) => 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
    const [hi, lo] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  function specificity(selector: string): number {
    const ids = (selector.match(/#[\w-]+/g) || []).length;
    const classes = (selector.match(/\.[\w-]+|:[\w-]+/g) || []).length;
    return ids * 100 + classes;
  }

  /** Winning declared value of `props` on `el` from `sheet` (dark media block only for 'dark'). */
  function declared(el: Element, sheet: CSSStyleSheet, props: Array<string>, scheme: Scheme): string {
    let best: { rank: number; order: number; value: string } | undefined;
    let order = 0;
    const visit = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        const media = (rule as CSSMediaRule).media;
        if (media) {
          if (scheme === 'dark' && /prefers-color-scheme\s*:\s*dark/.test(media.mediaText)) {visit((rule as CSSMediaRule).cssRules);}
          continue;
        }
        const r = rule as CSSStyleRule;
        if (!r.selectorText) {continue;}
        for (const selector of r.selectorText.split(',').map((s) => s.trim())) {
          order++;
          const value = props.map((p) => r.style.getPropertyValue(p)).find(Boolean);
          if (!value || !el.matches(selector)) {continue;}
          const rank = specificity(selector);
          if (!best || rank > best.rank || (rank === best.rank && order > best.order)) {best = { rank, order, value };}
        }
      }
    };
    visit(sheet.cssRules);
    if (!best) {throw new Error(`no ${props[0]} declared for .${(el as HTMLElement).className}`);}
    return best.value.trim();
  }

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    removeInstallBanner();
    removeCard();
    document.body.innerHTML = '';
  });

  function retryColours(scheme: Scheme): { fill: string; label: string } {
    presentError(new BeacioError('DEVICE_DISCONNECTED'));
    const btn = cardEl()!.querySelector('.bce-retry')!;
    expect(btn).not.toBeNull();
    const sheet = (cardEl()!.querySelector('style') as HTMLStyleElement).sheet!;
    const colours = {
      fill: declared(btn, sheet, ['background', 'background-color'], scheme),
      label: declared(btn, sheet, ['color'], scheme),
    };
    removeCard();
    return colours;
  }

  it.each<Scheme>(['light', 'dark'])('%s: the white retry label clears AA on its fill', (scheme) => {
    const { fill, label } = retryColours(scheme);
    expect(contrast(label, fill)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('the retry fill is the install banner default accent (no drifting copy)', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const install = document.getElementById('bc-install') as HTMLElement;
    const bannerSheet = (document.querySelector('#beacio-banner style') as HTMLStyleElement).sheet!;
    const accentDecl = declared(install, bannerSheet, ['background', 'background-color'], 'light');
    const accent = /^var\(\s*(--[\w-]+)\s*\)$/.test(accentDecl)
      ? declared(document.getElementById('bc-s')!, bannerSheet, [accentDecl.slice(4, -1).trim()], 'light')
      : accentDecl;
    removeInstallBanner();
    expect(rgb(retryColours('light').fill)).toEqual(rgb(accent));
  });

  /**
   * The pressed retry button must keep its white label at AA too. The old
   * `.bce-retry:active{opacity:.85}` faded the button into the card: 3.852:1 light,
   * 4.428:1 dark on the #006edb fill. The :active rules are painted in browser order
   * (background, then a full-cover inset box-shadow tint under the label, then
   * opacity over the card); any other pressed declaration fails, so it cannot pass
   * unmeasured.
   */
  describe('pressed retry button keeps its label at AA', () => {
    const over = ([r, g, b, a]: Array<number>, bottom: Array<number>) => [r, g, b].map((c, i) => c * a + bottom[i] * (1 - a));
    const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = ([r, g, b]: Array<number>) => 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
    /** WCAG 2.x contrast of unrounded channel triples. */
    const ratio = (a: Array<number>, b: Array<number>) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const differs = (a: Array<number>, b: Array<number>) => a.some((x, i) => Math.abs(x - b[i]) >= 1);

    function pressedRetry(scheme: Scheme, old?: string): { ratio: number; rest: number; feedback: boolean } {
      presentError(new BeacioError('DEVICE_DISCONNECTED'));
      const card = cardEl()!;
      const btn = card.querySelector('.bce-retry')!;
      const style = card.querySelector('style') as HTMLStyleElement;
      if (old !== undefined) {style.textContent = style.textContent.replace(/\.bce-retry:active\{[^}]*\}/, old);}
      const sheet = style.sheet!;
      const surface = rgb(declared(card, sheet, ['background', 'background-color'], scheme));
      const restFill = rgb(declared(btn, sheet, ['background', 'background-color'], scheme));
      const restLabel = rgb(declared(btn, sheet, ['color'], scheme));
      let [fill, label] = [restFill, restLabel];
      const decls = new Map<string, string>();
      const visit = (rules: CSSRuleList) => {
        for (const rule of Array.from(rules)) {
          const media = (rule as CSSMediaRule).media;
          if (media) {
            if (scheme === 'dark' && /prefers-color-scheme\s*:\s*dark/.test(media.mediaText)) {visit((rule as CSSMediaRule).cssRules);}
            continue;
          }
          const r = rule as CSSStyleRule;
          for (const selector of (r.selectorText ?? '').split(',').map((s) => s.trim())) {
            if (!/:active\b/.test(selector) || !btn.matches(selector.replaceAll(/:active\b/g, ''))) {continue;}
            for (const [prop, value] of declarations(r.style)) {decls.set(prop, value);}
          }
        }
      };
      visit(sheet.cssRules);
      removeCard();
      expect(decls.size).toBeGreaterThan(0);
      for (const prop of decls.keys()) {
        if (!/^(background(-color)?|box-shadow|opacity)$/.test(prop)) {
          throw new Error(`pressed model does not measure ${prop}: ${decls.get(prop)}`);
        }
      }
      const bg = decls.get('background') ?? decls.get('background-color');
      if (bg) {fill = rgb(bg);}
      const shadow = decls.get('box-shadow');
      if (shadow) {
        // A full-cover inset tint only: the spread must reach half the button height.
        // jsdom has no layout, so require 64 px at the button's 15px font (one line is
        // 9+9 px padding + ~18 px; 64 px covers a button up to 128 px tall).
        const tint = insetTint(shadow);
        if (!tint) {throw new Error(`pressed model does not measure box-shadow: ${shadow}`);}
        if (tint.spread * (tint.unit === 'em' ? 15 : 1) < 64) {throw new Error(`inset tint may not cover the label: ${shadow}`);}
        fill = over(parseRgba(tint.colour), fill);
      }
      const opacity = decls.get('opacity');
      if (opacity) {[label, fill] = [label, fill].map((c) => over([...c, Number(opacity)], surface));}
      return { ratio: ratio(label, fill), rest: ratio(restLabel, restFill), feedback: differs(fill, restFill) || differs(label, restLabel) };
    }

    it.each<Scheme>(['light', 'dark'])('%s: the pressed retry gives feedback and never drops below AA or its resting contrast', (scheme) => {
      const p = pressedRetry(scheme);
      expect(p.feedback).toBe(true);
      expect(p.ratio).toBeGreaterThanOrEqual(AA_TEXT);
      expect(p.ratio).toBeGreaterThanOrEqual(p.rest - 1e-9);
    });

    it.each([
      ['light', 3.852],
      ['dark', 4.428],
    ] as const)('model control (%s): the old opacity:.85 rule measures %s:1, below AA', (scheme, want) => {
      const p = pressedRetry(scheme, '.bce-retry:active{opacity:.85}');
      expect(p.ratio).toBeCloseTo(want, 3);
      expect(p.ratio).toBeLessThan(AA_TEXT);
    });
  });
});
