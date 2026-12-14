/**
 * the `home-screen-web-app` sheet on a NON-http(s) page (the
 * `buildOpenInSafariUrl` '' sentinel arm).
 *
 * @vitest-environment-options {"url": "about:blank"}
 *
 * Sibling of `home-screen-web-app.test.ts`, which pins the https arm (its
 * `@vitest-environment-options` pragma pins `https://beacio.com/try?demoDebug=1`,
 * and a pragma is per-FILE — hence a second file rather than a second describe).
 *
 * `buildOpenInSafariUrl` returns an EMPTY-STRING sentinel (the API rule: sentinels,
 * never undefined) for anything that is not http(s). `initBeacio` cannot reach this
 * inside a real Home Screen web app — those pages are always https — but the PUBLIC
 * `showInstallBanner({ state: 'home-screen-web-app' })` API can, on a `file:` /
 * `blob:` / `about:` page. An `<a href="">` is a SAME-DOCUMENT link, so rendering
 * the anchor anyway would make the sheet's ONLY primary action silently RELOAD the
 * page — on the one state whose entire purpose is to stop an install-again loop.
 *
 * The ruling this suite pins: on the sentinel the anchor is OMITTED and the always
 * visible address line is the entire recovery. It never degrades to a dead button.
 *
 * Native TypeScript checks these tests separately from Vitest.
 *
 * Run via:
 *   npm test -w packages/core -- home-screen-web-app-non-http
 */
import { afterEach, describe, expect, it } from 'vitest';
import { removeInstallBanner, showInstallBanner } from '../../src/detect/banner';
import { buildOpenInSafariUrl } from '../../src/detect/install-state';
import { EN_STRINGS } from '../../src/detect/i18n';

describe('home-screen-web-app sheet on a non-http(s) page', () => {
  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
  });

  it('control: the page URL really is the sentinel case', () => {
    // Guards the pragma itself — if jsdom ever stopped honouring it, the two
    // assertions below would pass vacuously against an http(s) page.
    expect(window.location.href).toBe('about:blank');
    expect(buildOpenInSafariUrl(window.location.href)).toBe('');
  });

  it('omits the CTA anchor entirely rather than rendering a dead href=""', () => {
    const banner = showInstallBanner({ mode: 'sheet', state: 'home-screen-web-app' });
    expect(banner).not.toBeNull();
    expect(document.getElementById('beacio-banner')?.dataset.beacioState).toBe(
      'home-screen-web-app'
    );

    // No anchor at all — not an anchor with an empty (same-document, reloading) href.
    expect(document.getElementById('bc-open-safari')).toBeNull();
    // And no OTHER element inherited the dead link either.
    expect(document.getElementById('beacio-banner')?.innerHTML).not.toContain('href=""');
  });

  it('still shows the copy/paste address line, which is the whole recovery here', () => {
    showInstallBanner({ mode: 'sheet', state: 'home-screen-web-app' });

    const fallback = document.getElementById('bc-open-safari-fallback');
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent).toContain(EN_STRINGS.openInSafariFallback);
    expect(fallback?.textContent).toContain('about:blank');
    // The install loop stays broken: no install CTA, no App Store link.
    expect(document.getElementById('bc-install')).toBeNull();
    expect(document.getElementById('beacio-banner')?.innerHTML).not.toContain('apps.apple.com');
  });
});
