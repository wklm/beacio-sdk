/**
 * @beacio/detect
 *
 * Detects iOS Safari, checks if the Beacio extension is installed,
 * and shows an install banner if not. No-op on all other platforms.
 *
 * Your existing Web Bluetooth code works unchanged — this package only
 * handles the "extension not installed" case on iOS Safari.
 */

import type { BannerOptions, BannerState } from './banner';

export {
  getExtensionInstallState,
  isExtensionInstalled,
  // `isIOSDevice` is deliberately NOT re-exported. It is the internal
  // building block isIOSSafari and isIOSHomeScreenWebApp share inside detect.ts and
  // has no caller outside that module — and every name listed here becomes a
  // permanently supported symbol of the published `@beacio/core/detect` subpath
  // (and of a vendored beacio-detect.js drop-in).
  isIOSHomeScreenWebApp,
  isIOSSafari,
  // Safari on a Mac, which the install funnel serves; the predicate is public so an
  // integrator drawing its own prompt can tell Mac Safari from other desktop browsers.
  isMacSafari,
} from './detect';
export type { ExtensionInstallState } from './detect';
export { showInstallBanner, removeInstallBanner, SETUP_STEPS } from './banner';
export type { BannerOptions, BannerState, SetupStep } from './banner';
// REQ-SDK-12: the framework-agnostic, ZERO-DOM headless onboarding API for
// vanilla-JS integrators (a vanilla JS + jQuery app cannot use
// the React wizard; showInstallBanner injects beacio chrome). An integrator draws its
// OWN "Enable Bluetooth in Safari" card and drives it with these primitives —
// install-state detection (SHARED with detect.ts + the react-sdk
// ExtensionDetector), the EXTENSION_READY-aware observer, the return-link/clipboard
// context helper, the dismissal frequency-cap, and the id-form App Store URL. None
// of these inject DOM.
// REQ-PRD-08: the soft/hard dismissal split is part of the headless API too. A
// vanilla-JS integrator drawing its OWN onboarding card needs the soft "Not now"
// primitive (dismissShort, a short 1-day suppression) — not just the long
// `dismiss` — plus the documented window lengths, so it can mirror the banner's
// soft/hard behaviour without hand-writing the internal localStorage key.
// buildOpenInSafariUrl joins the headless surface for the same reason —
// an integrator rendering its OWN Home Screen web-app diagnosis needs the x-safari-
// escape hatch without pulling in beacio chrome.
export {
  APP_STORE_URL,
  buildOpenInSafariUrl,
  DEFAULT_DISMISS_DAYS,
  dismiss,
  dismissShort,
  forgetReturnContext,
  getInstallState,
  getReturnContext,
  isDismissed,
  isExtensionActive,
  observeInstallState,
  saveReturnContext,
  SHORT_DISMISS_DAYS,
} from './install-state';
// REQ-SDK-05: the branded, framework-free error presenter — the FAILURE-path
// sibling of showInstallBanner. Re-exported from the package root (and from
// core/browser-auto) so a classic <script> site can call
// beacioDetect.presentError(error) with no module setup.
export { presentError } from './error-presenter';
export type { PresentErrorOptions, BeacioErrorCode } from './error-presenter';
// REQ-SDK-07: the shared localized-string seam (built-in en/de packs + the pure
// resolver) that both showInstallBanner and presentError consume. Exported so a
// consumer can inspect/extend the packs or pre-resolve copy. The BeacioErrorCode
// type is already exported above (the identical local union), so it is NOT
// re-exported here to avoid an ambiguous re-export.
export { EN_STRINGS, resolveStrings } from './i18n';
export type {
  DeepPartial,
  ErrorCopy,
  ErrorStrings,
  LocaleStrings,
  ResolveStringsOptions,
  SetupStepCopy,
  StateCopy,
} from './i18n';
import type { ExtensionInstallState } from './detect';
// detect now lives INSIDE @beacio/core, so the canonical event-name map is an
// intra-package import from core's events module — the single source of truth
// (events.test.ts remains the seam-crossing control that the wire literals match).
import { BEACIO_EVENTS } from '../events';
import { classifySafariPlatform, funnelServes, isOriginDenied, platformDeadEnd } from './route-probes';
import { forgetReturnContext } from './install-state';
// REQ-OPT-P2.4 (tier-3 headless): the headless onboarding funnel state lives in onboarding-state.ts.
export { resolveOnboardingState } from './onboarding-state';
export type { OnboardingConfig, OnboardingState } from './onboarding-state';
export interface BeacioOptions {
  /** Operator/app name shown in the prompt (e.g. "FitTracker") */
  operatorName?: string;
  /**
   * REQ-SDK-07: BCP-47 UI language (e.g. 'de') for the install banner. Threaded
   * to showInstallBanner so the zero-config initBeacio path is localizable;
   * omitted ⇒ the banner derives the language from navigator.language, else
   * English. A `banner.lang` (below) overrides this for the banner specifically.
   */
  lang?: string;
  /** Install banner configuration, or false to disable */
  banner?:
    | {
        /** 'sheet' (default) for iOS bottom sheet, 'banner' for lightweight bar */
        mode?: 'sheet' | 'banner';
        position?: 'top' | 'bottom';
        text?: string;
        buttonText?: string;
        style?: Record<string, string>;
        startOnboardingUrl?: string;
        appStoreUrl?: string;
        /** Days to suppress after the explicit "Don't show again" opt-out (default: 14) */
        dismissDays?: number;
        /**
         * REQ-PRD-08 (AC3): ignore the dismissal cooldown and show anyway. Set this
         * on a user-initiated recovery call (e.g. re-invoking initBeacio from a
         * Connect / "Can't connect?" gesture) so a previously-dismissed user can
         * re-open setup without clearing localStorage.
         */
        forceShow?: boolean;
        /** REQ-SDK-07: BCP-47 language override for the banner (wins over the top-level `lang`). */
        lang?: string;
        /** REQ-SDK-11 (tier-2 co-brand): integrator accent colour for the prompt chrome. */
        accentColor?: string;
        /** REQ-SDK-11: integrator logo URL (http(s) only; validated). Replaces the beacio glyph. */
        brandLogoUrl?: string;
        /** REQ-SDK-11: the connected device's display name (e.g. "ACME SPEAKER"). */
        deviceName?: string;
        /** REQ-SDK-11: one-shot lead body copy override (HTML-escaped). */
        body?: string;
        /** REQ-SDK-11: privacy reassurance body override (HTML-escaped). */
        privacyBody?: string;
      }
    | false;
  /** Called when the extension is detected and ready */
  onReady?: () => void;
  /** Called when the extension is installed but Safari still needs activation/allow access */
  onInstalledInactive?: () => void;
  /** Called when the extension is NOT installed */
  onNotInstalled?: () => void;
}

