/**
 * Install prompt UI for Beacio
 *
 * Two modes:
 * 1. Bottom sheet (default) — iOS-native feel, shown on requestDevice() trigger
 * 2. Banner — lightweight top/bottom bar for passive prompting
 *
 * Features:
 * - Clipboard context saving for return-to-web-app flow
 * - 14-day dismissal frequency capping
 * - Configurable install/onboarding redirect
 * - Dark mode support via prefers-color-scheme
 */

// REQ-SDK-12: the install-state marker read, the return-link/clipboard context
// helpers, and the dismissal frequency-cap now live in the single shared
// install-state module (also re-exported from the package root as the headless,
// zero-DOM onboarding API for vanilla-JS integrators). The banner consumes them
// here with NO behavior change — same localStorage keys, same return-link form —
// so its private call sites below are unchanged.
import { EN_STRINGS } from './i18n';
import type { DeepPartial, LocaleStrings } from './i18n';
import { showReadyToast } from './banner/ready-toast';
import { isDismissed } from './install-state';
import { showBarBanner } from './banner/bar';
import { showBottomSheet } from './banner/sheet';

/**
 * Where the user is in the irreducibly-manual iOS-26 setup funnel, so the sheet
 * can render the SPECIFIC remaining step instead of restarting the whole flow:
 *  - 'not-installed'      → app not installed; full install→enable→grant walkthrough
 *  - 'installed-inactive' → installed but the Safari extension toggle is off
 *  - 'denied'             → enabled but per-origin access not granted on THIS site
 *  - 'private-browsing'   → Private Browsing disables extensions; reopen in a normal tab
 *  - 'home-screen-web-app' → running standalone from the Home Screen, where Safari
 *                            extensions never load; open the page in Safari
 *  - 'active'             → ready; render the once-only success toast
 * Mirrors ExtensionInstallState ('active' | 'installed-inactive' | 'not-installed')
 * plus the in-page refinements only the page flow can distinguish: the per-site
 * 'denied' grant, the REQ-SDK-17 'private-browsing' dead end and the
 * Home Screen web-app dead end.
 */
export type BannerState =
  | 'not-installed'
  | 'installed-inactive'
  | 'denied'
  | 'private-browsing'
  | 'home-screen-web-app'
  | 'active';

export interface BannerOptions {
  /** 'sheet' (default) for iOS bottom sheet, 'banner' for lightweight bar. The 'home-screen-web-app' state always renders the sheet (the bar has no state-specific copy and would show the install CTA). */
  mode?: 'sheet' | 'banner';
  position?: 'top' | 'bottom';
  style?: Record<string, string>;
  /** Preferred install or onboarding URL to open when the user taps the CTA */
  startOnboardingUrl?: string;
  /** Legacy install destination option; still supported for compatibility */
  appStoreUrl?: string;
  /** Operator/app name shown in the prompt (e.g. "FitTracker") */
  operatorName?: string;
  /**
   * Days to suppress the PASSIVE on-load banner after the EXPLICIT "Don't show
   * again" opt-out (default: 14). REQ-PRD-08: the soft "Not now"/backdrop tap uses
   * a separate, short (1-day) window and is NOT governed by this option, so one
   * reflexive dismiss no longer silences guidance for a fortnight.
   */
  dismissDays?: number;
  /**
   * REQ-PRD-08 (AC3): ignore the active dismissal cooldown and render anyway. The
   * passive on-load banner leaves this false so a dismissed user is not nagged;
   * a USER-INITIATED recovery gesture (e.g. tapping Connect, or a "Set up
   * Bluetooth"/"Can't connect?" affordance) passes `forceShow: true` to re-open
   * the activation flow without the integrator having to clear localStorage.
   */
  forceShow?: boolean;
  /**
   * Funnel position. Lets initBeacio render state-specific guidance (and, on
   * 'active', the once-only "ready" toast) without restarting setup. Defaults to
   * 'not-installed' for the legacy "show the full walkthrough" call site.
   */
  state?: BannerState;
  /**
   * Setup destination shown behind the "still stuck?" affordance and the
   * "How does setup work?" disclosure. Defaults to the canonical /setup page;
   * an operator (e.g. Acme Audio) can point it at their own branded help.
   */
  setupUrl?: string;
  /**
   * REQ-SDK-07: BCP-47 UI language (e.g. 'de'). When set, its primary subtag
   * selects the built-in pack; when omitted, the language is derived from
   * navigator.language, else English. Always wins over navigator.language.
   */
  lang?: string;
  /**
   * REQ-SDK-07: partial copy overrides deep-merged over the selected language
   * pack — override one field (e.g. `buttonText`) without restating the rest.
   */
  strings?: DeepPartial<LocaleStrings>;
  /**
   * REQ-SDK-11 (tier-2 co-brand): integrator accent colour applied to the sheet/bar
   * chrome (icon tile, step bullets, primary CTA, return and disclosure links). Routed
   * through a `--bc-accent` CSS variable so every accent rule switches to
   * var(--bc-accent); when omitted the variable defaults to the beacio blue
   * (#006edb, white text at WCAG AA). In dark mode the accent-coloured text links
   * (details summary and link, still-stuck and return links) switch to #0a84ff when
   * unthemed, or to color-mix(in srgb, <accent> 40%, #fff) with an integrator accent
   * (>= 5.9:1 on the dark sheet for any accent, keeps the hue; written with the
   * accent inlined, not var()); fills that carry white text keep the raw accent.
   * Any CSS colour token.
   */
  accentColor?: string;
  /**
   * REQ-SDK-11: integrator logo, restricted to a URL (no raw SVG markup) so it can
   * never inject script. Validated with `new URL()` against the page origin and
   * accepted ONLY when the resolved protocol is http(s); a `javascript:`/`data:`/
   * `ftp:` value is dropped and the default beacio chrome icon is kept. Rendered
   * as an <img> in place of the inline beacio <svg>.
   */
  brandLogoUrl?: string;
  /**
   * REQ-SDK-11: the specific device being connected (e.g. "ACME SPEAKER"). When
   * set it is interpolated into the `{device}` token of any copy that carries it,
   * so a co-brand sheet can read "Connect your ACME SPEAKER in Safari".
   */
  deviceName?: string;
  /**
   * REQ-SDK-11: a one-shot override for the sheet's lead body copy. Wins over the
   * resolved language pack's state body (HTML-escaped via esc(), like all copy).
   * For finer-grained per-field overrides use the REQ-SDK-07 `strings` seam.
   */
  body?: string;
  /**
   * REQ-SDK-11: override for the privacy reassurance body (the medical-market
   * trust line). HTML-escaped. Defaults to the resolved pack's privacyBody.
   */
  privacyBody?: string;
}

