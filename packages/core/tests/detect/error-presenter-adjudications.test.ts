import { describe, expect, it } from 'vitest';
import { BeacioError } from '../../src/errors';

import { RETRIABLE_CODES } from '../../src/error-taxonomy';
import type { BeacioErrorCode } from '../../src/error-taxonomy';

import { coreCode, presenterCode, errorPresenterFixture } from './__testsupport__/error-presenter';

describe("W10-PARITY2: detect presenter and core agree on the overloaded NotFoundError", () => {
  errorPresenterFixture();

/**
   * ───────────────────────────────────────────────────────────────────────────
   * ADJUDICATIONS — the eleven inputs on which the hand-copied twins DISAGREED.
   *
   * Measured 2026-08-12 against HEAD by running both public surfaces
   * (`BeacioError.from().code`; the rendered `data-beacio-error-code`) over 243
   * carrier × message probes: 66 divergent probes in 32 groups, reducible to the
   * eleven root causes below. Collapsing the twins had to PICK A WINNER for each
   * — a real behaviour change for one side, not a mechanical refactor — so each
   * row records the decision, its reasoning, AND what the loser used to answer.
   *
   * The winner is CORE in ten of eleven. The tempting justification for the split
   * — "the presenter feeds UI copy, core feeds branching, so coarser is fine for
   * the card" — is disproven by `i18n.ts`: every code the presenter could not
   * reach ALREADY has bespoke, shipped, German-localized copy. Its coarseness was
   * not a design choice, it was unreachable copy — and the fallback it landed on,
   * GATT_OPERATION_FAILED, renders "Something interrupted the connection. Switch
   * your device off and on, then try again.", i.e. it told a user to power-cycle
   * their hardware when the real cause was a denied permission or an un-enabled
   * extension. Every row asserts BOTH layers, so a one-sided edit reds here.
   */
  describe('the eleven adjudicated twin divergences', () => {
    interface Adjudication {
      readonly id: string;
      /** Who classified this correctly BEFORE the collapse. */
      readonly winner: 'core' | 'presenter';
      readonly why: string;
      readonly error: unknown;
      readonly expected: BeacioErrorCode;
      /** What the LOSING twin produced at HEAD — the behaviour this row changed. */
      readonly wasWrongly: BeacioErrorCode;
    }

    const ADJUDICATED: ReadonlyArray<Adjudication> = [
      // D1-D7 — core's eight-rule message ladder vs the presenter's two-rule stub.
      {
        id: 'D1 permission',
        winner: 'core',
        why: 'PERMISSION_DENIED has shipped copy ("Bluetooth access was not granted. Tap Connect yourself…"); the card used to tell the user to power-cycle the device instead.',
        error: new Error('User denied the browser permission to scan for Bluetooth devices.'),
        expected: 'PERMISSION_DENIED',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      {
        id: 'D2 service',
        winner: 'core',
        why: 'SERVICE_NOT_FOUND has shipped copy ("A required feature was not found on this device."). A missing GATT service is not a connection interruption.',
        error: new Error('No Services matching UUID 0000180d-0000-1000-8000-00805f9b34fb.'),
        expected: 'SERVICE_NOT_FOUND',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      {
        id: 'D3 characteristic',
        winner: 'core',
        why: 'Same as D2 one level down: a missing characteristic is an absence, not a transport failure.',
        error: new Error('No Characteristics matching UUID 00002a37-0000-1000-8000-00805f9b34fb.'),
        expected: 'CHARACTERISTIC_NOT_FOUND',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      {
        id: 'D4 device',
        winner: 'core',
        why: 'A filter that matched nothing is DEVICE_NOT_FOUND ("check your scan filters"), not a GATT failure — and @beacio/testing ships this exact sentence.',
        error: new Error('No devices found matching the filter criteria'),
        expected: 'DEVICE_NOT_FOUND',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      {
        id: 'D5 not readable',
        winner: 'core',
        why: 'CHARACTERISTIC_NOT_READABLE has shipped copy ("No action is needed for this control.") — retrying a read the characteristic does not support never succeeds.',
        error: new Error('read is not supported by this characteristic'),
        expected: 'CHARACTERISTIC_NOT_READABLE',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      {
        id: 'D6 not writable',
        winner: 'core',
        why: 'As D5, for write: CHARACTERISTIC_NOT_WRITABLE is a permanent property of the characteristic, so the card must not offer a retry that can never succeed.',
        error: new Error('write is not supported by this characteristic'),
        expected: 'CHARACTERISTIC_NOT_WRITABLE',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      {
        id: 'D7 not notifiable',
        winner: 'core',
        why: 'As D5, for notify/indicate: the shipped copy tells the user to poll with read() instead, advice the GATT_OPERATION_FAILED card could never give.',
        error: new Error('notify is not supported by this characteristic'),
        expected: 'CHARACTERISTIC_NOT_NOTIFIABLE',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      // D8 — fragment WIDTH, diverging the other way.
      {
        id: 'D8 disconnect stem vs disconnected state',
        winner: 'core',
        why: "The presenter matched the stem 'disconnect', so a DELIBERATE disconnect() call reported connection LOSS. Core matches 'disconnected' — a state — and this sentence is neither, so it takes the fallback.",
        error: new Error('Failed to disconnect the peripheral'),
        expected: 'GATT_OPERATION_FAILED',
        wasWrongly: 'DEVICE_DISCONNECTED',
      },
      // D9 — the ONE rule the presenter had and core lacked.
      {
        id: 'D9 timeout',
        winner: 'presenter',
        why: 'Both codes are retriable, so the retry affordance is unchanged and only the copy differs — and TIMEOUT ("That took too long. Check your device is close and powered on…") is strictly more accurate than "Switch your device off and on." Core GAINS this rule. It must stay LAST: includes("timeout") also matches CONNECTION_TIMEOUT wording and would swallow anything more specific placed after it.',
        error: new Error('Operation timeout after 10000ms'),
        expected: 'TIMEOUT',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      // D10 — a whole missing arm.
      {
        id: 'D10 TypeError',
        winner: 'core',
        why: 'The presenter had no TypeError arm at all, so a rehydrated native validation failure (Convention 5) fell into the message heuristics and rendered "Switch your device off and on" for a malformed UUID.',
        error: new TypeError("Invalid UUID: 'bogus'"),
        expected: 'INVALID_PARAMETER',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
      // D11 — return vs break: the highest-blast-radius structural gap.
      {
        id: 'D11 InvalidStateError falls through',
        winner: 'core',
        why: 'The presenter RETURNED GATT_OPERATION_FAILED for any non-disconnect InvalidStateError; core BREAKS and continues into the message-keyed reasons. Consequence: the grant-wall sentence on an InvalidStateError carrier rendered device-failure copy — the exact onboarding path this campaign exists to fix.',
        error: new DOMException('User has not enabled Web Bluetooth for this origin.', 'InvalidStateError'),
        expected: 'EXTENSION_NOT_ENABLED',
        wasWrongly: 'GATT_OPERATION_FAILED',
      },
    ];

    it('pins all eleven root divergences (no two-sided drift can hide)', () => {
      expect(ADJUDICATED).toHaveLength(11);
      // Every row must be a REAL divergence: a row whose winner and loser agree
      // is a row that has stopped testing anything.
      for (const row of ADJUDICATED) {
        expect(row.expected).not.toBe(row.wasWrongly);
        expect(row.why.length).toBeGreaterThan(60);
      }
    });

    it.each(ADJUDICATED)('$id: both layers now agree on $expected (winner: $winner)', ({ error, expected, wasWrongly }) => {
      const fromCore = coreCode(error);
      const fromPresenter = presenterCode(error);
      // The lockstep rule …
      expect(fromPresenter).toBe(fromCore);
      // … AND the adjudicated answer, so drifting together still reds …
      expect(fromCore).toBe(expected);
      // … and neither layer may relapse to the losing twin's answer.
      expect(fromCore).not.toBe(wasWrongly);
    });

    /**
     * D9's placement is behaviour, not style: `includes('timeout')` is broad
     * enough to steal from any rule sequenced after it. Pin that the rules which
     * MUST outrank it still do, on messages that contain the word.
     */
    it('D9: the timeout rule sits LAST — more specific rules still outrank it', () => {
      expect(coreCode(new Error('Bluetooth permission timeout'))).toBe('PERMISSION_DENIED');
      expect(coreCode(new Error('GATT Server is disconnected after timeout'))).toBe('DEVICE_DISCONNECTED');
      expect(coreCode(new Error('User cancelled after a timeout'))).toBe('USER_CANCELLED');
    });

    /**
     * The message a classification CARRIES is SDK-side only (the card never
     * renders native text). Two paths reach DEVICE_NOT_FOUND and they carry
     * differently — pinned so the collapse cannot quietly normalise it.
     */
    it('preserves which classifications echo the native sentence and which fall back to the SUGGESTION', () => {
      // Restates the code → branded SUGGESTION, native text dropped.
      expect(BeacioError.from(new Error('no devices found')).message).toBe(new BeacioError('DEVICE_NOT_FOUND').suggestion);
      expect(BeacioError.from(new Error('User cancelled the requestDevice() chooser.')).message).toBe(
        new BeacioError('USER_CANCELLED').suggestion
      );
      // Adds detail → the sanitised native sentence survives.
      expect(BeacioError.from(new DOMException('Bluetooth adapter not available.', 'NotFoundError')).message).toBe(
        'Bluetooth adapter not available'
      );
      expect(BeacioError.from(new Error('oops'), 'DEVICE_NOT_FOUND').message).toBe('oops');
    });

    /** The per-code backoff hint moved into one table; pin the sites it replaced. */
    it('keeps the 1000ms retry hint on exactly the disconnect/timeout classifications', () => {
      expect(BeacioError.from(new DOMException('lost', 'NetworkError')).retryAfterMs).toBe(1000);
      expect(BeacioError.from(new DOMException('slow', 'TimeoutError')).retryAfterMs).toBe(1000);
      expect(BeacioError.from(new DOMException('disconnect in flight', 'InvalidStateError')).retryAfterMs).toBe(1000);
      expect(BeacioError.from(new Error('GATT Server is disconnected')).retryAfterMs).toBe(1000);
      // D9's new TIMEOUT path inherits the same hint …
      expect(BeacioError.from(new Error('Operation timeout after 10000ms')).retryAfterMs).toBe(1000);
      // … and a code with no hint still reports none.
      expect(BeacioError.from(new Error('something else')).retryAfterMs).toBeUndefined();
    });

    /** Retriability is now single-sourced; assert the adjudications did not move it. */
    it('leaves retriability untouched for every adjudicated code', () => {
      for (const { expected } of ADJUDICATED) {
        expect(new BeacioError(expected).isRetriable).toBe(RETRIABLE_CODES.has(expected));
      }
    });
  });
});
