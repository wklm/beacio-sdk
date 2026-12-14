/** Shared oracles pin independent Chromium/beacio sentences; DOM cards stay per-test. */
import { afterEach, beforeEach, expect } from 'vitest';
import { BeacioError } from '../../../src/errors';
import { EN_STRINGS } from '../../../src/detect/i18n';
import type { BeacioErrorCode } from '../../../src/error-taxonomy';
import { presentError } from '../../../src/detect/error-presenter';

const CARD_ID = 'beacio-error';

export const ALL_CORE_CODES = Object.keys(EN_STRINGS.error.titles) as Array<BeacioErrorCode>;

export function cardEl(): HTMLElement | null {
  return document.getElementById(CARD_ID);
}

export function cardText(): string {
  return (cardEl()?.textContent || '').replaceAll(/\s+/g, ' ');
}

export function clear(): void {
  cardEl()?.remove();
  document.body.innerHTML = '';
}

export const CHROMIUM_CANCEL_MESSAGE = 'User cancelled the requestDevice() chooser.';

export const GRANT_WALL_MESSAGE = 'User has not enabled Web Bluetooth for this origin.';

export const CDN_INACTIVE_MESSAGE = 'Beacio is installed but not active. Follow the Beacio setup prompt, then retry.';

export const UNSUPPORTED_PLATFORM_MESSAGE =
  'Web Bluetooth is not supported on this platform. On iOS Safari, install the Beacio extension. See: https://beacio.com';

export function coreCode(input: unknown): string {
  return BeacioError.from(input).code;
}

export function presenterCode(input: unknown): string {
  // Remove any prior card first: presentError coalesces only when an identical
  // card is STILL on screen, so clearing keeps every call independent (no
  // ordering coupling between these cases — HARD RULE: idempotent tests).
  cardEl()?.remove();
  const el = presentError(input);
  expect(el).not.toBeNull();
  return el?.dataset.beacioErrorCode ?? '';
}

export function errorPresenterFixture() {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { clear(); });
}
