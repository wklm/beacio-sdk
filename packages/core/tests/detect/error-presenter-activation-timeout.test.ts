import { describe, expect, it } from 'vitest';
import { BeacioError } from '../../src/errors';

import { sanitizeNativeMessage } from '../../src/error-taxonomy';

import { ACTIVATION_DISMISSED, ACTIVATION_ENABLE_TIMED_OUT, CDN_DORMANT, CDN_RESTORE_PENDING, GRANT_WALL, beacioDomException } from '../../src/error-conditions';
import { CHROMIUM_CANCEL_MESSAGE, coreCode, presenterCode, errorPresenterFixture } from './__testsupport__/error-presenter';

describe("the activation-enable-timed-out condition carries its code out-of-band", () => {
  errorPresenterFixture();

it('mints its OWN beacio-owned sentence and classifies EXTENSION_NOT_ENABLED through BOTH paths', () => {
    const err = beacioDomException(ACTIVATION_ENABLE_TIMED_OUT);
    expect(err.name).toBe('NotFoundError');
    expect(err.message).toBe('Beacio activation timed out');
    expect(err.message).not.toBe(CHROMIUM_CANCEL_MESSAGE); // never the frozen cancel bytes
    expect(coreCode(err)).toBe('EXTENSION_NOT_ENABLED'); // ← RED today: USER_CANCELLED
    expect(presenterCode(err)).toBe('EXTENSION_NOT_ENABLED'); // ← RED today: USER_CANCELLED
  });

it('activation-dismissed stays USER_CANCELLED; enable-timed-out no longer shares the frozen bytes', () => {
    const dismissed = beacioDomException(ACTIVATION_DISMISSED);
    expect(dismissed.name).toBe('NotFoundError');
    expect(dismissed.message).toBe(CHROMIUM_CANCEL_MESSAGE);
    expect(coreCode(dismissed)).toBe('USER_CANCELLED'); // GREEN today (unchanged)
    expect(presenterCode(dismissed)).toBe('USER_CANCELLED');

    const timedOut = beacioDomException(ACTIVATION_ENABLE_TIMED_OUT);
    // The point of the unit: DIFFERENT bytes, DIFFERENT code.
    expect(timedOut.name).toBe(dismissed.name);
    expect(timedOut.message).not.toBe(dismissed.message);
    expect(coreCode(timedOut)).not.toBe(coreCode(dismissed));
    expect(coreCode(timedOut)).toBe('EXTENSION_NOT_ENABLED');
  });

it('ignores a forged out-of-band code (hostile-page guard) and falls back to text classification', () => {
    // A page CAN attach the symbol itself — carriedConditionCode must reject a
    // value outside the closed carried-code set, not mint an unknown BeacioErrorCode.
    const forged = new DOMException(CHROMIUM_CANCEL_MESSAGE, 'NotFoundError');
    Object.defineProperty(forged, Symbol.for('beacio.conditionCode'), {
      value: 'NOT_A_CODE', writable: false, enumerable: false, configurable: true,
    });
    expect(coreCode(forged)).toBe('USER_CANCELLED');
    expect(presenterCode(forged)).toBe('USER_CANCELLED');
  });

it('activation-enable-timed-out: .message echoes its OWN honest sentence (not the SUGGESTION, not the cancel bytes)', () => {
    // R3 flips: the enable-timeout no longer reuses the cancel sentence, so the
    // message-aware "drop the cancel-sentence lie" branch no longer fires for it;
    // the honest sentence is ECHOED (adds-detail), exactly like grant-wall.
    const err = BeacioError.from(beacioDomException(ACTIVATION_ENABLE_TIMED_OUT));
    expect(err.code).toBe('EXTENSION_NOT_ENABLED'); // coherence — already pinned elsewhere
    expect(err.message).toBe(sanitizeNativeMessage(ACTIVATION_ENABLE_TIMED_OUT.message)); // RED today: SUGGESTION
    expect(err.message).toBe('Beacio activation timed out');
  });

it('the NEW sentence classifies EXTENSION_NOT_ENABLED on the RAW and SANITIZED re-entry paths — never DEVICE_NOT_FOUND', () => {
    const raw = new DOMException('Beacio activation timed out', 'NotFoundError');
    expect(coreCode(raw)).toBe('EXTENSION_NOT_ENABLED'); // ← RED today: DEVICE_NOT_FOUND
    expect(presenterCode(raw)).toBe('EXTENSION_NOT_ENABLED'); // ← RED today: DEVICE_NOT_FOUND
    // Version-skew re-entry: a sanitized message (no DOM name) must still land
    // EXTENSION_NOT_ENABLED, not silently DEVICE_NOT_FOUND (the R3 table-first contract).
    const sanitized = sanitizeNativeMessage('Beacio activation timed out');
    expect(sanitized).toBe('Beacio activation timed out');
    expect(coreCode(new Error(sanitized))).toBe('EXTENSION_NOT_ENABLED'); // ← RED today: DEVICE_NOT_FOUND
  });

it('grant-wall / cdn-dormant / cdn-restore-pending still echo their NATIVE sentences (regression guard)', () => {
    // The L2 blind-spot guard: a naive CODE-keyed restatement would strip these
    // three too. They carry EXTENSION_NOT_ENABLED with their OWN sentences, which
    // text-classify 'extension-not-enabled' — their native text MUST survive.
    expect(BeacioError.from(beacioDomException(GRANT_WALL)).message).toBe(sanitizeNativeMessage(GRANT_WALL.message));
    expect(BeacioError.from(beacioDomException(CDN_DORMANT)).message).toBe(sanitizeNativeMessage(CDN_DORMANT.message));
    expect(BeacioError.from(beacioDomException(CDN_RESTORE_PENDING)).message).toBe(sanitizeNativeMessage(CDN_RESTORE_PENDING.message));
  });
});
