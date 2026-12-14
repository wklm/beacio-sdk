// REQ-NAT-01: the canonical event-name map — the sheet's live teardown listens on
// BOTH the package-lifecycle READY ('beacio:ready') and the extension's in-page
// handshake EXTENSION_READY ('beacio:extension:ready'), sourced from the single
// source of truth so neither literal can drift (events.test.ts is the control).
import { BEACIO_EVENTS } from '../../events';
import { isExtensionActive, dismissShort, dismiss } from '../install-state';
import { redirectToOnboarding } from './navigation';

// REQ-SDK-03 AC4: the install sheet is a LIVE affordance. The irreducibly-manual
// iOS-26 enable step (project_ios26_safari_extension_settings_readonly) happens
// OUTSIDE the page in Settings, so a visible sheet must re-check on foreground
// return + on the extension's READY signal and remove itself the moment the
// extension goes active — with no manual reload. These mirror the canonical
// names: the active DOM marker the content script sets (detect.ts hasActiveMarker)
// and BEACIO_EVENTS.READY dispatched by initBeacio (index.ts:114).
const READY_EVENT = BEACIO_EVENTS.READY;

// REQ-NAT-01 regression fix (2026-07-21): READY alone is DEAF to same-load late
// activation. 'beacio:ready' is dispatched ONLY by initBeacio's active path — a
// path that, by construction, never ran in the page-load that rendered this
// non-active sheet — and visibilitychange never fires while Safari stays
// foregrounded. On a cold-appex first load the injected polyfill announces
// itself AFTER detect's 2s window via its OWN in-page handshake event
// (BEACIO_EVENTS.EXTENSION_READY, the same seam observeInstallState awaits), so
// the sheet must ALSO listen there or it sits over the operator's app forever
// and swallows the Connect tap (hardware-observed on an integrating app).
const EXTENSION_READY_EVENT = BEACIO_EVENTS.EXTENSION_READY;

// Bounded foreground re-check poll, modeled on website-src/scripts/setup-verify.js
// (PING_ATTEMPTS/PING_INTERVAL_MS): a capped number of attempts so we never leave
// a live timer running for battery safety if activation never happens.
const RECHECK_ATTEMPTS = 5;

const RECHECK_INTERVAL_MS = 300;

// REQ-SDK-03 AC4/AC5: wire the LIVE lifecycle synchronously (not deferred to
// rAF) so a foreground return / READY signal that lands in the same tick — e.g.
// the content script setting the active marker the instant the sheet renders —
// still tears the sheet down. Each listener and the bounded poll are unwound by
// detachLifecycle() so nothing keeps firing after the sheet is gone (battery).
//
// REQ-PRD-08 AC3 (2026-07-21 device evidence): a `forceShow: true` sheet is a
// USER-INITIATED recovery gesture ("Can't connect?" / the E2E selector-liveness
// control) — the user explicitly asked for the guidance even though the markers
// may already read 'active', so the automatic self-clearing lifecycle is
// SKIPPED for it (on hardware it removed the requested sheet in the same tick,
// rendering the affordance blank). The explicit dismiss controls and the
// reload re-check remain the ways a forced sheet leaves the page.
export function mountSheet(
  overlay: HTMLElement,
  persistent: boolean,
  onboardingUrl: string,
  operatorName: string,
  dismissDays: number,
): void {
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let detached = false;

  function detachLifecycle(): void {
    detached = true;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    window.removeEventListener(READY_EVENT, onReady);
    window.removeEventListener(EXTENSION_READY_EVENT, onExtensionReady);
    document.removeEventListener('visibilitychange', onVisibility);
  }

  // AC5: the extension went active — drop the sheet with no manual reload. The
  // once-only "you can scan now" toast is the caller's job (initBeacio re-derives
  // 'active' on the next load); here we just clear the stale guidance.
  function clearIfActive(): boolean {
    if (!isExtensionActive()) {return false;}
    detachLifecycle();
    overlay.remove();
    return true;
  }

  function onReady(): void {
    clearIfActive();
  }

  // REQ-NAT-01: the injected polyfill just announced it is live in THIS page-load
  // (cold-appex late activation — the scenario READY structurally cannot cover).
  // The active marker normally lands in the same tick as the event; when the
  // ordering races, the bounded re-check absorbs it (battery-safe, capped).
  function onExtensionReady(): void {
    if (clearIfActive()) {return;}
    startBoundedRecheck();
  }

  // AC4: bounded ping-style re-check on foreground return, modeled on
  // setup-verify.js startPingLoop — capped attempts, fully torn down when it
  // gives up so no timer survives if activation never happens.
  function startBoundedRecheck(): void {
    if (detached || pollTimer !== null) {return;}
    let attempts = 0;
    const tick = (): void => {
      pollTimer = null;
      if (detached) {return;}
      if (clearIfActive()) {return;}
      attempts += 1;
      if (attempts >= RECHECK_ATTEMPTS) {return;} // give up; leave no live timer
      pollTimer = setTimeout(tick, RECHECK_INTERVAL_MS);
    };
    tick();
  }

  function onVisibility(): void {
    if (document.visibilityState !== 'visible') {return;}
    // Immediate check (the marker may already be set), then a short bounded poll
    // to absorb the content-script/injected.js activation race on return.
    if (clearIfActive()) {return;}
    startBoundedRecheck();
  }

  if (!persistent) {
    window.addEventListener(READY_EVENT, onReady);
    window.addEventListener(EXTENSION_READY_EVENT, onExtensionReady);
    document.addEventListener('visibilitychange', onVisibility);
  }
  requestAnimationFrame(() => {
    overlay.querySelector('#bc-install')?.addEventListener('click', () => {
      redirectToOnboarding(onboardingUrl, operatorName);
    });
    overlay.querySelector('#bc-reload')?.addEventListener('click', () => {
      // AC3: re-check after the user changed Settings, without manual navigation.
      // If the extension is already active, drop the sheet in place; otherwise
      // reload so getExtensionInstallState() re-runs against fresh markers.
      if (clearIfActive()) {return;}
      window.location.reload();
    });
    // REQ-PRD-08 (AC1): "Not now" is a SOFT dismissal — suppress the passive banner
    // for one day only, not the full dismissDays window, so an interested user is
    // not silenced for a fortnight by one reflexive tap.
    overlay.querySelector('#bc-dismiss')?.addEventListener('click', () => {
      detachLifecycle();
      overlay.remove();
      dismissShort();
    });
    // REQ-PRD-08 (AC1): the EXPLICIT "Don't show again" opt-out — the LONG
    // (dismissDays, default 14) suppression. Only this deliberate control earns
    // the long silence.
    overlay.querySelector('#bc-dont-show')?.addEventListener('click', () => {
      detachLifecycle();
      overlay.remove();
      dismiss(dismissDays);
    });
    // Backdrop tap is incidental, like "Not now" → soft dismissal.
    overlay.querySelector('#beacio-overlay')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).id === 'beacio-overlay') {
        detachLifecycle();
        overlay.remove();
        dismissShort();
      }
    });
  });

  document.body.append(overlay);
  // The sheet may render into an already-active page (marker set before init ran);
  // clear immediately so we never show stale guidance over a working extension.
  // A forced (user-initiated) sheet is exempt — see the `persistent` note above.
  if (!persistent) {clearIfActive();}
}
