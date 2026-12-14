// The canonical /setup URL is the single source of truth in core (urls.ts),
// shared by this install banner and the react-sdk InstallationWizard. detect now
// lives INSIDE @beacio/core, so this is a plain intra-package import — no more
// optional-peer inline-pin/`typeof import(...)` dance.
import { SETUP_URL } from '../../urls';
import type { BannerOptions } from '../banner';
import { APP_STORE_URL, saveReturnContext, getReturnContext } from '../install-state';

// AIDEV-NOTE: Canonical zero-config onboarding default — the guided /setup page (install →
// enable Safari extension → return), not a bare App Store search. Lets an agent wire the banner
// with no URL config and still send users to a flow that actually completes setup. Imported from
// @beacio/core (SETUP_URL) so the banner and the react-sdk InstallationWizard share one constant.
const DEFAULT_ONBOARDING_URL = SETUP_URL;

// REQ-SDK-12: isExtensionActiveNow / isDismissed / dismiss / saveReturnContext
// / getReturnContext were promoted into the shared install-state module (imported
// above) and re-exported from the package root as the headless API. They keep the
// same localStorage keys and return-link form, so the call sites below are
// unchanged. `isExtensionActiveNow` is now `isExtensionActive` from that module.

export function resolveOnboardingUrl(
  options: Pick<BannerOptions, 'startOnboardingUrl' | 'appStoreUrl'>,
): string {
  return options.startOnboardingUrl ?? options.appStoreUrl ?? DEFAULT_ONBOARDING_URL;
}

/**
 * REQ-PRD-07 AC4: PURE URL builder for the onboarding redirect — the durable seam
 * the click handlers delegate to (jsdom 26 makes window.location.href set/readback
 * un-observable, so the branded-continuity contract is pinned here, not on a
 * navigation). Two mutually-exclusive shapes by destination:
 *  - App Store (apps.apple.com): no query at all — the deep link must NOT carry the
 *    operator identity / return origin, and carries no campaign token: the
 *    API key it was built from is gone. REQ-SDK-12 AC4: the
 *    path is normalized to the id form (apps.apple.com/app/id<digits>) using the
 *    canonical APP_STORE_URL, so a caller-supplied NAME slug (/app/<slug>/id…) — the
 *    form that 404s / misleads if Apple's slug differs from "beacio" — is stripped.
 *  - canonical onboarding (beacio.com/setup, or an operator's own help URL): thread
 *    operatorName + the originating return URL as query params so the guided /setup
 *    page renders "Return to <operator>" instead of generic copy. Existing params
 *    on the target are preserved; we never overwrite an operatorName/return already
 *    present on the URL.
 */
export function buildOnboardingUrl(
  url: string,
  opts: { operatorName?: string; returnUrl?: string } = {},
): string {
  const base = typeof window !== 'undefined' ? window.location.href : undefined;
  const parsed = new URL(url, base);
  const isAppStore = parsed.hostname === 'apps.apple.com';

  if (isAppStore) {
    // REQ-SDK-12 AC4: collapse the path to the id form. Keep the app id segment
    // (idNNNN) if the caller supplied one; otherwise fall back to the canonical
    // APP_STORE_URL path. Either way no NAME slug survives onto the deep link.
    const idSegment = parsed.pathname.match(/id\d+/)?.[0];
    parsed.pathname = idSegment ? `/app/${idSegment}` : new URL(APP_STORE_URL).pathname;
    return parsed.toString();
  }

  // Non-App-Store onboarding target → carry the branded continuity through.
  if (opts.operatorName && !parsed.searchParams.has('operatorName')) {
    parsed.searchParams.set('operatorName', opts.operatorName);
  }
  if (opts.returnUrl && !parsed.searchParams.has('return')) {
    parsed.searchParams.set('return', opts.returnUrl);
  }
  return parsed.toString();
}

export function redirectToOnboarding(url: string, operatorName?: string): void {
  void saveReturnContext();

  // REQ-PRD-07 AC4: thread the operator identity + the originating page through the
  // redirect so /setup (and /setup-verify) can render the branded return CTA.
  const returnUrl = getReturnContext().url;
  window.location.href = buildOnboardingUrl(url, { operatorName, returnUrl });
}
