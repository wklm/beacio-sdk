import type { Mock } from 'vitest';
/**
 * the iOS Home Screen web app dead end: PURE predicates + the
 * initBeacio DOM twin.
 *
 *
 * A page added to the Home Screen with "Open as Web App" ON runs standalone, and
 * Safari extensions NEVER load there. Worse, the standalone UA drops the `Safari/`
 * and `Version/` tokens, so `isIOSSafari()` is false and every beacio surface
 * silently degrades to "not installed" / "unsupported" — the install-again loop
 * Home Screen web app reports. The diagnosis therefore cannot be derived from the UA alone; it
 * needs the standalone signal, which is a deterministic boolean API
 * (`navigator.standalone`, with the `(display-mode: standalone)` media query as the
 * modern equivalent) rather than a heuristic.
 *
 * This suite pins the two PURE primitives the routing layers (initBeacio,
 * resolveOnboardingState, the banner) are built on:
 *  - `isIOSHomeScreenWebApp(nav, win)` — iOS device AND standalone. Both params are
 *    REQUIRED (the no-optional-args API rule): passing the globals explicitly is
 *    what makes the predicate testable without mutating jsdom, and lets the caller
 *    own the `typeof window !== 'undefined'` guard.
 *  - `buildOpenInSafariUrl(pageUrl)` — the `x-safari-https://…` escape hatch, with
 *    an EMPTY-STRING sentinel (not undefined) for anything that is not http(s).
 *
 * …and then the DOM TWIN of resolveOnboardingState's routing (the second describe
 * block below): the REAL initBeacio driving the REAL banner, which is the surface
 * an SDK consumer actually gets. `resolveOnboardingState` returns the same position
 * as DATA (onboarding-headless-state.test.ts); the two must never disagree, so the
 * precedence cases are mirrored here 1:1 — standalone beats the Private-Browsing
 * probe and the marker-suppressed 'denied' surface, an ACTIVE marker still beats
 * standalone, isIOSSafari() being false does NOT suppress the diagnosis (that is
 * the whole Home Screen defect), and off-iOS nothing renders at all.
 *
 * Each test file pins its own jsdom page URL with `@vitest-environment-options`: the CTA is built from `window.location.href`, and jsdom's default
 * `http://localhost/` would silently prove only the `x-safari-http://` arm.
 *
 * TDD: RED until detect.ts exports `isIOSHomeScreenWebApp` / `isIOSDevice`,
 * install-state.ts exports `buildOpenInSafariUrl` ("has no exported member" under
 * native TypeScript), initBeacio routes the standalone case, and the banner renders the
 * 'home-screen-web-app' state.
 *
 * Native TypeScript checks these tests separately from Vitest.
 *
 * Run via:
 *   npm test -w packages/core -- home-screen-web-app
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as detect from "../../../src/detect/detect";
import { isIOSDevice, isIOSHomeScreenWebApp } from "../../../src/detect/detect";
import { buildOpenInSafariUrl } from "../../../src/detect/install-state";
import { removeInstallBanner } from "../../../src/detect/banner";
import { EN_STRINGS } from "../../../src/detect/i18n";
import { initBeacio } from "../../../src/detect/index";
import { BEACIO_EVENTS } from "../../../src/events";

/** A normal iOS Safari TAB: carries both the `Version/` and `Safari/` tokens. */
const IOS_SAFARI_TAB_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/**
 * The SAME iPhone running the page as a Home Screen web app: iOS strips BOTH the
 * `Version/` and `Safari/` tokens, which is precisely why isIOSSafari() cannot see
 * this environment and the standalone signal is load-bearing.
 */
const IOS_HOME_SCREEN_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

/** iPadOS presents a desktop "Macintosh" UA; the touch-point test is what catches it. */
const IPADOS_DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

/** A real desktop browser — never iOS, whatever it reports about display-mode. */
const DESKTOP_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/**
 * Required fields with sentinels, no optionals (the API rule): `standalone:
 * 'absent'` models a browser that never defines the non-standard
 * `navigator.standalone` at all, which is distinct from `standalone: false`.
 */
interface FakeNavigatorSpec {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  standalone: boolean | 'absent';
}
function fakeNavigator(spec: FakeNavigatorSpec): Navigator {
  const nav: Record<string, unknown> = {
    userAgent: spec.userAgent,
    platform: spec.platform,
    maxTouchPoints: spec.maxTouchPoints
  };
  if (spec.standalone !== 'absent') {
    nav.standalone = spec.standalone;
  }
  return nav as unknown as Navigator;
}

/**
 * `'no-matchmedia'` is the jsdom / older-WebKit case: the predicate must fall back
 * to `navigator.standalone` instead of throwing on a missing matchMedia.
 */
