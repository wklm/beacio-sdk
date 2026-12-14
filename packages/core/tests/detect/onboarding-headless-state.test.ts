import type { Mock } from 'vitest';
/**
 * REQ-OPT-P2.4 — the tier-3 HEADLESS onboarding state machine (zero-beacio-chrome).
 *
 * Tier-2 (BannerOptions co-brand) is shipped; tier-3 lets an integrator (e.g.
 * Acme Audio) render ENTIRELY their own install prompt, using beacio only for the
 * programmatic funnel STATE + the deep-link the integrator wires to its own button.
 *
 * REQ-SDK-12 already shipped the COARSE headless surface (getInstallState →
 * 'not-installed'|'installed-inactive'|'active', observeInstallState, the
 * dismissal + return-context helpers). What is still UNSHIPPED — and what this
 * suite pins — is the RICH funnel classification that today lives welded INSIDE
 * initBeacio (index.ts): the 'unsupported' (non-iOS-Safari) early-return, the
 * per-origin 'denied' refinement (navigator.bluetooth.getAvailability()===false),
 * and the REQ-SDK-17 'private-browsing' dead end. Those positions are computed only
 * as a side-effecting banner render and are unreachable to a headless integrator.
 *
 * The design "exposes the existing state machine, it does not invent one": the
 * union's kinds are initBeacio's exact routing OUTCOMES (one `return` per kind) —
 * five of them are the literal BannerState strings the banner renders
 * (data-beacioState), including 'home-screen-web-app' (the standalone
 * Home Screen dead end, where Safari extensions never load AND the UA drops the
 * `Safari/` token, so the guard has to run even when isIOSSafari() is false), plus
 * 'ready' (the READY-event success outcome) and 'unsupported' (the isIOSSafari()
 * early-return that has no BannerState).
 *
 * Design principles held here (the standing API rules):
 *  - Discriminated union + exhaustive switch (NO scattered undefined checks): the
 *    `label()` helper below is a compile-time proof the union is CLOSED to exactly
 *    these seven kinds (an 8th kind, or a missing kind, breaks `_exhaustive: never`).
 *  - Required fields, sentinels over optionals: each variant carries only the
 *    render-ready fields its own prompt needs (installUrl / setupUrl / returnLink),
 *    all required — no `?`. resolveOnboardingState takes a REQUIRED config
 *    ({ operatorName }) with an empty-string sentinel, no optional args.
 *  - ZERO-DOM: resolving the state injects no beacio chrome — the integrator draws
 *    its own card (the whole point of tier-3).
 *
 * TDD: RED until index.ts exports `resolveOnboardingState` + the `OnboardingState`
 * union. The import of the not-yet-exported names makes this suite fail to compile
 * (native TypeScript "has no exported member") — the durable guard that this headless funnel
 * surface cannot silently disappear or drift from initBeacio's routing.
 *
 * Strategy mirrors private-browsing-denied.test.ts (drive the REAL classifier with
 * the detect module's inputs stubbed) + headless.test.ts (zero-DOM assertions):
 * vi.spyOn the detect module's getExtensionInstallState / isIOSSafari (the same
 * instance index.ts resolves), stub navigator.bluetooth on the jsdom global, and
 * trip the Private-Browsing write-probe via a throwing localStorage.setItem.
 *
 * Native TypeScript checks these tests separately from Vitest.
 *
 * Run via:
 *   npm test -w packages/core -- onboarding-headless-state
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as detect from '../../src/detect/detect';
import { resolveOnboardingState } from '../../src/detect/index';
import type { OnboardingState } from '../../src/detect/index';

const DISMISS_KEY = 'beacio_dismiss_until';
const RETURN_KEY = 'beacio_return';

/** The required config (sentinel empty strings — no optional args on the surface). */
const CONFIG = { operatorName: 'Acme Audio' };

