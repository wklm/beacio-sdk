/**
 * Safari on macOS as its own platform value, served by the onboarding funnel.
 *
 * `isMacSafari(nav)` is the pure predicate: a "Macintosh" UA, no touch points, a
 * `Safari/` token and none of the Chromium/Firefox/Edge/Opera tokens. iPadOS sends
 * the same desktop "Macintosh" UA but reports touch points, so it stays iOS: the
 * two predicates must never both be true for one navigator.
 *
 * The onboarding funnel (initBeacio, resolveOnboardingState) serves Mac Safari with
 * the iOS Safari states minus the iOS-only dead ends (Home Screen web app, Private
 * Browsing): not-installed (the same id-form App Store URL: the Mac app is a
 * universal purchase), installed-inactive, denied and ready, with the very sheet an
 * iPhone renders. It ships live with the Mac app, with no flag (since
 * 2026-11-15; App Store 2.5.19: no feature flag and no dormant feature in what
 * ships). One type check below also rejects a boolean export in the detect
 * funnel's modules; it does not see a flag of any other shape (a function
 * returning a boolean, say).
 *
 * Native TypeScript checks the type fixtures separately from Vitest
 * (`tsc -p packages/core/tests/tsconfig.json`, part of `npm run typecheck`).
 *
 * Run via:
 *   npm test -w packages/core -- tests/detect/mac-safari.test.ts
 */
import type { MockInstance } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as detect from '../../src/detect/detect';
import { isIOSDevice, isMacSafari } from '../../src/detect/detect';
import type { SafariPlatform } from '../../src/detect/detect';
import type * as detectIndex from '../../src/detect/index';
import type * as installState from '../../src/detect/install-state';
import type * as onboardingState from '../../src/detect/onboarding-state';
import { APP_STORE_URL } from '../../src/detect/install-state';
import * as routeProbes from '../../src/detect/route-probes';
import { removeInstallBanner } from '../../src/detect/banner';
import { initBeacio, resolveOnboardingState } from '../../src/detect/index';

const MAC_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const MAC_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MAC_EDGE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0';
const MAC_OPERA_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0';
const MAC_DUCKDUCKGO_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15 Ddg/18.3';
const MAC_FIREFOX_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0';
/** A WKWebView in a Mac app: WebKit, but no `Safari/` token and no Safari extensions. */
const MAC_WEBVIEW_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function fakeNavigator(userAgent: string, platform: string, maxTouchPoints: number): Navigator {
  return { userAgent, platform, maxTouchPoints } as unknown as Navigator;
}

describe('isMacSafari(nav)', () => {
  it.each([
    ['Safari 18 on a Mac', MAC_SAFARI_UA, 'MacIntel', 0, true],
    // iPadOS sends the identical desktop UA; its touch points keep it iOS.
    ['iPadOS desktop-class Safari', MAC_SAFARI_UA, 'MacIntel', 5, false],
    // One touch point is neither a Mac (0) nor iPadOS (> 1).
    ['the Safari UA with one touch point', MAC_SAFARI_UA, 'MacIntel', 1, false],
    ['Chrome on a Mac', MAC_CHROME_UA, 'MacIntel', 0, false],
    ['Edge on a Mac', MAC_EDGE_UA, 'MacIntel', 0, false],
    ['Opera on a Mac', MAC_OPERA_UA, 'MacIntel', 0, false],
    ['Firefox on a Mac', MAC_FIREFOX_UA, 'MacIntel', 0, false],
    // WebKit with Safari's tokens, but no Safari extensions.
    ['DuckDuckGo on a Mac', MAC_DUCKDUCKGO_UA, 'MacIntel', 0, false],
    ['a WKWebView in a Mac app', MAC_WEBVIEW_UA, 'MacIntel', 0, false],
    ['Safari on an iPhone', IPHONE_SAFARI_UA, 'iPhone', 5, false],
  ])('%s', (_label, ua, platform, touchPoints, expected) => {
    expect(isMacSafari(fakeNavigator(ua, platform, touchPoints))).toBe(expected);
  });

  it('is never true together with isIOSDevice for the same navigator', () => {
    for (const touchPoints of [0, 1, 2, 5]) {
      const nav = fakeNavigator(MAC_SAFARI_UA, 'MacIntel', touchPoints);
      expect(isMacSafari(nav) && isIOSDevice(nav)).toBe(false);
    }
  });
});

it('SafariPlatform is closed: a switch that omits macos-safari does not compile (TS2322)', () => {
  const label = (platform: SafariPlatform): string => {
    switch (platform) {
      case 'ios-safari':
      case 'ios-home-screen-web-app':
      case 'other':
        return platform;
      default: {
        // @ts-expect-error TS2322 'macos-safari' is not handled above
        const unhandled: never = platform;
        return unhandled;
      }
    }
  };
  expect(label('other')).toBe('other');
});