type FakeDisplayMode = 'standalone' | 'browser' | 'no-matchmedia';
function fakeWindow(displayMode: FakeDisplayMode): Window {
  const win: Record<string, unknown> = {};
  if (displayMode !== 'no-matchmedia') {
    win.matchMedia = (query: string): {
      matches: boolean;
    } => ({
      matches: displayMode === 'standalone' && query === '(display-mode: standalone)'
    });
  }
  return win as unknown as Window;
}
const IPHONE = {
  userAgent: IOS_HOME_SCREEN_UA,
  platform: 'iPhone',
  maxTouchPoints: 5
} as const;
// ─── The initBeacio DOM twin ─────────────────────────────────────────────────
//
// Setup mirrors private-browsing-denied.test.ts: vi.spyOn the detect module's
// getExtensionInstallState / isIOSSafari (the same module instance index.ts's
// dynamic import resolves), then assert the RENDERED #beacio-banner. The
// standalone signal itself is NOT stubbed — the real isIOSHomeScreenWebApp runs
// against a jsdom navigator carrying the Home Screen UA + `standalone`, both
// restored in afterEach.

/** The rendered banner element, or null when none was shown. */
function bannerEl(): HTMLElement | null {
  return document.getElementById('beacio-banner');
}

/** The funnel state the rendered sheet committed to (banner.ts sets data-beacioState). */
function bannerState(): string | undefined {
  return bannerEl()?.dataset.beacioState;
}

/** Full rendered banner text (normalised whitespace). */
function bannerText(): string {
  return (bannerEl()?.textContent || '').replaceAll(/\s+/g, ' ');
}
function clearBeacioStorage(): void {
  try {
    localStorage.removeItem('beacio_return');
    localStorage.removeItem('beacio_dismiss_until');
    localStorage.removeItem('beacio_ready_shown');
  } catch {
    /* noop */
  }
}
function setBluetooth(value: unknown): void {
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value
  });
}
function clearBluetooth(): void {
  try {
    delete (navigator as unknown as {
      bluetooth?: unknown;
    }).bluetooth;
  } catch {
    /* noop */
  }
}

/**
 * Trip the REQ-SDK-17 best-effort Private-Browsing heuristic (the AC4 competitor):
 * a localStorage.setItem write-probe that throws, as iOS Private mode does.
 */
function makeStorageWriteThrow() {
  const proto = Object.getPrototypeOf(window.localStorage) as Storage;
  return vi.spyOn(proto, 'setItem').mockImplementation(() => {
    throw new DOMException('exceeded the quota', 'QuotaExceededError');
  });
}

/** The real Home Screen web app environment: iOS UA with NO `Safari/` token + `navigator.standalone`. */
function pretendHomeScreenWebApp(): void {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    get: () => IOS_HOME_SCREEN_UA
  });
  Object.defineProperty(navigator, 'standalone', {
    configurable: true,
    value: true
  });
}

/** AC6's control: a standalone DESKTOP PWA — same boolean, not an iOS device. */
function pretendDesktopStandalone(): void {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    get: () => DESKTOP_CHROME_UA
  });
  Object.defineProperty(navigator, 'standalone', {
    configurable: true,
    value: true
  });
}
function clearStandalone(): void {
  try {
    delete (navigator as unknown as {
      userAgent?: unknown;
    }).userAgent;
  } catch {
    /* noop */
  }
  try {
    delete (navigator as unknown as {
      standalone?: unknown;
    }).standalone;
  } catch {
    /* noop */
  }
}

/**
 * AC7/AC8 need the clipboard to be OBSERVABLE: `saveReturnContext()` fires
 * `navigator.clipboard?.writeText(...)`, and jsdom implements no clipboard at all,
 * so the write is silently skipped unless the test installs one. Installing a fake
 * is what turns "does the sheet clobber the address it told the user to copy?" into
 * an assertion instead of a guess.
 */
function setClipboard() {
  const writeText = vi.fn((text: string) => Promise.resolve(text));
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText
    }
  });
  return writeText;
}
function clearClipboard(): void {
  try {
    delete (navigator as unknown as {
      clipboard?: unknown;
    }).clipboard;
  } catch {
    /* noop */
  }
}
export { BEACIO_EVENTS, DESKTOP_CHROME_UA, EN_STRINGS, IOS_SAFARI_TAB_UA, IPADOS_DESKTOP_UA, IPHONE, afterEach, bannerEl, bannerState, bannerText, beforeEach, buildOpenInSafariUrl, clearBeacioStorage, clearBluetooth, clearClipboard, clearStandalone, describe, detect, expect, fakeNavigator, fakeWindow, initBeacio, isIOSDevice, isIOSHomeScreenWebApp, it, makeStorageWriteThrow, pretendDesktopStandalone, pretendHomeScreenWebApp, removeInstallBanner, setBluetooth, setClipboard, vi };
export type { Mock };
