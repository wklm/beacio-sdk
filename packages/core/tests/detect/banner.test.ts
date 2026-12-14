/**
 * Onboarding-copy + return-affordance guard for @beacio/core/detect's install banner.
 *
 * REQ-PRD-03: the irreducibly-manual iOS-26 step (enable the Safari extension +
 * grant per-origin "Allow on Every Website" access + the first-scan Bluetooth
 * prompt) is the weakest funnel point. The decisive, non-obvious GESTURE —
 * allow beacio on every website — was documented only in troubleshooting.md and
 * surfaced NOWHERE the user is when stuck. Since 2026-11-12 the
 * copy names the destination, Safari's extension settings, and no route, so it is
 * true on iPhone, iPad and Mac. This test pins that copy + the visible,
 * origin-correct return affordance + the once-only "ready" success toast +
 * per-state guidance INTO the bottom sheet so they cannot silently regress.
 *
 * jsdom; mirrors events.test.ts import style (`vitest`). Run via
 *   npm test -w packages/core -- --runInBand banner
 */
import { installBannerHooks, bannerText, RETURN_KEY, showForState, clearBeacioStorage } from './__testsupport__/banner-fixture';
import * as banner from '../../src/detect/banner';
import { showInstallBanner, removeInstallBanner } from '../../src/detect/banner';
import { describe, it, expect } from 'vitest';

// REQ-PRD-07 AC4: the install CTA must thread the operator identity + the originating
// return URL THROUGH the redirect into /setup, so the guided page stays branded and
// the "Return to <operator>" continuity survives. jsdom 26 makes window.location.href
// set/readback + window.location.assign un-observable (same constraint the AC3 test
// notes for window.location.reload), so the durable seam is a PURE, synchronous URL
// builder the click handler delegates to — asserted here without any navigation.
type BuildOnboardingUrl = (
  url: string,
  opts: { operatorName?: string; returnUrl?: string }
) => string;

const buildOnboardingUrl = (banner as unknown as { buildOnboardingUrl?: BuildOnboardingUrl })
  .buildOnboardingUrl;