function dispatchInstallState(state: ExtensionInstallState): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.STATE_CHANGE, {
    detail: { state }
  }));
}

/**
 * Show the install banner unless explicitly disabled.
 * No-op when `options.banner === false`.
 */
async function maybeShowBanner(
  options: BeacioOptions,
  state: ExtensionInstallState,
  // REQ-SDK-03 AC2: lets the caller pass the per-site 'denied' refinement, which the
  // ExtensionInstallState markers cannot express (it has no 'denied' member).
  bannerStateOverride?: BannerState
): Promise<void> {
  if (options.banner === false) {return;}
  const { showInstallBanner } = await import('./banner');
  const bannerConfig = typeof options.banner === 'object' ? options.banner : {};
  const bannerOpts: BannerOptions = {
    // REQ-SDK-11: the co-brand theme (accentColor / brandLogoUrl / deviceName /
    // body / privacyBody) rides through on this spread of bannerConfig into
    // BannerOptions, so the zero-config initBeacio path is fully themeable.
    ...bannerConfig,
    operatorName: options.operatorName,
    // REQ-SDK-07: thread the UI language so the zero-config initBeacio path is
    // localizable; banner.lang wins over the top-level lang, and an omitted lang
    // lets the banner derive from navigator.language (else English).
    lang: bannerConfig.lang ?? options.lang,
    // REQ-PRD-03: feed the funnel position so the sheet shows the SPECIFIC remaining
    // step (or, on 'active', the once-only success toast) instead of restarting setup.
    state: bannerStateOverride ?? state,
  };
  showInstallBanner(bannerOpts);
}

