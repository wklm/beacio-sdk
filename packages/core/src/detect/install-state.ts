/**
 * REQ-SDK-12: the framework-agnostic, ZERO-DOM headless onboarding primitive for
 * vanilla-JS integrators (a vanilla JS + jQuery app cannot use
 * the React wizard; the only vanilla option before this — showInstallBanner —
 * injects beacio chrome).
 *
 * This is the SINGLE shared derivation of install state + the return-link and
 * dismissal bookkeeping. Before this module the same marker logic was duplicated
 * THREE ways (detect.ts resolveInstallState, react-sdk ExtensionDetector
 * readInstallState, banner.ts isExtensionActiveNow) and the return-link/dismissal
 * helpers were module-private in banner.ts, exported nowhere. Now:
 *   - detect.ts and the react-sdk ExtensionDetector consume getInstallState()
 *     (AC1 "the detection logic is SHARED, not duplicated").
 *   - banner.ts consumes saveReturnContext / getReturnContext / isDismissed /
 *     dismiss from here (behavior + private call sites unchanged).
 *   - index.ts re-exports the headless surface so a classic <script> integrator can
 *     draw its OWN "Enable Bluetooth in Safari" card with no beacio pixels.
 *
 * NONE of these helpers inject DOM.
 *
 * REQ-SDK-02 (Part B) constraint: this module is reachable from the package-root
 * barrel, and `@beacio/core` is an OPTIONAL peer (it may be absent on a standalone
 * `npm i @beacio/detect`). So it must NOT hard-import core at module top level —
 * that throws at load. NOTE (W13-RECONCILE 2026-08-05): this used to cite
 * "optional-core.test.ts + no-toplevel-core-import.test.ts" as the guards.
 * NEITHER FILE HAS EVER EXISTED anywhere in the repo — the rule is enforced only
 * by the tsdown build shape plus the gzip tripwire in
 * `packages/core/tests/bundle-size-budget.test.ts` (a top-level core import would
 * blow the budget), which is indirect. Do not add a citation back until a test
 * with that name is actually written. The one core value it needs — the
 * EXTENSION_READY event name — is
 * inlined here and pinned to core's BeacioEventName union via a fully-erased
 * `import type` + `satisfies`, exactly like index.ts's BEACIO_EVENTS map: a name
 * that diverges from core's source of truth becomes a COMPILE error while no
 * runtime core load is required (events.test.ts is the seam-crossing control).
 */
// detect now lives INSIDE @beacio/core: the EXTENSION_READY event name is an
// intra-package import from core's canonical map (single source of truth).
import { BEACIO_EVENTS } from '../events';

/**
 * Where the user is in the irreducibly-manual iOS-26 setup funnel, derived purely
 * from the in-page markers the content script / injected polyfill set:
 *  - 'not-installed'      → no markers; the app is not installed
 *  - 'installed-inactive' → installed, but the Safari extension toggle is off
 *  - 'active'             → the polyfill is live on this page
 *
 * The shared shape consumed by detect.ts, the react-sdk ExtensionDetector, and
 * the headless API. (The per-site 'denied' refinement is NOT a marker state — it
 * is derived separately in initBeacio from navigator.bluetooth.getAvailability().)
 */
export type ExtensionInstallState = 'not-installed' | 'installed-inactive' | 'active';

/**
 * The in-page extension handshake event the injected polyfill dispatches when it
 * goes live. Sourced directly from core's canonical {@link BEACIO_EVENTS} map so
 * it cannot drift ('beacio:extension:ready').
 */
const EXTENSION_READY_EVENT = BEACIO_EVENTS.EXTENSION_READY;

/** localStorage keys — the SAME keys banner.ts has always used (back-compat). */
const DISMISS_KEY = 'beacio_dismiss_until';
const RETURN_KEY = 'beacio_return';
const RETURN_LINK_HOST = 'link.beacio.com';