// AIDEV-NOTE: REQ-PRD-03 — the single canonical onboarding copy block. The
// irreducibly-manual iOS-26 enable + per-origin grant is the weakest funnel point
// (memory project_ios26_safari_extension_settings_readonly), and the decisive
// step — allowing beacio on every website — previously lived ONLY in
// troubleshooting.md, surfaced nowhere the user is stuck. (The iPhone route was
// the Page Menu → beacio → IOS_GRANT_WORDING_CANONICAL; see below for why the
// copy no longer names it.) U10: the grant sits on the Page Menu's
// beacio row, NOT inside Manage Extensions (which carries only the on/off
// switch), and Safari reloads the tab itself after a site grant, so no string
// here asks for a reload (both measured — iOS 18 parity Safari journey,
// track S2a Q2, Q3). Enabling is taught once, in step 2; the sheet's own
// "Reload page to re-check" button stays.
// Since 2026-11-12 the copy says one thing on iPhone, iPad and
// Mac, so it names only the destination, Safari's extension settings, where beacio
// is turned on and allowed on every website; it describes no route (the Page Menu
// ladder above is iPhone and iPad only) and no Settings path.
// This is the verbatim source of truth reused by the bottom sheet AND mirrored by
// the react-sdk InstallationWizard so web and react paths never drift. iOS-26
// accurate; uses neutral install-path framing only (feedback_no_app_store_status_claims).
export interface SetupStep {
  /** Imperative step label the user taps. */
  label: string;
  /** One-line "why this is required", shown under the label. */
  why: string;
}

/**
 * The real sequence a first-run owner actually taps on a physical iPhone, each
 * grant with its own "why" so no system prompt is a surprise. Ordering and count
 * are the contract: install → open app → enable extension → allow website access
 * (the every-website grant) → allow Bluetooth on first scan → return.
 *
 * REQ-SDK-07: this is the ENGLISH step list, now sourced from EN_STRINGS.steps so
 * the exported constant (mirrored by the react-sdk InstallationWizard) and the
 * localized pack never drift. Localized rendering reads the resolved pack's
 * steps; the per-state filtering below is by INDEX into this canonical order, so
 * it is language-independent (German labels do not match the old English regex).
 */
export const SETUP_STEPS: ReadonlyArray<SetupStep> = EN_STRINGS.steps;

// ─── Public API ────────────────────────────────────────────────────────────

export function showInstallBanner(options: BannerOptions = {}): HTMLElement | null {
  // REQ-PRD-03 AC5: the ready toast is its OWN affordance and must fire even
  // during the dismiss window — a returning, now-ready user should be welcomed,
  // not silenced by an old "Not now". Only the install/guidance sheets honour dismiss.
  if (options.state === 'active') {return showReadyToast(options);}
  // REQ-PRD-08 (AC3): the passive on-load banner honours the dismissal cooldown so
  // it is not nagging; a user-initiated recovery gesture passes forceShow:true to
  // re-open the flow without waiting out the timer (no localStorage clearing).
  if (!options.forceShow && isDismissed()) {return null;}
  // `mode` is the caller's PRESENTATION choice — except where the chosen
  // presentation cannot tell the state's story. `showBarBanner` renders one fixed
  // thing and never reads `state`: the "Enable Bluetooth" title plus an install CTA
  // into the App Store funnel. Inside a Home Screen web app that is precisely the
  // install-again loop this state exists to break — the app may already be
  // installed, and installing it again changes nothing, because extensions never
  // load in a standalone web app. Only the sheet can carry the x-safari- escape
  // hatch and the copyable address, so this one state overrides `mode`. An
  // exhaustive switch, not a `!==` test, so a future BannerState has to decide for
  // itself whether the lightweight bar can express its recovery.
  const barCanTellTheStory = ((): boolean => {
    switch (options.state ?? 'not-installed') {
      case 'home-screen-web-app':
        return false;
      // No 'active' case: the early return above narrows it out of `options.state`
      // here, so the compiler itself proves this switch exhaustive — adding it is
      // a TS2678 error rather than dead code.
      case 'not-installed':
      case 'installed-inactive':
      case 'denied':
      case 'private-browsing':
        return true;
    }
  })();
  return options.mode === 'banner' && barCanTellTheStory
    ? showBarBanner(options)
    : showBottomSheet(options);
}

export function removeInstallBanner(): void {
  const el = document.getElementById('beacio-banner');
  if (el) {el.remove();}
}

export { buildOnboardingUrl } from './banner/navigation';