it("platformDeadEnd takes a served platform only: an 'other' arm cannot be written (TS2322)", () => {
  type DeadEndInput = Parameters<typeof routeProbes.platformDeadEnd>[0];
  const served: Array<DeadEndInput> = ['ios-safari', 'ios-home-screen-web-app', 'macos-safari'];
  // @ts-expect-error TS2322 'other' is not a served platform
  const unserved: DeadEndInput = 'other';
  expect([...served, unserved]).toHaveLength(4);
});

// ─── Mac Safari is a served platform ─────────────────────────────────────────

/** Is M a member of the union U? */
type IsMember<U, M extends string> = M extends U ? true : false;
/** The platforms funnelServes narrows to: platformDeadEnd's input. */
type ServedPlatform = Parameters<typeof routeProbes.platformDeadEnd>[0];

// Since 2026-11-15: the Mac funnel ships live with the Mac app, with no flag.
// Dropping 'macos-safari' from SafariPlatform, or from the served platforms, is a TS2322 here.
const MAC_IS_A_PLATFORM: IsMember<SafariPlatform, 'macos-safari'> = true;
const MAC_IS_SERVED: IsMember<ServedPlatform, 'macos-safari'> = true;

it('Mac Safari is a served platform (tsc), and the check sees one that is not (negative fixture)', () => {
  // @ts-expect-error TS2322 'macos-safari' is not a member of this union
  const withoutMac: IsMember<Exclude<ServedPlatform, 'macos-safari'>, 'macos-safari'> = true;
  expect([MAC_IS_A_PLATFORM, MAC_IS_SERVED, withoutMac]).toEqual([true, true, true]);
});

// ─── No boolean export in the detect funnel's modules ────────────────────────

/** The names of a module's boolean-typed exports. */
type BooleanExports<M> = { [K in keyof M]: M[K] extends boolean ? K : never }[keyof M];

// One entry per module the funnel reads. A boolean-typed export in any of them is a
// TS2741 that names it ("Property 'X' is missing"); `{}` type-checks only while there
// is none. Exported functions are not checked.
const NO_BOOLEAN_EXPORTS_IN_FUNNEL_MODULES: [
  Record<BooleanExports<typeof installState>, never>,
  Record<BooleanExports<typeof routeProbes>, never>,
  Record<BooleanExports<typeof detect>, never>,
  Record<BooleanExports<typeof onboardingState>, never>,
  Record<BooleanExports<typeof detectIndex>, never>,
] = [{}, {}, {}, {}, {}];

describe("no boolean export in the detect funnel's modules", () => {
  it('the type check above holds (tsc), and it rejects a boolean export (negative fixture)', () => {
    interface WithFlag {
      readonly SOME_FEATURE_AVAILABLE: boolean;
      run(): void;
    }
    interface WithoutFlag {
      readonly SOME_DAYS: number;
      run(): boolean;
    }
    // @ts-expect-error TS2741 SOME_FEATURE_AVAILABLE is a boolean export
    const rejected: Record<BooleanExports<WithFlag>, never> = {};
    const accepted: Record<BooleanExports<WithoutFlag>, never> = {};
    expect([rejected, accepted]).toEqual([{}, {}]);
    expect(NO_BOOLEAN_EXPORTS_IN_FUNNEL_MODULES).toHaveLength(5);
  });
});

// ─── The onboarding funnel on Mac Safari: the iOS states, live ───────────────

const CONFIG = { operatorName: 'Acme' };

function pretendNavigator(userAgent: string, platform: string, maxTouchPoints: number): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => userAgent });
  Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => maxTouchPoints });
}

function deleteOwn(target: object, key: string): void {
  try {
    delete (target as Record<string, unknown>)[key];
  } catch {
    /* noop */
  }
}

function bannerEl(): HTMLElement | null {
  return document.getElementById('beacio-banner');
}

/** The banner's visible text: its <style> block (CSS such as -webkit-tap-highlight-color) left out. */
function bannerText(): string {
  const clone = bannerEl()?.cloneNode(true) as HTMLElement | undefined;
  clone?.querySelectorAll('style').forEach((style) => style.remove());
  return clone?.textContent ?? '';
}

