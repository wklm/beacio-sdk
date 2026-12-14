// The routing initBeacio and resolveOnboardingState share: the two probes, moved verbatim
// out of detect/index.ts (pure-move split under the 20 KB staged-file cap), and the
// platform classifier with its two exhaustive routing switches (added with Mac Safari support).
import type * as detectModule from './detect';

type SafariPlatform = detectModule.SafariPlatform;

/** The platforms the onboarding funnel serves: every one but 'other'. */
type ServedPlatform = Exclude<SafariPlatform, 'other'>;

/**
 * REQ-SDK-03 AC2: the extension is installed + enabled, but is THIS origin granted
 * access? Safari's per-origin "Allow Every Website" is irreducibly manual
 * (project_ios26_safari_extension_settings_readonly). The W3C-conformant probe is
 * `navigator.bluetooth.getAvailability()`: a defined `navigator.bluetooth` that
 * reports unavailable means the polyfill is present but blocked HERE — the
 * per-site 'denied' state. Any throw / undefined surface is treated as NOT denied
 * so a genuinely-active origin never gets downgraded to the guidance sheet.
 */
export async function isOriginDenied(): Promise<boolean> {
  if (typeof navigator === 'undefined') {return false;}
  const bt = (navigator as Navigator & { bluetooth?: { getAvailability?: () => Promise<boolean> } })
    .bluetooth;
  if (!bt || typeof bt.getAvailability !== 'function') {return false;}
  try {
    return (await bt.getAvailability()) === false;
  } catch {
    return false;
  }
}

/**
 * REQ-SDK-17: BEST-EFFORT Private Browsing detection. iOS Safari disables web
 * extensions in Private Browsing (no per-extension opt-in), so beacio is inert and
 * the content script sets no markers — getExtensionInstallState() resolves
 * 'not-installed' and the user wrongly gets the "install the app" sheet even though
 * the app may already be installed. The recovery is to reopen the page in a normal
 * tab, so this routes to the dedicated 'private-browsing' hint instead.
 *
 * iOS exposes NO reliable Private-Browsing API, so this is a HEURISTIC, not a
 * guarantee: historically iOS Safari Private mode gives localStorage a zero quota,
 * so a setItem write-probe throws (QuotaExceededError). We write-and-immediately-
 * remove a throwaway key; a throw is read as "extensions are likely unavailable".
 * It is deliberately conservative — ANY success (or an unexpected error shape) is
 * treated as NOT private browsing, so a normal tab is never downgraded to the hint.
 * Only {@link platformDeadEnd} calls it, for 'ios-safari' alone (the probe is
 * meaningless elsewhere and the false-positive risk is higher on other engines).
 */
function isPrivateBrowsingBestEffort(): boolean {
  if (typeof window === 'undefined') {return false;}
  try {
    const storage = window.localStorage;
    if (!storage) {return false;}
    const probeKey = '__beacio_pb_probe__';
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return false;
  } catch {
    // A write-probe throw (e.g. QuotaExceededError) is the classic iOS Private
    // Browsing signature. Best-effort only — see the JSDoc above.
    return true;
  }
}

/**
 * Classify the page for the onboarding funnel. Takes the dynamically imported
 * detect module, not its functions' local bindings, so tests that spy on the
 * module's exports (isIOSSafari, isIOSHomeScreenWebApp) steer it.
 *
 * The Home Screen web app is checked first. Its UA drops the `Safari/`
 * token, so isIOSSafari() is false there, and the check runs on the iOS-DEVICE
 * test alone; a desktop PWA (same `standalone` signal) is not iOS and stays
 * 'other'. Returns 'ios-home-screen-web-app' only when `window` exists. iPadOS
 * sends the Mac UA but reports touch points, so isMacSafari never claims an iPad.
 */
export function classifySafariPlatform(detect: typeof detectModule): SafariPlatform {
  if (typeof window !== 'undefined' && detect.isIOSHomeScreenWebApp(navigator, window)) {
    return 'ios-home-screen-web-app';
  }
  if (detect.isIOSSafari()) {return 'ios-safari';}
  if (typeof navigator !== 'undefined' && detect.isMacSafari(navigator)) {return 'macos-safari';}
  return 'other';
}

/**
 * Does the onboarding funnel serve this platform? Everywhere else initBeacio is a
 * no-op and resolveOnboardingState answers 'unsupported'. Safari on a Mac is served,
 * live, with no flag (2026-11-15: App Store 2.5.19, no feature flag or
 * dormant feature). A type guard, so each caller hands {@link platformDeadEnd} a
 * served platform only.
 */
export function funnelServes(platform: SafariPlatform): platform is ServedPlatform {
  switch (platform) {
    case 'ios-safari':
    case 'ios-home-screen-web-app':
    case 'macos-safari':
      return true;
    case 'other':
      return false;
    default: {
      const unhandled: never = platform;
      return unhandled;
    }
  }
}

/**
 * The dead end a served platform has before the install-state refinements: a page
 * where beacio cannot run even if it is installed, so "install the app" would be
 * the wrong advice. Both are iOS-only. The Home Screen web app outranks
 * the Private Browsing probe, because it is a deterministic platform API (not a
 * heuristic) and neither "open a normal tab" nor the Page Menu exists inside a
 * web app; "open it in Safari" subsumes both. The probe runs only for an iOS
 * Safari tab; Safari on a Mac has neither dead end.
 */
export function platformDeadEnd(platform: ServedPlatform): 'home-screen-web-app' | 'private-browsing' | 'none' {
  switch (platform) {
    case 'ios-home-screen-web-app':
      return 'home-screen-web-app';
    case 'ios-safari':
      return isPrivateBrowsingBestEffort() ? 'private-browsing' : 'none';
    case 'macos-safari':
      return 'none';
    default: {
      const unhandled: never = platform;
      return unhandled;
    }
  }
}