/**
 * REQ-SDK-12 (AC4): the canonical id-form App Store URL for the public beacio app.
 * The id form survives the public App Store rename — pinning the banner CTA here
 * means no banner code path can hardcode a NAME slug (`/app/<slug>/id…`) that
 * would 404 or mislead if Apple's slug differs from "beacio". The slug-form URL is
 * a SEPARATE concern owned by the CDN/website surfaces; the SDK side uses the id
 * form only. Mac Safari gets the same URL: the Mac app is a universal purchase on
 * the same app record, so it opens the Mac App Store listing on a Mac.
 */
export const APP_STORE_URL = 'https://apps.apple.com/app/id6761301368';

// ─── Install-state markers (the single shared derivation) ────────────────────

/**
 * The field of `window.__beacio` that says the extension takes overlapping writes without response together.
 * The extension adds it to its page-visible state in src/extension/page/vendor-publish.ts. As with the `beacio:*`
 * event names (src/extension/event-name-parity.test.ts), the page side hand-codes the same literal; the
 * default-window tests publish the extension's state under this name.
 */
const WINDOWED_WRITES_FIELD = 'windowedWrites';

interface BeacioWindow extends Window {
  __beacio?: { status?: string } & { readonly [WINDOWED_WRITES_FIELD]?: unknown };
}

function hasWindowMarker(): boolean {
  return typeof window !== 'undefined' && (window as BeacioWindow).__beacio?.status === 'installed';
}

function hasNavigatorMarker(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as { beacio?: { __beacio?: boolean } };
  return Boolean(nav.beacio && nav.beacio.__beacio);
}

function hasInstallMarker(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.beacioInstalled === 'true';
}

function hasActiveMarker(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.beacioExtension === 'true';
}

/**
 * Synchronously read the current install state from the in-page markers. Pure,
 * zero-DOM, side-effect-free — the one accessor detect.ts, the react-sdk
 * ExtensionDetector, and the banner all share. A vanilla-JS integrator calls this
 * to decide whether to render its own "Enable Bluetooth in Safari" card.
 */
export function getInstallState(): ExtensionInstallState {
  if (hasNavigatorMarker() || hasActiveMarker()) {
    return 'active';
  }
  if (hasWindowMarker() || hasInstallMarker()) {
    return 'installed-inactive';
  }
  return 'not-installed';
}

/** True once the content script has flagged the extension active on this page. */
export function isExtensionActive(): boolean {
  return getInstallState() === 'active';
}

/**
 * True when the beacio extension is active on the page and says, with `window.__beacio.windowedWrites === true`,
 * that it takes overlapping writes without response together (the extension sets it in the release that does).
 * Read at each call. False with no window (server-side rendering), with any other value, and when reading a
 * marker throws: the caller then waits for each write, which is safe everywhere.
 */
export function extensionTakesWindowedWrites(): boolean {
  try {
    if (typeof window === 'undefined') {return false;}
    return (window as BeacioWindow).__beacio?.[WINDOWED_WRITES_FIELD] === true && isExtensionActive();
  } catch {
    return false;
  }
}

/**
 * REQ-SDK-12 (AC3): the headless detector. Resolves the CURRENT install state
 * immediately when it is already 'active' (markers set); otherwise it waits for
 * the in-page extension to announce itself via the canonical EXTENSION_READY
 * handshake ('beacio:extension:ready') — the seam the react-sdk ExtensionDetector
 * and the in-page polyfill already speak — and resolves 'active' when it fires.
 * Falls back to a final marker read after `timeoutMs`. Injects no DOM.
 *
 * This lets a vanilla-JS integrator await activation without polling and without any
 * beacio chrome: `const state = await observeInstallState();`.
 */