function clearMarkers(): void {
  delete document.documentElement.dataset.beacioExtension;
  delete document.documentElement.dataset.beacioInstalled;
  try {
    delete (window as unknown as { __beacio?: unknown }).__beacio;
  } catch {
    /* noop */
  }
  try {
    delete (navigator as unknown as { beacio?: unknown }).beacio;
  } catch {
    /* noop */
  }
}

function setBluetooth(value: unknown): void {
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value });
}

function clearBluetooth(): void {
  try {
    delete (navigator as unknown as { bluetooth?: unknown }).bluetooth;
  } catch {
    /* noop */
  }
}

function clearBeacioStorage(): void {
  try {
    localStorage.removeItem(RETURN_KEY);
    localStorage.removeItem(DISMISS_KEY);
  } catch {
    /* noop */
  }
}

/**
 * Trip the REQ-SDK-17 best-effort Private-Browsing heuristic: make a
 * localStorage.setItem write-probe throw (the classic iOS Private-mode zero-quota
 * QuotaExceededError). Spy restored in afterEach via restoreAllMocks.
 */
function makeStorageWriteThrow() {
  const proto = Object.getPrototypeOf(window.localStorage) as Storage;
  return vi.spyOn(proto, 'setItem').mockImplementation(() => {
    throw new DOMException('exceeded the quota', 'QuotaExceededError');
  });
}

/**
 * The iOS Home Screen web-app environment: the standalone UA drops the
 * `Version/` and `Safari/` tokens, and WebKit reports `navigator.standalone`. Both
 * are restored in afterEach (own configurable props over the jsdom prototype).
 */
const IOS_HOME_SCREEN_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

/** The SAME iPhone in a normal Safari TAB — the control for the premise above. */
const IOS_SAFARI_TAB_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function pretendHomeScreenWebApp(): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => IOS_HOME_SCREEN_UA });
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
}

function pretendSafariTab(): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => IOS_SAFARI_TAB_UA });
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: false });
}

function clearHomeScreenWebApp(): void {
  try {
    delete (navigator as unknown as { userAgent?: unknown }).userAgent;
  } catch {
    /* noop */
  }
  try {
    delete (navigator as unknown as { standalone?: unknown }).standalone;
  } catch {
    /* noop */
  }
}

/**
 * Compile-time exhaustiveness proof: the union is CLOSED to exactly these seven
 * kinds. An 8th kind (or a removed kind) breaks `_exhaustive: never`. This is the
 * "discriminated union + switch, no scattered undefined checks" contract rendered
 * as code an integrator would write to draw their own prompt.
 */
