// @vitest-environment-options {"url":"https://beacio.com/try?demoDebug=1"}
import { afterEach, beforeEach, describe, expect, it, vi, detect, isIOSHomeScreenWebApp, removeInstallBanner, EN_STRINGS, initBeacio, BEACIO_EVENTS, bannerEl, bannerState, bannerText, clearBeacioStorage, setBluetooth, clearBluetooth, makeStorageWriteThrow, pretendHomeScreenWebApp, pretendDesktopStandalone, clearStandalone, setClipboard, clearClipboard } from './__testsupport__/home-screen-web-app.fixtures';
import type { Mock } from './__testsupport__/home-screen-web-app.fixtures';

describe('initBeacio routes the Home Screen web-app dead end (DOM twin)', () => {
  beforeEach(() => {
    clearBeacioStorage();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.beacioExtension;
    delete document.documentElement.dataset.beacioInstalled;
    clearBluetooth();
    clearStandalone();
    clearClipboard();
    // Inside a web app the extension is inert, so the markers read 'not-installed'
    // — exactly the input that produces today's misleading install sheet. Pin it so
    // the ROUTING decision is the only thing under test (AC3 overrides).
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('not-installed');
    // Default TRUE so AC1 proves standalone wins on its own merits; AC5 flips it to
    // false, which is what the real standalone UA actually produces.
    vi.spyOn(detect, 'isIOSSafari').mockReturnValue(true);
  });
  afterEach(() => {
    removeInstallBanner();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    clearBluetooth();
    clearStandalone();
    clearClipboard();
    clearBeacioStorage();
  });

  // ── AC1: the sheet is the DIAGNOSIS, not the install loop ───────────────────
  it('AC1: renders the home-screen-web-app sheet with the x-safari- CTA and no install loop', async () => {
    pretendHomeScreenWebApp();
    await initBeacio({
      operatorName: 'Acme Audio'
    });
    expect(bannerEl()).not.toBeNull();
    expect(bannerState()).toBe('home-screen-web-app');
    expect(bannerState()).not.toBe('not-installed');
    // The diagnosis names the dead end and the recovery …
    expect(bannerText()).toMatch(/home screen web app/i);
    expect(bannerText()).toMatch(/safari/i);
    // … the CTA is the x-safari- escape hatch built from THIS page's https URL …
    const cta = bannerEl()!.querySelector<HTMLAnchorElement>('#bc-open-safari');
    expect(cta).not.toBeNull();
    const href = cta!.getAttribute('href') || '';
    expect(href.startsWith('x-safari-https://')).toBe(true);
    expect(href).toBe(`x-safari-${window.location.href}`);
    // … with the copy/paste fallback line (x-safari- can silently no-op) …
    const fallback = bannerEl()!.querySelector('#bc-open-safari-fallback');
    expect(fallback).not.toBeNull();
    expect((fallback!.textContent || '').replaceAll(/\s+/g, ' ')).toContain(window.location.href);
    // … and it is NOT the install sheet: no install CTA, no App Store link.
    expect(bannerEl()!.querySelector('#bc-install')).toBeNull();
    const appStore = Array.from(bannerEl()!.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(a => /apps\.apple\.com/.test(a.getAttribute('href') || ''));
    expect(appStore).toHaveLength(0);
    // Empty step strip: the action is "open it in Safari", not a Settings walkthrough.
    expect(bannerEl()!.querySelectorAll('.bc-step')).toHaveLength(0);
  });

  // ── AC2: the same events/callbacks Private Browsing reuses (no new API) ─────
  it('AC2: dispatches beacio:notinstalled and calls onNotInstalled (mirrors private-browsing)', async () => {
    pretendHomeScreenWebApp();
    let notInstalledEvents = 0;
    const onEvent = (): void => {
      notInstalledEvents += 1;
    };
    window.addEventListener(BEACIO_EVENTS.NOT_INSTALLED, onEvent);
    let callbackCalls = 0;
    try {
      await initBeacio({
        operatorName: 'Acme Audio',
        onNotInstalled: () => {
          callbackCalls += 1;
        }
      });
    } finally {
      window.removeEventListener(BEACIO_EVENTS.NOT_INSTALLED, onEvent);
    }
    expect(notInstalledEvents).toBe(1);
    expect(callbackCalls).toBe(1);
    // …fired from the DIAGNOSIS branch, not the generic install one (which also
    // dispatches NOT_INSTALLED — without this the assertions above pass vacuously).
    expect(bannerState()).toBe('home-screen-web-app');
  });

  // ── AC3: an ACTIVE extension still wins (the forward-compatible control) ────
  it('AC3: standalone + ACTIVE markers → beacio:ready and NO diagnosis sheet', async () => {
    pretendHomeScreenWebApp();
    vi.spyOn(detect, 'getExtensionInstallState').mockResolvedValue('active');
    let readyEvents = 0;
    const onReady = (): void => {
      readyEvents += 1;
    };
    window.addEventListener(BEACIO_EVENTS.READY, onReady);
    try {
      await initBeacio({
        operatorName: 'Acme Audio'
      });
    } finally {
      window.removeEventListener(BEACIO_EVENTS.READY, onReady);
    }

    // If Apple ever ships extensions inside web apps, a working page is never
    // downgraded to the diagnosis.
    expect(readyEvents).toBe(1);
    expect(bannerState()).not.toBe('home-screen-web-app');
    expect(document.getElementById('bc-open-safari')).toBeNull();
  });

  // ── AC4: standalone outranks BOTH non-active refinements ────────────────────
  // Split into two cases ON PURPOSE. `isPrivateBrowsingBestEffort()` runs BEFORE
  // `isOriginDenied()` in initBeacio, so a single case that trips the write-probe
  // AND getAvailability()===false can only ever prove the FIRST competitor:
  // delete the Home Screen branch and it lands on 'private-browsing', never on 'denied',
  // which would make a `not.toBe('denied')` assertion pass vacuously. AC4b removes
  // the write-probe so 'denied' is the branch that actually competes.
  it('AC4: standalone wins over the Private-Browsing probe (the FIRST competitor)', async () => {
    pretendHomeScreenWebApp();
    makeStorageWriteThrow();
    await initBeacio({
      operatorName: 'Acme Audio'
    });
    expect(bannerState()).toBe('home-screen-web-app');
    // That recovery is unreachable inside a web app: there are no tabs to reopen in.
    expect(bannerState()).not.toBe('private-browsing');
  });
  it('AC4b: standalone wins over the marker-suppressed denied surface (PB probe NOT tripped)', async () => {
    pretendHomeScreenWebApp();
    // No makeStorageWriteThrow() here: localStorage writes succeed, so the PB probe
    // is false and `isOriginDenied()` is the branch standalone has to beat. Mutation
    // proof: with the Home Screen branch removed this case renders the 'denied' sheet.
    setBluetooth({
      getAvailability: async () => false
    });
    await initBeacio({
      operatorName: 'Acme Audio'
    });
    expect(bannerState()).toBe('home-screen-web-app');
    // The Page Menu → "Allow on Every Website" gesture does not exist inside a web app, so the
    // denied guidance would be a dead end; "open this page in Safari" subsumes it.
    expect(bannerState()).not.toBe('denied');
  });

  // ── AC5: the Home Screen defect itself — isIOSSafari() is FALSE in a web app ───────
  it('AC5: routes even though isIOSSafari() is false (the standalone UA has no Safari token)', async () => {
    pretendHomeScreenWebApp();
    (detect.isIOSSafari as Mock).mockReturnValue(false);
    await initBeacio({
      operatorName: 'Acme Audio'
    });

    // Today this returns at the isIOSSafari() guard and the page gets NOTHING.
    expect(bannerEl()).not.toBeNull();
    expect(bannerState()).toBe('home-screen-web-app');
  });

  // ── AC6: the guard is widened for iOS ONLY, never for desktop PWAs ─────────
  it('AC6: a non-iOS standalone PWA renders nothing (the guard did not widen off-iOS)', async () => {
    pretendDesktopStandalone();
    (detect.isIOSSafari as Mock).mockReturnValue(false);
    const setItemSpy = makeStorageWriteThrow();
    await initBeacio({
      operatorName: 'Acme Audio'
    });
    expect(isIOSHomeScreenWebApp(navigator, window)).toBe(false);
    expect(bannerEl()).toBeNull();
    // The PB write-probe stays gated behind the platform guard on desktop.
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  // ── AC7: ONE unambiguous recovery — no second, CONTRADICTORY paste instruction ─
  it('AC7: suppresses the round-trip footer, so the only address to copy is the page address', async () => {
    pretendHomeScreenWebApp();
    const writeText = setClipboard();
    await initBeacio({
      operatorName: 'Acme Audio'
    });
    const el = bannerEl()!;
    expect(bannerState()).toBe('home-screen-web-app');
    // The "Return to {operator}" link is GONE. getReturnContext()
    // is read BEFORE saveReturnContext() writes, so on a first render its href is the
    // CURRENT href — inside a web app that link would just reload the still-broken
    // web app, i.e. re-enter the very loop this state exists to break.
    expect(el.querySelector('#bc-return')).toBeNull();
    expect(bannerText()).not.toContain(EN_STRINGS.returnCta.replace('{operator}', 'Acme Audio'));
    // …and so is the "link also copied — paste it into Safari" hint, which would sit
    // beside a return link that is NOT the address the diagnosis prints two lines
    // above it. The fallback line is now the ONLY `.bc-cb` caption.
    expect(bannerText()).not.toContain(EN_STRINGS.clipboardHint.replace('{operator}', 'Acme Audio'));
    expect(Array.from(el.querySelectorAll('.bc-cb')).map(p => p.id)).toEqual(['bc-open-safari-fallback']);
    // The clipboard is left ALONE: the fallback line asks the USER to copy the
    // address, so no automatic writeText runs behind that instruction.
    expect(writeText).not.toHaveBeenCalled();
  });

  // ── AC8: the control — suppression is PER-STATE, not a whole-sheet amputation ──
  it('AC8: control — the private-browsing sheet keeps the return link and the clipboard write', async () => {
    makeStorageWriteThrow();
    const writeText = setClipboard();
    await initBeacio({
      operatorName: 'Acme Audio'
    });

    // Same footer, same clipboard behaviour as before this change: only the
    // 'home-screen-web-app' arm opts out, and it opts out because its recovery LEAVES
    // this page rather than coming back to it.
    expect(bannerState()).toBe('private-browsing');
    expect(bannerEl()!.querySelector('#bc-return')).not.toBeNull();
    expect(bannerText()).toContain(EN_STRINGS.returnCta.replace('{operator}', 'Acme Audio'));
    expect(writeText).toHaveBeenCalledTimes(1);
    // What is pasted into Safari is the page address, not link.beacio.com/return.
    expect(writeText.mock.calls[0][0]).toBe(window.location.href);
  });

  // ── AC9: the always-visible address must WRAP (jsdom has no layout → pin the CSS) ─
  it('AC9: the fallback address line carries its own wrapping rule (no sideways scroll)', async () => {
    pretendHomeScreenWebApp();
    await initBeacio({
      operatorName: 'Acme Audio'
    });
    const css = bannerEl()!.querySelector('style')!.textContent || '';
    const rule = /#bc-open-safari-fallback\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    const decls = rule![1].replaceAll(/\s+/g, '');
    // A URL is ONE unbreakable token under the default `overflow-wrap: normal`, and
    // #bc-s declares only overflow-y (so overflow-x computes to auto). Without these
    // two declarations a realistic 73-character integrator URL overruns the 380px content
    // box of a 390px phone viewport and the sheet scrolls sideways — defeating the one
    // recovery this state says always works. jsdom does no layout, so the RULE is the
    // only thing a unit test can pin; the 390px arm lives in the Playwright spec.
    expect(decls).toContain('overflow-wrap:anywhere');
    expect(decls).toContain('word-break:break-all');
  });

  // ── AC10: `banner: { mode: 'banner' }` must not reopen the install loop ─────
  // The lightweight BAR renders one thing and one thing only: "Enable Bluetooth"
  // + an install CTA that redirects to the App Store funnel. It never reads
  // `state`, so before this assertion an integrator who opted into the bar
  // (`initBeacio({ banner: { mode: 'banner' } })`) handed every Home Screen
  // web app an "install it again" button — the exact Home Screen loop this state exists
  // to break, and one the pre-branch `isIOSSafari()` guard used to hide by
  // no-oping entirely. The diagnosis therefore OUTRANKS the presentation choice:
  // this one state is always the sheet, whatever `mode` says.
  it('AC10: mode:"banner" still renders the DIAGNOSIS sheet, never the install bar', async () => {
    pretendHomeScreenWebApp();
    await initBeacio({
      operatorName: 'Acme Audio',
      banner: {
        mode: 'banner'
      }
    });
    const el = bannerEl();
    expect(el).not.toBeNull();
    // Not the bar: no install CTA, no bar title, no bar close button.
    expect(el!.querySelector('#beacio-banner-install')).toBeNull();
    expect(bannerText()).not.toContain(EN_STRINGS.barTitle);
    expect(el!.querySelector('#beacio-banner-close')).toBeNull();
    // …but the full sheet, with the same guarantees AC1/AC7 pin for the default mode.
    expect(bannerState()).toBe('home-screen-web-app');
    expect(bannerText()).toMatch(/home screen web app/i);
    const cta = el!.querySelector<HTMLAnchorElement>('#bc-open-safari');
    expect(cta).not.toBeNull();
    expect(cta!.getAttribute('href')).toBe(`x-safari-${window.location.href}`);
    expect(el!.querySelector('#bc-return')).toBeNull();
  });

  // ── AC10b: the control — the bar is NOT amputated, only this one state opts out ─
  it('AC10b: control — mode:"banner" on not-installed still renders the lightweight bar', async () => {
    // No pretendHomeScreenWebApp(): a plain iOS Safari TAB, where the install bar
    // is the correct, requested affordance. Without this case AC10 would pass just
    // as well if `mode: 'banner'` had been deleted outright.
    await initBeacio({
      operatorName: 'Acme Audio',
      banner: {
        mode: 'banner'
      }
    });
    const el = bannerEl();
    expect(el).not.toBeNull();
    expect(el!.querySelector('#beacio-banner-install')).not.toBeNull();
    expect(bannerText()).toContain(EN_STRINGS.barTitle);
    // The bar is stateless chrome — it never stamps the sheet's funnel marker.
    expect(bannerState()).toBeUndefined();
    expect(el!.querySelector('#bc-open-safari')).toBeNull();
  });
});
