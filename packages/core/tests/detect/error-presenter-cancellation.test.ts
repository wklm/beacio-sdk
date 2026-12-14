import { describe, expect, it } from 'vitest';

import { sanitizeNativeMessage } from '../../src/error-taxonomy';
import type { BeacioErrorCode } from '../../src/error-taxonomy';

import { CHROMIUM_CANCEL_MESSAGE, GRANT_WALL_MESSAGE, CDN_INACTIVE_MESSAGE, UNSUPPORTED_PLATFORM_MESSAGE, coreCode, presenterCode, errorPresenterFixture } from './__testsupport__/error-presenter';

describe("W10-PARITY2: detect presenter and core agree on the overloaded NotFoundError", () => {
  errorPresenterFixture();

it('classifies the canonical Chromium cancellation string as USER_CANCELLED through BOTH paths', () => {
    const err = new DOMException(CHROMIUM_CANCEL_MESSAGE, 'NotFoundError');
    const fromCore = coreCode(err);
    const fromPresenter = presenterCode(err);
    // Agreement (the lockstep rule) …
    expect(fromPresenter).toBe(fromCore);
    // … AND agreement on the RIGHT answer, so both drifting together still reds.
    expect(fromCore).toBe('USER_CANCELLED');
  });

it('never presents a dismissed chooser as the DEVICE_NOT_FOUND card', () => {
    // The concrete user-visible consequence of divergence, asserted directly.
    expect(presenterCode(new DOMException(CHROMIUM_CANCEL_MESSAGE, 'NotFoundError'))).not.toBe('DEVICE_NOT_FOUND');
  });

// Table-driven parity. POSITIVE rows pin that both copies still match the real
  // message shapes; NEGATIVE rows pin that neither copy over-matches (a predicate
  // widened to `return true` — or to a bare `includes('user')` — reds here).
  const CASES: ReadonlyArray<{ label: string; error: unknown; expected: BeacioErrorCode }> = [
    {
      label: 'canonical Chromium string (NotFoundError)',
      error: new DOMException(CHROMIUM_CANCEL_MESSAGE, 'NotFoundError'),
      expected: 'USER_CANCELLED',
    },
    {
      label: 'UPPERCASED native message (core lowercases internally; the presenter lowercases at its call site)',
      error: new DOMException(CHROMIUM_CANCEL_MESSAGE.toUpperCase(), 'NotFoundError'),
      expected: 'USER_CANCELLED',
    },
    {
      label: 'US spelling ("canceled")',
      error: new DOMException('User canceled the requestDevice() chooser.', 'NotFoundError'),
      expected: 'USER_CANCELLED',
    },
    {
      label: 'stack-suffixed native message',
      error: new DOMException(`${CHROMIUM_CANCEL_MESSAGE}\n    at foo (webkit://x.js:1:2)`, 'NotFoundError'),
      expected: 'USER_CANCELLED',
    },
    {
      label: 'cancellation message on a plain Error (falls past the DOM-name switch in both)',
      error: new Error(CHROMIUM_CANCEL_MESSAGE),
      expected: 'USER_CANCELLED',
    },
    // GRANT WALL — the SECOND overloaded meaning. An origin that never enabled the
    // extension must NOT be reported as "device not found" (that sends the user
    // hunting for their hardware at the exact moment they need to finish setup),
    // and — explicit 2026-08-12 decision — must NOT reuse USER_CANCELLED either.
    {
      label: 'grant wall: canonical sentence (NotFoundError)',
      error: new DOMException(GRANT_WALL_MESSAGE, 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'grant wall: UPPERCASED (both twins lower-case the RAW text internally)',
      error: new DOMException(GRANT_WALL_MESSAGE.toUpperCase(), 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'grant wall: stack-suffixed native message',
      error: new DOMException(`${GRANT_WALL_MESSAGE}\n    at foo (webkit://x.js:1:2)`, 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'grant wall: on a plain Error (falls past the DOM-name switch in both)',
      error: new Error(GRANT_WALL_MESSAGE),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    // CDN LOADER — the same "installed but inert for this origin" condition as the
    // grant wall, thrown by the OTHER shipped surface (src/cdn/beacio.ts). It read
    // DEVICE_NOT_FOUND until 2026-08-12 because nothing enumerated it.
    {
      label: 'cdn loader: installed-but-dormant sentence (NotFoundError)',
      error: new DOMException(CDN_INACTIVE_MESSAGE, 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'cdn loader: UPPERCASED (both twins lower-case the RAW text internally)',
      error: new DOMException(CDN_INACTIVE_MESSAGE.toUpperCase(), 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'cdn loader: on a plain Error (falls past the DOM-name switch in both)',
      error: new Error(CDN_INACTIVE_MESSAGE),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    // UNSUPPORTED-PLATFORM STUB — beacio is not installed at all, so the remedy is
    // "install", not "enable" and not "look for your device".
    {
      label: 'unsupported-platform stub: install sentence (NotFoundError)',
      error: new DOMException(UNSUPPORTED_PLATFORM_MESSAGE, 'NotFoundError'),
      expected: 'EXTENSION_NOT_INSTALLED',
    },
    {
      label: 'unsupported-platform stub: UPPERCASED',
      error: new DOMException(UNSUPPORTED_PLATFORM_MESSAGE.toUpperCase(), 'NotFoundError'),
      expected: 'EXTENSION_NOT_INSTALLED',
    },
    {
      label: 'unsupported-platform stub: stack-suffixed native message',
      error: new DOMException(`${UNSUPPORTED_PLATFORM_MESSAGE}\n    at foo (webkit://x.js:1:2)`, 'NotFoundError'),
      expected: 'EXTENSION_NOT_INSTALLED',
    },
    // S5-B / R3: SANITIZED re-entry, one per swapped full-sentence fragment.
    // `BeacioError.message` stores the SANITIZED line (trailing period stripped,
    // URLs removed — the stub sentence ends in one), and an unknown-code
    // BeacioError re-entering the raw classification branch carries exactly that
    // form. A fragment equal to the raw full sentence would MISS it and flip
    // extension-not-* back to DEVICE_NOT_FOUND; the sanitize-fixed-point
    // fragments must keep matching.
    {
      label: 'grant wall: SANITIZED re-entry (trailing period stripped)',
      error: new DOMException(sanitizeNativeMessage(GRANT_WALL_MESSAGE), 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'cdn loader: SANITIZED re-entry (trailing period stripped)',
      error: new DOMException(sanitizeNativeMessage(CDN_INACTIVE_MESSAGE), 'NotFoundError'),
      expected: 'EXTENSION_NOT_ENABLED',
    },
    {
      label: 'unsupported-platform stub: SANITIZED re-entry (URL stripped by sanitizeNativeMessage)',
      error: new DOMException(sanitizeNativeMessage(UNSUPPORTED_PLATFORM_MESSAGE), 'NotFoundError'),
      expected: 'EXTENSION_NOT_INSTALLED',
    },
    {
      label: 'NEGATIVE: genuine NotFoundError — no adapter',
      error: new DOMException('Bluetooth adapter not available.', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
    {
      label: 'NEGATIVE: genuine NotFoundError — nothing matched the filters',
      error: new DOMException('No Devices Found', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
    // OVER-MATCH guards for the grant-wall predicate. A predicate keyed on
    // 'web bluetooth' would steal Chromium's WEB_BLUETOOTH_NOT_SUPPORTED /
    // WEB_BLUETOOTH_GLOBALLY_DISABLED messages; one keyed on 'not enabled' would
    // steal adapter-state wording. Both families must stay DEVICE_NOT_FOUND.
    {
      label: 'NEGATIVE: Chromium WEB_BLUETOOTH_NOT_SUPPORTED (contains "Web Bluetooth")',
      error: new DOMException('Web Bluetooth is not supported on this platform.', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
    {
      label: 'NEGATIVE: Chromium WEB_BLUETOOTH_GLOBALLY_DISABLED (contains "Web Bluetooth")',
      error: new DOMException('Web Bluetooth API globally disabled.', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
    {
      label: 'NEGATIVE: adapter-state wording (contains "not enabled")',
      error: new DOMException('Bluetooth is not enabled.', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
    // OVER-MATCH guards for the two fragments added 2026-08-12 (W10-PARITY3).
    {
      label: "NEGATIVE: Chromium WEB_BLUETOOTH_NOT_SUPPORTED, full sentence — the stub's message opens with it verbatim",
      error: new DOMException(
        'Web Bluetooth is not supported on this platform. For a list of supported platforms see: https://goo.gl/J6ASzs',
        'NotFoundError'
      ),
      expected: 'DEVICE_NOT_FOUND',
    },
    {
      label: 'NEGATIVE: adapter-state wording (contains "not active") — the cdn fragment must need "installed but"',
      error: new DOMException('Bluetooth is not active.', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
    {
      label: 'NEGATIVE: unrelated install advice — the install fragment must need "the beacio extension"',
      error: new DOMException('Please install a Bluetooth driver and try again.', 'NotFoundError'),
      expected: 'DEVICE_NOT_FOUND',
    },
  ];

it.each(CASES)('core and the presenter agree: $label', ({ error, expected }) => {
    const fromCore = coreCode(error);
    const fromPresenter = presenterCode(error);
    expect(fromPresenter).toBe(fromCore);
    expect(fromCore).toBe(expected);
  });
});
