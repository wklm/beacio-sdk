/**
 * REQ-SDK-03: per-site-DENIED wiring guard for @beacio/detect's initBeacio().
 *
 * The 'denied' state — extension enabled but this ORIGIN not granted "Allow
 * Every Website" — is the one funnel position the in-page flow can distinguish
 * but the install-state markers cannot: getExtensionInstallState() only returns
 * 'not-installed' | 'installed-inactive' | 'active' (detect.ts:17). The W3C
 * signal for it is `navigator.bluetooth` being DEFINED while
 * navigator.bluetooth.getAvailability() resolves false. REQ-SDK-03 AC2 requires
 * initBeacio() to derive that 'denied' refinement and forward it to the banner,
 * so the user sees the allow-on-every-website guidance
 * instead of the generic "install the app" sheet.
 *
 * Without this wiring the banner's 'denied' STATE_COPY branch is DEAD from the
 * zero-config initBeacio() entry point (only reachable if a caller hand-passes
 * state:'denied'). This test pins the derivation so it cannot silently regress.
 *
 * Strategy: stub ../src/detect (isIOSSafari -> true, getExtensionInstallState ->
 * 'active'), stub ../src/banner (showInstallBanner as a spy), and define
 * navigator.bluetooth.getAvailability -> false on
 * the jsdom global. Assert showInstallBanner is invoked with state:'denied'
 * (NOT 'active'/generic). RED until index.ts inspects getAvailability().
 *
 * Run via:
 *   npm test -w packages/core -- detect/install-state
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const showInstallBanner = vi.fn();
const getExtensionInstallState = vi.fn<() => Promise<string>>();

vi.mock('../../src/detect/detect', () => ({
  isIOSSafari: () => true,
  // This suite is about the SAFARI-TAB 'denied' derivation, so the Home
  // Screen web-app branch (which outranks it) must stay out of the way. The double
  // must still DEFINE the predicate — initBeacio's classifier reads it through this module.
  isIOSHomeScreenWebApp: () => false,
  getExtensionInstallState: () => getExtensionInstallState(),
  isExtensionInstalled: async () => true,
}));

vi.mock('../../src/detect/banner', () => ({
  showInstallBanner: (...args: Array<unknown>) => showInstallBanner(...args),
  removeInstallBanner: () => {},
  SETUP_STEPS: [],
}));

function setBluetooth(value: unknown): void {
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value,
  });
}

describe('REQ-SDK-03 initBeacio derives the per-site "denied" state from getAvailability()', () => {
  beforeEach(() => {
    vi.resetModules();
    showInstallBanner.mockReset();
    getExtensionInstallState.mockReset();
  });

  afterEach(() => {
    // Remove the navigator.bluetooth shim so it does not leak into sibling suites.
    try {
      delete (navigator as unknown as { bluetooth?: unknown }).bluetooth;
    } catch {
      /* noop */
    }
  });

  it('AC2: enabled-but-origin-blocked (getAvailability() === false) → banner shown with state:"denied"', async () => {
    // Markers say the extension is ACTIVE...
    getExtensionInstallState.mockResolvedValue('active');
    // ...but this ORIGIN is blocked: navigator.bluetooth exists yet reports
    // unavailable. That is the per-site-denied signal.
    setBluetooth({ getAvailability: async () => false });

    const { initBeacio } = await import('../../src/detect/index');
    await initBeacio({ operatorName: 'Acme Audio' });

    expect(showInstallBanner).toHaveBeenCalled();
    const calls = showInstallBanner.mock.calls;
    const opts = calls.at(-1)?.[0] as { state?: string } | undefined;
    expect(opts?.state).toBe('denied');
  });

  it('AC2: genuinely active origin (getAvailability() === true) does NOT downgrade to "denied"', async () => {
    getExtensionInstallState.mockResolvedValue('active');
    setBluetooth({ getAvailability: async () => true });

    const { initBeacio } = await import('../../src/detect/index');
    await initBeacio({ operatorName: 'Acme Audio' });

    // Control: a truly-available origin keeps the 'active' path; if the banner is
    // shown at all it must NOT claim the origin is denied.
    const calls = showInstallBanner.mock.calls;
    const opts = calls.at(-1)?.[0] as { state?: string } | undefined;
    if (opts) {expect(opts.state).not.toBe('denied');}
  });
});
