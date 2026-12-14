import { installBannerHooks } from './__testsupport__/banner-fixture';
import { contrast, AA_TEXT } from './__testsupport__/banner-colour';
import { resolved, surfaceBehind } from './__testsupport__/banner-style-cascade';
import { describe, it, expect } from 'vitest';
import { showInstallBanner } from '../../src/detect/banner';

/**
 * The sheet's secondary text (the body, each step's "why", the disclosure
 * bodies, the visible co-brand privacy and no-affiliation lines, and both dismiss
 * buttons) is copy the user must read, so it clears AA on the sheet behind it.
 * #8e8e93 on #fff measured 3.26:1. Dark (#98989f on #1c1c1e) already clears AA; it is
 * the control that the light fix stays light. Each style must still read as secondary:
 * its contrast stays below the title's.
 */
describe('secondary sheet text clears AA on the sheet surface', () => {
  const BRAND_THEME = { accentColor: '#c8102e', lang: 'de' } as const;

  installBannerHooks();



  it.each(
    (['light', 'dark'] as const).flatMap((scheme) => [
      [scheme, 'unthemed', '.bc-bd', {}],
      [scheme, 'unthemed', '.bc-step-w', {}],
      [scheme, 'unthemed', '.bc-det p', {}],
      [scheme, 'unthemed', '#bc-dismiss', {}],
      [scheme, 'unthemed', '#bc-dont-show', {}],
      [scheme, 'ACME AUDIO', '#bc-privacy', BRAND_THEME],
      [scheme, 'ACME AUDIO', '#bc-noaff', BRAND_THEME],
    ] as const),
  )('(%s, %s) %s clears AA on the sheet and stays secondary to the title', (scheme, _label, selector, theme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X', ...theme });
    const nodes = Array.from(document.querySelectorAll(`#beacio-banner ${selector}`));
    expect(nodes.length).toBeGreaterThan(0);

    const title = document.querySelector('#beacio-banner .bc-tt')!;
    const primary = contrast(resolved(title, 'color', scheme), surfaceBehind(title, scheme).colour);
    for (const el of nodes) {
      const surface = surfaceBehind(el, scheme);
      expect(surface.node.id).toBe('bc-s');
      const secondary = contrast(resolved(el, 'color', scheme), surface.colour);
      expect(secondary).toBeGreaterThanOrEqual(AA_TEXT);
      expect(secondary).toBeLessThan(primary);
    }
  });
});