export function observeInstallState(timeoutMs = 3000): Promise<ExtensionInstallState> {
  const current = getInstallState();
  if (current === 'active' || typeof window === 'undefined') {
    return Promise.resolve(current);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (state: ExtensionInstallState): void => {
      if (settled) {return;}
      settled = true;
      window.removeEventListener(EXTENSION_READY_EVENT, onReady);
      clearTimeout(timer);
      resolve(state);
    };
    const onReady = (): void => finish('active');

    window.addEventListener(EXTENSION_READY_EVENT, onReady);
    const timer = setTimeout(() => finish(getInstallState()), timeoutMs);
  });
}

// ─── Dismissal frequency-capping (zero-DOM bookkeeping) ──────────────────────

/**
 * REQ-PRD-08 (AC5): the two suppression windows, written to the SAME DISMISS_KEY.
 *
 * - LONG (`DEFAULT_DISMISS_DAYS`) is the EXPLICIT "Don't show again" — the user
 *   deliberately opted out, so honour it for a fortnight.
 * - SHORT (`SHORT_DISMISS_DAYS`) is a soft "Not now" / backdrop tap: the user is
 *   interested-but-not-ready, not opted out.
 *
 * Why the long default is 14 and NOT longer where the page's device is a considered
 * purchase: its owner returns
 * over days/weeks while they actually receive and set up the hardware. The old
 * behaviour applied this 14-day silence to EVERY dismiss gesture, so one reflexive
 * "Not now" lost a returning visitor. We keep 14 ONLY for the explicit opt-out and make
 * the incidental dismiss a single day, so the passive on-load banner re-appears on
 * the next session while a force-show recovery path (banner.ts) always lets a
 * dismissed user re-open setup immediately. 14 stays the LONG default (configurable
 * via dismissDays) because an explicit opt-out should not nag the next day either.
 */
export const DEFAULT_DISMISS_DAYS = 14;
export const SHORT_DISMISS_DAYS = 1;

/** True while a prior dismissal is still inside its suppression window. */
export function isDismissed(): boolean {
  try {
    const until = localStorage.getItem(DISMISS_KEY);
    if (!until) {return false;}
    return Date.now() < Number.parseInt(until, 10);
  } catch {
    return false;
  }
}

/**
 * Suppress the prompt for `days` (default {@link DEFAULT_DISMISS_DAYS} = 14) — the
 * LONG, explicit "Don't show again" window. Named `dismiss` on the headless
 * surface; banner.ts calls it directly.
 */
export function dismiss(days = DEFAULT_DISMISS_DAYS): void {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now() + days * 86_400_000));
  } catch {
    /* noop */
  }
}

/**
 * REQ-PRD-08 (AC1): the SHORT, soft-dismissal primitive — a "Not now" / backdrop
 * tap suppresses the passive banner for {@link SHORT_DISMISS_DAYS} (1 day) only,
 * not the full fortnight, so an interested-but-not-ready user is not silenced for
 * two weeks. Writes the SAME DISMISS_KEY window as {@link dismiss}, just shorter.
 */
export function dismissShort(): void {
  dismiss(SHORT_DISMISS_DAYS);
}

// ─── Return-to-web-app context (zero-DOM; clipboard + localStorage) ──────────

/**
 * REQ-OPT-P2.4: the PURE, side-effect-free return-link builder — the
 * `https://link.beacio.com/return?url=<encoded current href>` form, with NO
 * localStorage write and NO clipboard copy. {@link saveReturnContext} stores
 * this exact string; the tier-3 headless resolveOnboardingState (index.ts)
 * embeds it in the funnel state so an integrator can render its OWN return affordance
 * without tripping those side effects. Falls back to the beacio.com origin when
 * window is absent (SSR).
 */
export function buildReturnLink(): string {
  const here = typeof window !== 'undefined' ? window.location.href : 'https://beacio.com';
  const returnPageURL = new URL(here);
  const returnLink = new URL(`https://${RETURN_LINK_HOST}/return`);
  returnLink.searchParams.set('url', returnPageURL.toString());
  return returnLink.toString();
}

