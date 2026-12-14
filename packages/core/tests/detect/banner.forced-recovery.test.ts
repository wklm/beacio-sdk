import { clearBeacioStorage } from './__testsupport__/banner-fixture';
import { describe, beforeEach, afterEach, it, expect } from 'vitest';
import { removeInstallBanner, showInstallBanner } from '../../src/detect/banner';

/**
 * REQ-PRD-08 AC3 (2026-07-21 device evidence): `forceShow: true` marks a
 * USER-INITIATED recovery gesture ("Can't connect?" / a Connect-tap fallback /
 * the E2E selector-liveness control page). Such a sheet must not only bypass the
 * dismissal cooldown — it must also be EXEMPT from the live self-clearing
 * lifecycle, because on a device where the extension markers already read
 * 'active' the automatic clearIfActive() removed the explicitly requested sheet
 * in the same tick, rendering the affordance blank (hardware-observed on
 * the co-branded control page: showInstallBanner rendered nothing at all).
 */
describe('REQ-PRD-08 AC3: a forceShow sheet is user-initiated and persists', () => {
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
  });

  it('renders and PERSISTS on a page where the extension is already active', () => {
    // The healthy-device shape: content script set the active marker BEFORE the
    // user asked for guidance.
    document.documentElement.dataset.beacioExtension = 'true';

    const el = showInstallBanner({
      mode: 'sheet',
      operatorName: 'ACME AUDIO Web App',
      forceShow: true,
    });

    expect(el).not.toBeNull();
    expect(document.getElementById('beacio-banner')).not.toBeNull();

    // Neither activation signal may tear down an explicitly requested sheet.
    window.dispatchEvent(new CustomEvent('beacio:extension:ready'));
    window.dispatchEvent(new CustomEvent('beacio:ready'));
    expect(document.getElementById('beacio-banner')).not.toBeNull();
  });

  it('keeps the explicit dismiss controls on the persistent sheet (manual close stays possible)', () => {
    document.documentElement.dataset.beacioExtension = 'true';
    showInstallBanner({ mode: 'sheet', operatorName: 'X', forceShow: true });
    // Click wiring is attached on rAF (held by the REQ-PRD-08 dismissal tests);
    // the durable assertion here is that both dismiss controls EXIST on a sheet
    // that no longer auto-clears.
    expect(document.querySelector('#bc-dismiss')).not.toBeNull();
    expect(document.querySelector('#bc-dont-show')).not.toBeNull();
  });
});
