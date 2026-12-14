import { clearBeacioStorage, showForState } from './__testsupport__/banner-fixture';
import { describe, beforeEach, afterEach, vi, it, expect } from 'vitest';
import { removeInstallBanner } from '../../src/detect/banner';

/**
 * REQ-SDK-03: the DYNAMIC half — the install sheet is a LIVE affordance, not a
 * one-shot static render. The irreducibly-manual iOS-26 enable step
 * (project_ios26_safari_extension_settings_readonly) happens OUTSIDE the page in
 * Settings, so the visible sheet must (a) offer a "Reload page" control to
 * re-check after the user changes Settings, (b) re-check on foreground return
 * (visibilitychange) + on the BEACIO_EVENTS.READY signal using a BOUNDED poll
 * (battery safety — modeled on website-src/scripts/setup-verify.js), and
 * (c) remove itself the moment the extension goes active, with no manual reload.
 */
const BEACIO_READY_EVENT = 'beacio:ready';

function dispatchReady(): void {
  window.dispatchEvent(new CustomEvent(BEACIO_READY_EVENT));
}

function fireVisible(): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('REQ-SDK-03 install sheet is a live, self-clearing affordance', () => {
  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.beacioExtension;
  });

  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.beacioExtension;
    clearBeacioStorage();
    vi.useRealTimers();
  });

  // AC3: every non-active state must expose a dedicated "Reload page" RE-CHECK
  // control (so the user can re-check after changing Settings without manual
  // navigation). jsdom 26 makes window.location.reload un-spyable, so the durable
  // assertion is on the control's PRESENCE + WIRING: it is an actionable element
  // (button/anchor with an id, not just step prose) whose click triggers the live
  // re-check — proven by the marker-already-active → self-clear in AC4/AC5 below.
  it.each(['not-installed', 'installed-inactive', 'denied'])(
    'AC3: state %s renders a dedicated, actionable "Reload page" re-check control',
    (state) => {
      showForState(state);
      const el = document.getElementById('beacio-banner');
      expect(el).not.toBeNull();

      // An ACTIONABLE control whose own label is "reload" — not a step <li> that
      // merely contains the word "reload" ("Return and reload").
      const controls = Array.from(el!.querySelectorAll<HTMLElement>('button, a'));
      const reloadCtl = controls.find((c) => /reload/i.test((c.textContent || '').trim()));
      expect(reloadCtl).toBeDefined();
      // It must be a first-class interactive element, distinct from the step list.
      expect(['BUTTON', 'A']).toContain(reloadCtl!.tagName);
      expect(reloadCtl!.closest('.bc-steps, ol, li')).toBeNull();
    }
  );

  // AC4 + AC5: a visible installed-inactive sheet listens for activation and
  // removes itself when the extension goes active — no manual reload.
  it('AC4/AC5: installed-inactive sheet auto-removes when data-beacioExtension flips + READY fires', () => {
    showForState('installed-inactive');
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    // Simulate the user enabling the extension in Settings and returning: the
    // content script sets the active marker, page.js dispatches READY.
    document.documentElement.dataset.beacioExtension = 'true';
    dispatchReady();

    expect(document.getElementById('beacio-banner')).toBeNull();
  });

  it('AC4/AC5: installed-inactive sheet auto-removes on foreground return (visibilitychange) once active', () => {
    showForState('installed-inactive');
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    // Marker flips while the tab is backgrounded; the re-check happens when the
    // user foregrounds Safari again (visibilitychange), not via READY.
    document.documentElement.dataset.beacioExtension = 'true';
    fireVisible();

    expect(document.getElementById('beacio-banner')).toBeNull();
  });

  // AC4: the foreground re-check poll is BOUNDED — if the extension never goes
  // active, the sheet stays put AND no interval/timeout is left running (battery).
  it('AC4: the re-check poll is bounded and leaves no live timers when activation never happens', () => {
    vi.useFakeTimers();
    showForState('installed-inactive');
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    // Foreground return with NO active marker: the bounded poll runs and gives up.
    fireVisible();
    vi.advanceTimersByTime(60_000);

    // Still showing (never went active) and no leaked timer keeps firing.
    expect(document.getElementById('beacio-banner')).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  // REQ-NAT-01 regression (2026-07-21 device evidence): on the session-first load
  // the appex is COLD, so the injected polyfill announces itself AFTER detect's
  // 2s poll window — initBeacio renders the installed-inactive sheet, and then
  // the ONLY same-load activation signal is the extension's own in-page handshake
  // event BEACIO_EVENTS.EXTENSION_READY ('beacio:extension:ready'). The
  // package-lifecycle 'beacio:ready' can NEVER fire in that load (it is
  // dispatched solely by initBeacio's active path, which by construction did not
  // run), and visibilitychange never fires in a foregrounded Safari session — so
  // a sheet deaf to EXTENSION_READY sits over the operator's app forever and
  // swallows the Connect tap (the observed 60s chooser-row timeout).
  it('REQ-NAT-01: sheet tears down on the extension in-page handshake (beacio:extension:ready)', () => {
    showForState('installed-inactive');
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    // The polyfill goes live: it sets the active marker and dispatches its
    // OWN handshake event — NOT 'beacio:ready'.
    document.documentElement.dataset.beacioExtension = 'true';
    window.dispatchEvent(new CustomEvent('beacio:extension:ready'));

    expect(document.getElementById('beacio-banner')).toBeNull();
  });

  it('REQ-NAT-01: absorbs the handshake-before-marker ordering race via the bounded re-check', () => {
    vi.useFakeTimers();
    showForState('installed-inactive');
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    // Event arrives a beat before the marker write lands.
    window.dispatchEvent(new CustomEvent('beacio:extension:ready'));
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    document.documentElement.dataset.beacioExtension = 'true';
    vi.advanceTimersByTime(2000);

    expect(document.getElementById('beacio-banner')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