describe('REQ-PRD-03 install banner authors the iOS-26 enable + grant copy', () => {
  installBannerHooks();



  it('AC1: names the per-origin grant by its destination (Safari\'s extension settings → every website)', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'Acme Audio' });
    const text = bannerText();

    // Since 2026-11-12 (the iPad P2 form): one sentence true on iPhone, iPad
    // and Mac names where the grant lives, Safari's extension settings, and what to choose
    // there, every website. It describes no route: the Page Menu ladder of U10
    // is an iPhone and iPad route, not a Mac one.
    expect(text).toContain("In Safari's extension settings, allow beacio on every website.");
    expect(text).not.toMatch(/Page Menu|address bar|\baA\b/);
    // The enable path (Settings) is named too — and it is the ONLY place enabling is taught,
    // so no state's sheet can tell an already-enabled user to go and switch the extension on.
    expect(text).toMatch(/Allow Extension|Safari Settings|Settings/);
  });

  it('AC3: the step summary reflects the real tapped sequence incl. website-access grant and the Bluetooth prompt', () => {
    showInstallBanner({ mode: 'sheet', operatorName: 'Acme Audio' });
    const text = bannerText();

    // Website-access grant step is present (the current 4-pill strip omits it).
    expect(text).toMatch(/allow website access|website access|Allow on Every Website/i);
    // The first-scan Bluetooth permission step is named with its 'why'.
    expect(text).toMatch(/allow Bluetooth|tap Allow/i);
  });

  it('AC4: renders a VISIBLE return affordance whose href derives from beacio_return (not a silent clipboard write)', () => {
    const origin = 'https://app.example.com/connect?session=abc';
    localStorage.setItem(
      RETURN_KEY,
      JSON.stringify({ url: origin, returnLink: origin, timestamp: Date.now() })
    );

    showInstallBanner({ mode: 'sheet', operatorName: 'Acme Audio' });

    const el = document.getElementById('beacio-banner')!;
    const returnLink = el.querySelector<HTMLAnchorElement>('a[href]');
    expect(returnLink).not.toBeNull();
    // The affordance targets the actual originating URL, not a bare generic label.
    expect(returnLink!.getAttribute('href')).toContain('app.example.com');
    expect((returnLink!.textContent || '').trim().length).toBeGreaterThan(0);
    expect(bannerText()).not.toMatch(/Return to beacio App/);
  });

  // REQ-PRD-07 AC4: the redirect into /setup must CARRY the operator identity and the
  // originating return URL as query params, so the guided setup page renders branded
  // ("Return to ACME AUDIO") instead of generic copy. Today redirectToOnboarding()
  // appends ONLY App Store ct/mt to apps.apple.com and NOTHING to the canonical
  // beacio.com/setup target, so the operator identity is dropped at the boundary.
  // This pins the param-threading at the pure URL-builder seam the click handler uses.
  it('AC4(REQ-PRD-07): the onboarding redirect URL carries operatorName + the return origin into /setup', () => {
    expect(typeof buildOnboardingUrl).toBe('function');

    const operatorName = 'Acme Audio';
    const returnUrl = 'https://app.example.com/connect?session=abc';
    const setupUrl = 'https://beacio.com/setup';

    const out = buildOnboardingUrl!(setupUrl, { operatorName, returnUrl });
    const parsed = new URL(out);

    // The guided /setup page receives the operator identity verbatim …
    expect(parsed.searchParams.get('operatorName')).toBe(operatorName);
    // … and the originating page so it can render a real "Return to <operator>" CTA.
    const carriedReturn =
      parsed.searchParams.get('return') ||
      parsed.searchParams.get('url') ||
      parsed.searchParams.get('from');
    expect(carriedReturn).toContain('app.example.com');
    // It still targets the canonical setup page (no host hijack).
    expect(parsed.hostname).toBe('beacio.com');
    expect(parsed.pathname).toBe('/setup');
  });

  // REQ-PRD-07 AC4 (regression guard): the App Store deep link carries no query at all —
  // no operatorName/return leak onto apps.apple.com, and no campaign token: the
  // API key that fed `ct` is gone, so a JS caller that still passes one changes nothing.
  it('AC4(REQ-PRD-07): the App Store redirect carries no query — no ct/mt, no operatorName/return', () => {
    expect(typeof buildOnboardingUrl).toBe('function');

    const legacy = {
      apiKey: 'acme-key',
      operatorName: 'Acme Audio',
      returnUrl: 'https://app.example.com/connect',
    };
    const out = buildOnboardingUrl!('https://apps.apple.com/app/id6761301368', legacy);
    const parsed = new URL(out);

    expect(parsed.hostname).toBe('apps.apple.com');
    expect(parsed.search).toBe('');
  });

  // REQ-SDK-12 AC4: the banner's App Store CTA must resolve to the id form
  // (apps.apple.com/app/id6761301368) so it survives the public App Store rename.
  // The threat is a caller (or a legacy default) supplying the NAME-slug form
  // `/app/<slug>/id6761301368`: if Apple's published slug differs from "beacio",
  // that path 404s / misleads. buildOnboardingUrl is the single CTA-construction
  // seam every click handler (#bc-install, #beacio-banner-install) delegates to,
  // so collapsing the slug HERE fixes it for the whole banner. The sibling REQ-PRD-07
  // case above only feeds an already-id-form URL, so the slug-stripping branch was
  // untested; this is the durable guard that no banner code path keeps a name slug.
  it('AC4(REQ-SDK-12): buildOnboardingUrl collapses a NAME-slug App Store URL to the id form (id6761301368, no slug)', () => {
    expect(typeof buildOnboardingUrl).toBe('function');

    // A caller-supplied name-slug deep link — the exact 404/mislead vector.
    const out = buildOnboardingUrl!('https://apps.apple.com/app/beacio/id6761301368', {});
    const parsed = new URL(out);

    expect(parsed.hostname).toBe('apps.apple.com');
    // The constructed CTA still reaches the canonical app id …
    expect(out).toContain('id6761301368');
    // … but the `/app/<slug>/id…` name segment is stripped to the id form, so a
    // diverging Apple slug can never 404 the install CTA.
    expect(parsed.pathname).toBe('/app/id6761301368');
    expect(out).not.toMatch(/\/app\/[^/]+\/id/);
    // No campaign token rides on the collapsed URL.
    expect(parsed.search).toBe('');
  });

  it('AC5: shows a once-only "beacio is ready -- tap Connect" success toast on the active transition', () => {
    // First active load: toast renders.
    const first = showForState('active');
    expect(first).not.toBeNull();
    expect(bannerText()).toMatch(/ready/i);
    expect(bannerText()).toMatch(/Connect/);

    removeInstallBanner();
    document.body.innerHTML = '';

    // Second active load (returning user): no toast, fast path.
    const second = showForState('active');
    expect(second).toBeNull();
    expect(bannerText()).not.toMatch(/ready/i);
  });

  it('AC6: renders DISTINCT guidance for installed-inactive vs per-site-denied vs ready', () => {
    showForState('installed-inactive');
    const inactive = bannerText();
    removeInstallBanner();
    document.body.innerHTML = '';
    clearBeacioStorage();

    showForState('denied');
    const denied = bannerText();
    removeInstallBanner();
    document.body.innerHTML = '';
    clearBeacioStorage();

    // installed-inactive -> guide to enabling the extension in Settings.
    expect(inactive).toMatch(/Allow Extension|Safari Settings|enable/i);
    // per-site-denied -> guide to the every-website grant specifically.
    expect(denied).toMatch(/allow it on every website/i);
    // U10: the denied sheet renders states.denied.body AND steps[3].why, so the two
    // must name the SAME destination — and since "denied" means the extension is already ON,
    // nothing in it may tell the user to switch it on (that also made step 3 duplicate step 2's job).
    expect(denied).toContain("In Safari's extension settings, allow beacio on every website.");
    expect(denied).not.toMatch(/turn on|switch beacio on|Allow Extension/i);
    // The two states do not render identical copy.
    expect(inactive).not.toBe(denied);
  });

  // AC2 (CTA destination): the install CTA exists ONLY in the not-installed state
  // and routes to the canonical /setup flow; the half-onboarded states
  // (installed-inactive / denied) must NOT render an install button and must NOT
  // link anywhere on apps.apple.com — the exact "sent back to the App Store"
  // regression the rationale warns about. The pre-fix sheet showed #bc-install in
  // EVERY state, so this pins the state-aware CTA so it cannot silently return.
  it('AC2: install CTA -> /setup only on not-installed; no App Store CTA on installed-inactive/denied', () => {
    // not-installed: the install CTA is present and reaches the canonical setup URL
    // (the click handler navigates to the resolved onboarding URL, default SETUP_URL).
    showForState('not-installed');
    let el = document.getElementById('beacio-banner')!;
    expect(el.querySelector('#bc-install')).not.toBeNull();
    // The "how setup works" / "still stuck" affordances point at the /setup guide,
    // never a bare App Store search.
    const setupHrefs = Array.from(el.querySelectorAll<HTMLAnchorElement>('a[href]')).map((a) =>
      a.getAttribute('href')
    );
    expect(setupHrefs.some((h) => /beacio\.com\/setup/.test(h || ''))).toBe(true);
    removeInstallBanner();
    document.body.innerHTML = '';
    clearBeacioStorage();

    // installed-inactive + denied: NO install button, and nothing links to the
    // App Store — these states deep-link to enable/grant guidance, not back to
    // the store (the rationale's permanent-drop-off failure mode).
    for (const state of ['installed-inactive', 'denied']) {
      showForState(state);
      el = document.getElementById('beacio-banner')!;
      expect(el.querySelector('#bc-install')).toBeNull();
      const appStoreLinks = Array.from(el.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(
        (a) => /apps\.apple\.com/.test(a.getAttribute('href') || '')
      );
      expect(appStoreLinks).toHaveLength(0);
      removeInstallBanner();
      document.body.innerHTML = '';
      clearBeacioStorage();
    }
  });
});