describe('the onboarding funnel on Mac Safari', () => {
  let setItem: MockInstance<Storage['setItem']>;

  /** `available` is the origin grant getAvailability() would report: false is a denied origin. */
  function stubBluetooth(available: boolean): void {
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { getAvailability: async () => available } });
  }

  beforeEach(() => {
    pretendNavigator(MAC_SAFARI_UA, 'MacIntel', 0);
    localStorage.clear();
    // The REAL isIOSSafari, isIOSHomeScreenWebApp and isMacSafari run against the
    // Mac navigator; the marker read is pinned and the Private Browsing write probe is
    // a spy. Core sends no request, so fetch is not stubbed.
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    stubBluetooth(true);
    const proto = Object.getPrototypeOf(window.localStorage) as Storage;
    setItem = vi.spyOn(proto, 'setItem');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeInstallBanner();
    document.body.innerHTML = '';
    localStorage.clear();
    for (const key of ['userAgent', 'platform', 'maxTouchPoints', 'bluetooth']) {deleteOwn(navigator, key);}
  });

  it('PREMISE: the Mac navigator is Mac Safari and not iOS Safari', () => {
    expect(detect.isMacSafari(navigator)).toBe(true);
    expect(detect.isIOSSafari()).toBe(false);
  });

  it("the funnel classifies Mac Safari as 'macos-safari' and serves it", () => {
    const platform = routeProbes.classifySafariPlatform(detect);
    expect(platform).toBe('macos-safari');
    expect(routeProbes.funnelServes(platform)).toBe(true);
  });

  it('no markers → not-installed with the SAME id-form App Store product URL as iOS', async () => {
    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('not-installed');
    if (state.kind !== 'not-installed') {throw new Error('narrowing guard');}
    expect(state.installUrl.startsWith(APP_STORE_URL)).toBe(true);
    expect(state.returnLink).toContain('https://link.beacio.com/return?url=');
  });

  it('the iOS-only Private Browsing probe does not run on a Mac', async () => {
    setItem.mockImplementation(() => {
      throw new DOMException('exceeded the quota', 'QuotaExceededError');
    });

    expect((await resolveOnboardingState(CONFIG)).kind).toBe('not-installed');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('installed-inactive marker → installed-inactive; its setup link carries no platform', async () => {
    vi.mocked(detect.getExtensionInstallState).mockResolvedValue('installed-inactive');
    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('installed-inactive');
    if (state.kind !== 'installed-inactive') {throw new Error('narrowing guard');}
    expect([...new URL(state.setupUrl).searchParams.keys()]).toEqual(['operatorName', 'return']);
  });

  it('active markers + getAvailability()===false → denied; ===true → ready', async () => {
    vi.mocked(detect.getExtensionInstallState).mockResolvedValue('active');
    stubBluetooth(false);
    expect((await resolveOnboardingState(CONFIG)).kind).toBe('denied');

    stubBluetooth(true);
    expect((await resolveOnboardingState(CONFIG)).kind).toBe('ready');
  });

  it('initBeacio shows the not-installed sheet and fires onNotInstalled', async () => {
    const onNotInstalled = vi.fn();

    await initBeacio({ operatorName: 'Acme', onNotInstalled });

    expect(onNotInstalled).toHaveBeenCalledTimes(1);
    expect(bannerEl()?.dataset.beacioState).toBe('not-installed');
  });

  it('initBeacio fires onReady once the extension is active and granted', async () => {
    vi.mocked(detect.getExtensionInstallState).mockResolvedValue('active');
    const onReady = vi.fn();

    await initBeacio({ operatorName: 'Acme', banner: false, onReady });

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  // Since 2026-11-12: one string per message, true on every platform.
  // A Mac renders the very sheet an iPhone renders for the same state and language,
  // setup link included; nothing selects copy by platform.
  async function renderedSheet(lang: string): Promise<{ text: string; setupLink: string }> {
    removeInstallBanner();
    await initBeacio({ operatorName: 'Acme', lang });
    const stuck = document.getElementById('bc-stuck') as HTMLAnchorElement | null;
    return { text: bannerText(), setupLink: stuck?.href ?? '' };
  }

  it.each([
    ['en', 'not-installed', true],
    ['de', 'not-installed', true],
    ['en', 'installed-inactive', true],
    ['de', 'installed-inactive', true],
    ['en', 'active', false],
  ] as const)('a Mac shows the iPhone sheet word for word (%s, %s, granted %s)', async (lang, markers, granted) => {
    vi.mocked(detect.getExtensionInstallState).mockResolvedValue(markers);
    stubBluetooth(granted);
    const mac = await renderedSheet(lang);
    pretendNavigator(IPHONE_SAFARI_UA, 'iPhone', 5);
    const iphone = await renderedSheet(lang);

    expect(mac.text.length).toBeGreaterThan(0);
    expect(mac).toEqual(iphone);
  });
});
