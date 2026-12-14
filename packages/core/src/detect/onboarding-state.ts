// Moved verbatim out of detect/index.ts (pure-move split under the 20 KB staged-file cap).
// REQ-OPT-P2.4 (tier-3 headless): the id-form App Store URL + the pure return-link
// builder come from the shared zero-DOM install-state module (both are also part
// of the REQ-SDK-12 headless surface); SETUP_URL is core's canonical /setup page.
// buildOnboardingUrl (banner.ts) is imported LAZILY inside resolveOnboardingState —
// like initBeacio's own `await import('./banner')` — so a pure-headless consumer
// that only imports resolveOnboardingState never pulls the banner DOM code.
import { APP_STORE_URL, buildOpenInSafariUrl, buildReturnLink } from './install-state';
import { classifySafariPlatform, funnelServes, isOriginDenied, platformDeadEnd } from './route-probes';
import { SETUP_URL } from '../urls';

// ─── REQ-OPT-P2.4: the tier-3 HEADLESS onboarding funnel state ─────────────────
//
// initBeacio (above) welds the funnel classification to a banner render: every
// routing branch reports an event, dispatches a DOM CustomEvent, and calls
// maybeShowBanner. A tier-3 integrator draws its OWN install prompt
// and needs that classification with NONE of those side effects. resolveOnboarding-
// State is the pure, zero-DOM projection of initBeacio's routing OUTCOMES — one
// tagged-union variant per `return` — so the integrator renders its own card from the
// state instead of beacio chrome.

/**
 * Where a first-run owner is in the irreducibly-manual iOS-26 setup funnel, as
 * DATA an integrator renders itself. The union is CLOSED to exactly initBeacio's seven
 * routing outcomes (a discriminated union + exhaustive switch, not scattered
 * undefined checks):
 *  - 'unsupported'         → neither iOS Safari nor Mac Safari; Web Bluetooth via
 *                            beacio is unavailable.
 *  - 'home-screen-web-app' → running standalone from the Home Screen, where Safari
 *                            extensions never load; the fix is opening it in Safari.
 *  - 'not-installed'       → app not installed; `installUrl` is the id-form App Store link.
 *  - 'installed-inactive'  → installed but the Safari extension toggle is off; `setupUrl` guides.
 *  - 'denied'              → enabled, but per-origin access not granted on THIS site; `setupUrl` guides.
 *  - 'private-browsing'    → Private Browsing disables extensions; the fix is a normal tab.
 *  - 'ready'               → the polyfill is live and this origin is granted; nothing to prompt.
 *
 * Required fields, sentinels over optionals (the API rule): each variant
 * carries only the render-ready URLs its OWN prompt needs, all required — no `?`.
 * `returnLink` is the tappable "return to your page" affordance
 * (`https://link.beacio.com/return?url=…`) computed purely, with no side effect.
 * 'home-screen-web-app' carries no `returnLink`: the /setup round-trip does not
 * apply there (the recovery is Safari itself), so it carries the current `pageUrl`
 * — the copy/paste fallback — plus the `x-safari-` deep link built from it.
 *
 * Twin ruling: the DOM twin AGREES — the banner's footer splits on the same
 * question this union does. The /setup round-trip affordances (`#bc-return`, the
 * "link also copied" hint and `saveReturnContext()`'s clipboard write) render only
 * for the states whose recovery comes BACK to this page; the 'home-screen-web-app'
 * sheet suppresses all three, because its recovery LEAVES for Safari and it prints
 * the page address for the user to copy — a second, different URL (the return
 * link) beside that instruction would contradict it.
 * So "no `returnLink` in the data" and "no `#bc-return` in the DOM" are one ruling,
 * not a divergence. The other footer chrome (still-stuck / reload / dismiss) is
 * state-independent and unchanged.
 */
export type OnboardingState =
  | { kind: 'unsupported' }
  | { kind: 'home-screen-web-app'; pageUrl: string; openInSafariUrl: string }
  | { kind: 'not-installed'; installUrl: string; returnLink: string }
  | { kind: 'installed-inactive'; setupUrl: string; returnLink: string }
  | { kind: 'denied'; setupUrl: string; returnLink: string }
  | { kind: 'private-browsing'; returnLink: string }
  | { kind: 'ready' };

