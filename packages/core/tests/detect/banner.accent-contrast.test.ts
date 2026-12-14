import { parseColour, contrast, AA_TEXT, hex } from './__testsupport__/banner-colour';
import { installBannerHooks } from './__testsupport__/banner-fixture';
import { resolved, surfaceBehind, cascaded } from './__testsupport__/banner-style-cascade';
import { expect, describe, it } from 'vitest';
import { showInstallBanner } from '../../src/detect/banner';

/** The dark-mode link tint, computed per channel from the accent: 40% accent + 60% white, rounded. */
function ownerTint(accent: string): string {
  return '#' + parseColour(accent).map((c) => Math.round(c * 0.4 + 255 * 0.6).toString(16).padStart(2, '0')).join('');
}

/**
 * The sheet's accent-coloured text links (decided 10-04: dark mode needs these on #0a84ff).
 * The "Return to <operator>" link is one of them, not a filled button.
 */
function accentLinks(): Array<Element> {
  const links = [
    document.querySelector('#beacio-banner .bc-det summary'),
    document.querySelector('#beacio-banner .bc-det a'),
    document.querySelector('#beacio-banner #bc-stuck'),
    document.querySelector('#beacio-banner #bc-return'),
  ];
  expect(links.every((l) => l !== null)).toBe(true);
  return links as Array<Element>;
}

describe('default accent meets WCAG AA (sheet + bar)', () => {
  installBannerHooks();



  it('sheet: the unthemed install button is #006edb and its text clears AA', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const btn = document.getElementById('bc-install') as HTMLElement;
    const fill = resolved(btn, 'background', 'light');
    const text = resolved(btn, 'color', 'light');
    expect(contrast(text, fill)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(hex(fill)).toBe('#006edb');
  });

  it('sheet (light): the unthemed accent links clear AA on the sheet background', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X' });
    const bg = resolved(document.getElementById('bc-s')!, 'background', 'light');
    for (const link of accentLinks()) {
      const colour = resolved(link, 'color', 'light');
      expect(contrast(colour, bg)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(hex(colour)).toBe('#006edb');
    }
  });

  it.each([
    ['no theme props', {}],
    ['a deviceName but no accentColor', { deviceName: 'ACME SPEAKER' }],
    // A JavaScript caller can pass null; it falls back to the default accent like undefined does.
    ['accentColor: null', { accentColor: null as unknown as string }],
  ])('sheet (dark), %s: the accent links move to #0a84ff and clear AA on the dark sheet', (_label, theme) => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X', ...theme });
    const bg = resolved(document.getElementById('bc-s')!, 'background', 'dark');
    expect(hex(bg)).toBe('#1c1c1e');
    // Resolver control: the existing dark .bc-reload rule is picked up (#0a84ff is its value).
    expect(hex(resolved(document.getElementById('bc-reload')!, 'color', 'dark'))).toBe('#0a84ff');
    for (const link of accentLinks()) {
      const colour = resolved(link, 'color', 'dark');
      expect(contrast(colour, bg)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(hex(colour)).toBe('#0a84ff');
    }
  });

  // Since 10-12: in dark, every accent-coloured text link of an integrator
  // sheet is the accent mixed with 60% white, color-mix(in srgb, <accent> 40%, #fff). Every
  // channel is then >= 153, so the links clear AA on #1c1c1e for ANY accent (a raw integrator red
  // #c8102e measured 2.89:1) and keep the integrator's hue. Light sheets keep the raw accent.
  it('sheet, explicit accentColor: light links keep the accent; dark links take the 40%-white tint', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'X', accentColor: '#c8102e' });
    for (const link of accentLinks()) {
      expect(hex(resolved(link, 'color', 'light'))).toBe('#c8102e');
    }
    expect(accentLinks().map((link) => hex(resolved(link, 'color', 'dark')))).toEqual(
      accentLinks().map(() => ownerTint('#c8102e')),
    );
  });

  it('resolver control: color-mix() in srgb is measured, not just parsed', () => {
    expect(hex('color-mix(in srgb, #c8102e 40%, #fff)')).toBe('#e99fab');
    expect(hex('color-mix(in srgb, #000 40%, white)')).toBe('#999999');
    expect(hex('color-mix(in srgb, rgb(0, 0, 255), #fff 60%)')).toBe('#9999ff');
  });

  it.each(['#c8102e', '#000000', '#001f5b', '#ff0000', '#00ff00', '#0000ff', '#ffff00'])(
    'sheet (dark), accentColor %s: every accent text link is the 40%%-white tint and clears AA on the dark sheet',
    (accent) => {
      showInstallBanner({ mode: 'sheet', operatorName: 'X', accentColor: accent });
      // Safari < 16.2 lacks color-mix(). With the accent inlined it drops the declaration at
      // parse time and keeps the raw accent; through var() the value would only fail at
      // computed-value time and the link would inherit the host page's text colour.
      const measure = (link: Element) => {
        const surface = surfaceBehind(link, 'dark');
        const label = resolved(link, 'color', 'dark');
        const declared = cascaded(link, ['color'], 'dark')!;
        return {
          surface: `${surface.node.id} ${hex(surface.colour)}`,
          colour: hex(label),
          clearsAA: contrast(label, surface.colour) >= AA_TEXT,
          colorMix: /^color-mix\(/.test(declared),
          noVar: !declared.includes('var('),
          light: hex(resolved(link, 'color', 'light')),
        };
      };
      const label = (link: Element) => link.id || `.bc-det ${link.tagName.toLowerCase()}`;
      const want = {
        surface: 'bc-s #1c1c1e',
        colour: ownerTint(accent),
        clearsAA: true,
        colorMix: true,
        noVar: true,
        light: accent,
      };
      expect(Object.fromEntries(accentLinks().map((link) => [label(link), measure(link)]))).toEqual(
        Object.fromEntries(accentLinks().map((link) => [label(link), want])),
      );
      // Control: only link text moves; the install button keeps white text on the raw accent fill.
      const btn = document.getElementById('bc-install')!;
      expect(hex(resolved(btn, 'background', 'dark'))).toBe(accent);
      expect(hex(resolved(btn, 'color', 'dark'))).toBe('#ffffff');
    },
  );

  it('bar: the unthemed install button is #006edb and its text clears AA', () => {
    showInstallBanner({ mode: 'banner', operatorName: 'X' });
    const btn = document.getElementById('beacio-banner-install') as HTMLElement;
    expect(btn).not.toBeNull();
    expect(contrast(btn.style.color, btn.style.backgroundColor)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(btn.style.backgroundColor).toBe('rgb(0, 110, 219)');
  });

  it('bar: an explicit accentColor still wins', () => {
    showInstallBanner({ mode: 'banner', operatorName: 'X', accentColor: '#c8102e' });
    const btn = document.getElementById('beacio-banner-install') as HTMLElement;
    expect(btn.style.backgroundColor).toBe('rgb(200, 16, 46)');
  });
});