/**
 * The PURE "escape hatch" builder for the iOS Home Screen web-app dead
 * end. `x-safari-<url>` is the WebKit scheme that hands a URL to Safari proper, so
 * a page trapped in a standalone web app (where Safari extensions never load) can
 * offer a single tap back into a real Safari tab
 * (project_safari_only_links — the same `x-safari-https://` form the website uses).
 *
 * Only http(s) is mapped; anything else (about:, file:, javascript:, a non-URL, or
 * the empty off-DOM page URL) returns the EMPTY-STRING sentinel rather than
 * undefined, so the caller's field stays required and a renderer can branch on
 * `=== ''` instead of an optionality check. Side-effect-free.
 *
 * The NORMALISED `url.href` is what gets the prefix, never the raw argument: this
 * is a public headless-API entry point taking an arbitrary string, and `new URL()`
 * happily parses forms WebKit's scheme handler would choke on —
 * 'https:beacio.com', 'HTTPS://beacio.com/', or an input with surrounding
 * whitespace would otherwise produce a malformed `x-safari-…` deep link.
 */
export function buildOpenInSafariUrl(pageUrl: string): string {
  try {
    const url = new URL(pageUrl);
    switch (url.protocol) {
      case 'https:':
      case 'http:':
        return `x-safari-${url.href}`;
      default:
        return '';
    }
  } catch {
    // Not a parseable absolute URL (including the '' off-DOM sentinel).
    return '';
  }
}

/**
 * Save the originating page and its return link (the
 * `https://link.beacio.com/return?url=<encoded current href>` form built by
 * {@link buildReturnLink}) in this website's localStorage for the round trip into Settings and
 * back, until {@link forgetReturnContext} removes them once the extension is active here (no
 * persistent-storage request: eslint/guard-rules/cdn-no-persist.mjs),
 * and best-effort copy the PLAIN page URL (pasted into Safari's address bar
 * the return link is not a universal link, and the api worker's /return redirect
 * drops `url`). Injects no DOM — an integrator surfaces the link in its OWN
 * card. Resolves true only once the clipboard write has succeeded (iOS
 * Safari refuses a write made without a user gesture), so a caller can announce
 * the copy only when it really happened.
 */
export async function saveReturnContext(): Promise<boolean> {
  if (typeof window === 'undefined') {return false;}
  const url = window.location.href;

  try {
    localStorage.setItem(
      RETURN_KEY,
      JSON.stringify({ url, returnLink: buildReturnLink(), timestamp: Date.now() })
    );
  } catch {
    /* noop */
  }
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * The extension is active on this website, so the visitor is back and setup
 * worked: the record {@link saveReturnContext} kept has done its job. initBeacio (index.ts) calls
 * this when it finds the extension active, or when the extension's ready event arrives later on
 * the page; the react InstallationWizard calls it the same way, for an app that never runs
 * initBeacio; the hosted script does the same (src/cdn/loader/detection.ts). Exported from
 * `@beacio/core/detect` with the other two, for an integrator that runs neither. Never throws.
 */
export function forgetReturnContext(): void {
  try {
    localStorage.removeItem(RETURN_KEY);
  } catch {
    /* noop: storage disabled, nothing was stored */
  }
}

/**
 * The originating page saved by {@link saveReturnContext}, as a VISIBLE, tappable
 * affordance — never relying on a silent clipboard write. Returns the current
 * href as a sensible fallback when nothing was saved.
 */
export function getReturnContext(): { url: string; returnLink: string } {
  const here = typeof window !== 'undefined' ? window.location.href : '';
  try {
    const raw = localStorage.getItem(RETURN_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { url?: string; returnLink?: string };
      const url = parsed.url || here;
      return { url, returnLink: parsed.returnLink || url };
    }
  } catch {
    /* noop */
  }
  return { url: here, returnLink: here };
}