/**
 * The REQUIRED config for {@link resolveOnboardingState} — no optional args.
 * `operatorName` threads the operator identity onto the guided /setup deep link so it
 * can render "Return to <operator>". Pass an empty-string sentinel when it is not in play.
 */
export interface OnboardingConfig {
  operatorName: string;
}

/**
 * The guided /setup deep link carrying the operator identity + return origin, so
 * /setup renders the branded return CTA instead of generic copy. Built with
 * encodeURIComponent (not URLSearchParams) so the operator name round-trips in the
 * `%20` percent form the /setup page and the integrator's rendered link both expect.
 */
function buildSetupDeepLink(config: OnboardingConfig): string {
  const returnUrl = typeof window !== 'undefined' ? window.location.href : '';
  return `${SETUP_URL}?operatorName=${encodeURIComponent(config.operatorName)}&return=${encodeURIComponent(returnUrl)}`;
}

/**
 * Resolve the current tier-3 onboarding funnel position WITHOUT rendering any
 * beacio chrome. This is the headless projection of initBeacio's routing: the same
 * funnelServes early-return (iOS Safari, the Home Screen web app and Mac Safari),
 * the same active → (denied?) → ready split, and the same "standalone, then Private
 * Browsing, then a marker-suppressed denied" precedence for the non-active states —
 * but it returns the position as data for an integrator to render, dispatching NO
 * events and injecting NO DOM.
 */
export async function resolveOnboardingState(config: OnboardingConfig): Promise<OnboardingState> {
  const detect = await import('./detect');
  const platform = classifySafariPlatform(detect);
  if (!funnelServes(platform)) {return { kind: 'unsupported' };}

  const returnLink = buildReturnLink();
  const setupUrl = buildSetupDeepLink(config);
  const installState = await detect.getExtensionInstallState();

  if (installState === 'active') {
    // Enabled globally, but is THIS origin granted? getAvailability()===false is
    // the per-origin block — initBeacio's active-branch 'denied' refinement.
    if (await isOriginDenied()) {return { kind: 'denied', setupUrl, returnLink };}
    return { kind: 'ready' };
  }

  // Non-active — mirror initBeacio's precedence exactly. 1) The platform's dead end
  // (Home Screen web app, then REQ-SDK-17 Private Browsing; iOS only). The
  // active-marker branch above still wins: a page that actually works is never
  // downgraded to a diagnosis.
  const deadEnd = platformDeadEnd(platform);
  switch (deadEnd) {
    case 'home-screen-web-app': {
      // No `typeof window` ternary here: classifySafariPlatform returns
      // 'ios-home-screen-web-app' only when `window` exists, so an off-DOM arm
      // would be dead code (the no-undefined-checks rule). buildOpenInSafariUrl
      // keeps its own '' sentinel for callers that DO have an empty page URL.
      const pageUrl = window.location.href;
      return { kind: 'home-screen-web-app', pageUrl, openInSafariUrl: buildOpenInSafariUrl(pageUrl) };
    }
    case 'private-browsing':
      return { kind: 'private-browsing', returnLink };
    case 'none':
      break;
    default: {
      const unhandled: never = deadEnd;
      return unhandled;
    }
  }
  // 2) Marker-suppressed per-origin Deny (no markers, yet getAvailability()===false here).
  if (await isOriginDenied()) {return { kind: 'denied', setupUrl, returnLink };}
  // 3) Installed but the Safari extension toggle is off.
  if (installState === 'installed-inactive') {return { kind: 'installed-inactive', setupUrl, returnLink };}

  // 4) App not installed — the id-form App Store deep link (banner.ts's own builder,
  //    imported lazily so a pure-headless consumer never pulls the banner DOM code).
  const { buildOnboardingUrl } = await import('./banner');
  return {
    kind: 'not-installed',
    installUrl: buildOnboardingUrl(APP_STORE_URL, { operatorName: config.operatorName }),
    returnLink,
  };
}