/**
 * Initialize Beacio detection.
 *
 * On iOS Safari: checks if the extension is installed, dispatches events,
 * and optionally shows an install banner.
 *
 * On an iOS Home Screen web app: renders the "open this page in Safari"
 * diagnosis instead — the page is NOT iOS Safari by the UA test, yet it runs on an
 * iOS device one tap away from a browser where beacio does work.
 *
 * On Safari for Mac: the iOS Safari flow without the iOS-only dead ends (Home
 * Screen web app, Private Browsing).
 *
 * On all other platforms: no-op (returns immediately).
 */
export async function initBeacio(options: BeacioOptions): Promise<void> {
  const detect = await import('./detect');
  const platform = classifySafariPlatform(detect);
  if (!funnelServes(platform)) {return;}

  const installState = await detect.getExtensionInstallState();
  dispatchInstallState(installState);
  // P8r: the return record ends when the extension is active on this website, now or later on
  // this page (the same rule as the hosted script's markExtensionReady). Never throws.
  if (installState === 'active') {forgetReturnContext();}
  else if (typeof window !== 'undefined') {
    window.addEventListener(BEACIO_EVENTS.EXTENSION_READY, forgetReturnContext, { once: true });
  }

  if (installState === 'active') {
    // REQ-SDK-03 AC2: the extension is enabled, but this ORIGIN may still be
    // blocked ("Allow Every Website" not granted here) — the one funnel position
    // the install-state markers cannot distinguish. The W3C signal is
    // navigator.bluetooth being DEFINED while getAvailability() resolves false
    // (project_ios26_safari_extension_settings_readonly: per-origin grant is
    // irreducibly manual). Derive the 'denied' refinement so the banner shows the
    // every-website grant guidance, not the success path.
    if (await isOriginDenied()) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.INSTALLED_INACTIVE));
      }
      options.onInstalledInactive?.();
      await maybeShowBanner(options, installState, 'denied');
      return;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.READY));
    }
    options.onReady?.();
    // REQ-PRD-03 AC5: on the active transition, surface the once-only "beacio is
    // ready — tap Connect" toast (showReadyToast self-suppresses for returning
    // users), replacing the old silent empty state.
    await maybeShowBanner(options, installState);
    return;
  }

  // REQ-SDK-17: the iOS dead ends (Home Screen web app, then the
  // best-effort Private Browsing probe) both look like a marker-less
  // 'not-installed'/'installed-inactive' to getExtensionInstallState(), so without
  // this block initBeacio would fall through to the misleading "install the app"
  // sheet even though the app may already be installed. platformDeadEnd owns the
  // precedence and runs the probe for an iOS Safari tab only (AC3: never off-iOS).
  // Both send the same signals — the NOT_INSTALLED dispatch and the onNotInstalled
  // callback — so neither adds a public event or callback.
  const deadEnd = platformDeadEnd(platform);
  if (deadEnd !== 'none') {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.NOT_INSTALLED));
    }
    options.onNotInstalled?.();
    await maybeShowBanner(options, installState, deadEnd);
    return;
  }

  // Marker-suppressed per-origin "Deny": no markers, yet navigator.bluetooth is
  // defined and reports unavailable HERE → a prior "Deny" left the extension
  // inert on this origin. Surface the REQ-SDK-03 'denied' guidance (allow beacio
  // on every website), the same copy block the active branch uses.
  if (await isOriginDenied()) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.INSTALLED_INACTIVE));
    }
    options.onInstalledInactive?.();
    await maybeShowBanner(options, installState, 'denied');
    return;
  }

  if (installState === 'installed-inactive') {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.INSTALLED_INACTIVE));
    }
    options.onInstalledInactive?.();

    await maybeShowBanner(options, installState);
    return;
  }

  // Extension NOT installed
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BEACIO_EVENTS.NOT_INSTALLED));
  }
  options.onNotInstalled?.();

  // Show install banner unless explicitly disabled
  await maybeShowBanner(options, installState);
}