function label(state: OnboardingState): string {
  switch (state.kind) {
    case 'unsupported':
      return 'unsupported';
    case 'home-screen-web-app':
      return 'home-screen-web-app';
    case 'not-installed':
      return 'not-installed';
    case 'installed-inactive':
      return 'installed-inactive';
    case 'denied':
      return 'denied';
    case 'private-browsing':
      return 'private-browsing';
    case 'ready':
      return 'ready';
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

describe('REQ-OPT-P2.4 resolveOnboardingState — tier-3 headless funnel state (zero-DOM)', () => {
  beforeEach(() => {
    clearMarkers();
    clearBeacioStorage();
    document.body.innerHTML = '';
    clearBluetooth();
    clearHomeScreenWebApp();
    // The classifier's marker input is the detect.ts derivation (initBeacio awaits
    // getExtensionInstallState); pin it so the ROUTING decision is what's under test.
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    // Default platform: iOS Safari (the funnel the states describe). Overridden for
    // the 'unsupported' case.
    vi.spyOn(detect, 'isIOSSafari').mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearMarkers();
    clearBluetooth();
    clearHomeScreenWebApp();
    clearBeacioStorage();
    document.body.innerHTML = '';
  });

  // ── Union correctness across every simulated environment ───────────────────

  it('non-iOS-Safari → { kind: "unsupported" } (the isIOSSafari early-return)', async () => {
    (detect.isIOSSafari as Mock).mockReturnValue(false);

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('unsupported');
    expect(label(state)).toBe('unsupported');
  });

  it('iOS + no markers → { kind: "not-installed" } carrying the id-form install URL + return link', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('not-installed');
    if (state.kind !== 'not-installed') {throw new Error('narrowing guard');}
    // The integrator wires state.installUrl to its OWN "Get the app" button — it MUST
    // be the id-form App Store URL (REQ-SDK-12 AC4): no /app/<slug>/id name segment
    // that could 404 if Apple's slug differs from "beacio".
    const url = new URL(state.installUrl);
    expect(url.hostname).toBe('apps.apple.com');
    expect(state.installUrl).toContain('id6761301368');
    expect(state.installUrl).not.toMatch(/\/app\/[^/]+\/id/);
    // No campaign token (ct/mt) and no operator identity on the App Store link.
    expect(url.search).toBe('');
    // The tappable "return to your page" affordance — the link.beacio.com/return form.
    expect(state.returnLink).toContain('https://link.beacio.com/return?url=');
    expect(state.returnLink).toContain(encodeURIComponent(window.location.href));
  });

  it('iOS + installed-inactive marker → { kind: "installed-inactive" } carrying a branded setup URL', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('installed-inactive');

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('installed-inactive');
    if (state.kind !== 'installed-inactive') {throw new Error('narrowing guard');}
    // The guided setup deep-link threads the operator identity + return origin so
    // /setup renders "Return to Acme Audio" instead of generic copy.
    expect(state.setupUrl).toContain('beacio.com/setup');
    expect(state.setupUrl).toContain(`operatorName=${encodeURIComponent('Acme Audio')}`);
    expect(state.setupUrl).toContain('return=');
    // Exactly these two keys: one /setup for every platform, no extra parameter.
    expect([...new URL(state.setupUrl).searchParams.keys()]).toEqual(['operatorName', 'return']);
    expect(state.returnLink).toContain('https://link.beacio.com/return?url=');
  });

  it('iOS + active markers + getAvailability()===false → { kind: "denied" } (per-origin block)', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('active');
    setBluetooth({ getAvailability: async () => false });

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('denied');
    if (state.kind !== 'denied') {throw new Error('narrowing guard');}
    // The denied guidance points the integrator at the same guided /setup help page.
    expect(state.setupUrl).toContain('beacio.com/setup');
    expect(state.returnLink).toContain('https://link.beacio.com/return?url=');
  });

  it('iOS + active markers + getAvailability()===true → { kind: "ready" } (origin granted)', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('active');
    setBluetooth({ getAvailability: async () => true });

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('ready');
    expect(label(state)).toBe('ready');
  });

  it('iOS + no markers + localStorage write-probe throws → { kind: "private-browsing" }', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    makeStorageWriteThrow();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('private-browsing');
    if (state.kind !== 'private-browsing') {throw new Error('narrowing guard');}
    expect(state.returnLink).toContain('https://link.beacio.com/return?url=');
  });

  it('Private-Browsing WINS over a marker-suppressed denied surface (routing order preserved)', async () => {
    // Both dead ends present at once: initBeacio routes PB first (extensions are
    // globally inert, so per-origin signals are unreliable). resolveOnboardingState
    // must reproduce that precedence, not the denied branch.
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    setBluetooth({ getAvailability: async () => false });
    makeStorageWriteThrow();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('private-browsing');
  });

  // ── the standalone Home Screen web app dead end ───────────────────

  it('iOS + no markers + standalone → { kind: "home-screen-web-app" } carrying the page URL + x-safari- link', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    pretendHomeScreenWebApp();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('home-screen-web-app');
    if (state.kind !== 'home-screen-web-app') {throw new Error('narrowing guard');}
    expect(label(state)).toBe('home-screen-web-app');
    // The integrator renders the plain address as a copy/paste fallback (the
    // x-safari- scheme can silently no-op inside a web app) …
    expect(state.pageUrl).toBe(window.location.href);
    // … next to the tappable escape hatch back into a real Safari tab.
    expect(state.openInSafariUrl).toBe(`x-safari-${window.location.href}`);
    expect(state.openInSafariUrl.startsWith('x-safari-http')).toBe(true);
  });

  // Two cases, mirroring the DOM twin's AC4 / AC4b split for the same reason: the
  // PB probe is evaluated BEFORE isOriginDenied(), so one combined case can only
  // ever prove precedence over the FIRST competitor — remove the Home Screen branch and it
  // resolves to 'private-browsing', never to 'denied'.
  it('standalone WINS over the Private-Browsing probe (the FIRST competitor)', async () => {
    // Standalone goes first: it is a deterministic boolean API, not a heuristic, and
    // "open a normal tab" is impossible inside a web app — "open this page in Safari"
    // subsumes that recovery.
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    makeStorageWriteThrow();
    pretendHomeScreenWebApp();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('home-screen-web-app');
    expect(state.kind).not.toBe('private-browsing');
  });

  it('standalone WINS over getAvailability()===false (the denied surface, PB probe NOT tripped)', async () => {
    // No makeStorageWriteThrow(): localStorage writes succeed, so the PB probe is
    // false and the marker-suppressed 'denied' branch is what standalone must beat.
    // Mutation proof: with the Home Screen branch removed this case resolves to 'denied'.
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    setBluetooth({ getAvailability: async () => false });
    pretendHomeScreenWebApp();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('home-screen-web-app');
    expect(state.kind).not.toBe('denied');
  });

  it('CONTROL: standalone + ACTIVE markers + getAvailability()===true → { kind: "ready" }', async () => {
    // The active-marker branch still wins. If Apple ever ships extensions inside
    // Home Screen web apps, a working page must NOT be downgraded to the diagnosis.
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('active');
    setBluetooth({ getAvailability: async () => true });
    pretendHomeScreenWebApp();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('ready');
    expect(label(state)).toBe('ready');
  });

  it('a Home Screen UA with NO Safari/ token + standalone → the diagnosis, NOT "unsupported"', async () => {
    // The Home Screen regression in one assertion: iOS strips the `Safari/` token in a
    // Home Screen web app, so isIOSSafari() is FALSE and the early-return used to
    // swallow the page as a generic unsupported browser. The standalone guard has
    // to run BEFORE that return, gated on the iOS-device test alone.
    (detect.isIOSSafari as Mock).mockReturnValue(false);
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    pretendHomeScreenWebApp();

    const state = await resolveOnboardingState(CONFIG);

    expect(state.kind).toBe('home-screen-web-app');
    expect(state.kind).not.toBe('unsupported');
  });

  it('PREMISE: the REAL isIOSSafari() is false under the Home Screen UA, true in a tab', () => {
    // Every other `it` in this suite gets isIOSSafari() from the beforeEach spy, so
    // the UA constants above would be decorative and the load-bearing Home Screen premise
    // — iOS strips BOTH the `Version/` and `Safari/` tokens in a standalone web app,
    // which is exactly why the diagnosis cannot be gated on isIOSSafari() — would be
    // asserted nowhere. Drop the spy and exercise the REAL derivation against both
    // UAs of the same iPhone.
    (detect.isIOSSafari as Mock).mockRestore();

    pretendHomeScreenWebApp();
    expect(detect.isIOSSafari()).toBe(false);

    // CONTROL: the token-carrying tab UA is still recognised, so the `false` above
    // is the missing `Safari/` token and not a broken predicate.
    pretendSafariTab();
    expect(detect.isIOSSafari()).toBe(true);
  });

  // ── Zero-DOM guarantee (tier-3: NO beacio chrome) ──────────────────────────

  it('resolving the state injects ZERO DOM — no beacio banner, empty body', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('installed-inactive');

    await resolveOnboardingState(CONFIG);

    expect(document.body.children.length).toBe(0);
    expect(document.getElementById('beacio-banner')).toBeNull();
  });

  it('resolving the "not-installed" state also injects ZERO DOM', async () => {
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');

    await resolveOnboardingState(CONFIG);

    expect(document.body.children.length).toBe(0);
    expect(document.getElementById('beacio-banner')).toBeNull();
  });
});
