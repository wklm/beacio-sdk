import { showInstallBanner, removeInstallBanner } from '../../../src/detect/banner';
import type { BannerOptions } from '../../../src/detect/banner';
import { beforeEach, afterEach } from 'vitest';

export const RETURN_KEY = 'beacio_return';

const READY_SHOWN_KEY = 'beacio_ready_shown';

/**
 * Render the banner for a given extension state. REQ-PRD-03 requires
 * showInstallBanner to be state-aware (installed-inactive / per-site denied /
 * active); the `state` option does not exist on BannerOptions yet, so this
 * helper expresses the intended seam without breaking the test-suite compile.
 */
export function showForState(state: string, opts: BannerOptions = {}): HTMLElement | null {
  return showInstallBanner(({
	mode: 'sheet',
	...opts,
	state
}) as BannerOptions);
}

export function clearBeacioStorage(): void {
  try {
    localStorage.removeItem(RETURN_KEY);
    localStorage.removeItem('beacio_dismiss_until');
    localStorage.removeItem(READY_SHOWN_KEY);
  } catch {
    /* noop */
  }
}

/** Full rendered text of the banner currently in the DOM (normalised whitespace). */
export function bannerText(): string {
  const el = document.getElementById('beacio-banner') || document.body;
  return (el.textContent || '').replaceAll(/\s+/g, ' ');
}

/** Register the identical storage/DOM lifecycle used by these focused suites. */
export function installBannerHooks(): void {
  beforeEach(() => {
      clearBeacioStorage();
      document.body.innerHTML = '';
    });

  afterEach(() => {
      removeInstallBanner();
      document.body.innerHTML = '';
      clearBeacioStorage();
    });
}
