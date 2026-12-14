import { installBannerHooks } from './__testsupport__/banner-fixture';
import { surfaceBehind, resolved } from './__testsupport__/banner-style-cascade';
import { contrast, AA_TEXT, hex } from './__testsupport__/banner-colour';
import { describe, it, expect } from 'vitest';
import { showInstallBanner } from '../../src/detect/banner';

/**
 * The once-only ready toast (REQ-PRD-03 AC5) is white 15px/600 text on its own
 * opaque fill, so it needs 4.5:1. White on the old #34c759 measured 2.22:1. The toast's
 * style has no dark block, so light and dark paint the same pair; dark is the control
 * that no dark rule reintroduces the pale green.
 */
describe('ready toast: white text clears AA on its fill', () => {
  installBannerHooks();



  it.each([
    ['light', '.bc-toast-tx'],
    ['light', '#bc-toast-x'],
    ['dark', '.bc-toast-tx'],
    ['dark', '#bc-toast-x'],
  ] as const)('(%s) %s clears AA on the toast fill', (scheme, selector) => {
    showInstallBanner({ state: 'active', operatorName: 'X' });
    const el = document.querySelector(`#beacio-banner ${selector}`)!;
    expect(el).not.toBeNull();

    const surface = surfaceBehind(el, scheme);
    expect(surface.node.id).toBe('bc-toast');
    expect(contrast(resolved(el, 'color', scheme), surface.colour)).toBeGreaterThanOrEqual(AA_TEXT);
    // Keeps the success meaning: the repo's own AA text green (--demo-live-green).
    expect(hex(surface.colour)).toBe('#14793a');
  });
});
