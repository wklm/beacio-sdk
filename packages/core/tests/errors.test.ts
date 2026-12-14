import { describe, expect, it } from 'vitest';
import { BeacioError, withRetryUntil } from '../src/errors';

describe('BeacioError', () => {
  it('sets code, suggestion, and name', () => {
    const err = new BeacioError('BLUETOOTH_UNAVAILABLE');
    expect(err.code).toBe('BLUETOOTH_UNAVAILABLE');
    expect(err.suggestion).toBe('Check that the browser supports Web Bluetooth and the device has Bluetooth enabled.');
    expect(err.name).toBe('BeacioError');
    expect(err.message).toBe(err.suggestion);
    expect(err.isRetriable).toBe(false);
  });

  it('sets retriable metadata for transient codes', () => {
    expect(new BeacioError('TIMEOUT').isRetriable).toBe(true);
    expect(new BeacioError('WRITE_INCOMPLETE').isRetriable).toBe(false);
    expect(new BeacioError('PERMISSION_DENIED').isRetriable).toBe(false);
  });

  it.each(['WRITE_INCOMPLETE', 'CONSENT_REQUIRED'] as const)('does not repeat %s even with attempts left', async code => {
    let calls = 0;
    const failure = new BeacioError(code);
    await expect(withRetryUntil(async () => {
      calls++;
      throw failure;
    }, { maxAttempts: 3, delayMs: 0, backoffMultiplier: 1 }, new AbortController().signal)).rejects.toBe(failure);
    expect(calls).toBe(1);
  });

  it('uses custom message instead of default suggestion for message', () => {
    const err = new BeacioError('GATT_OPERATION_FAILED', 'read failed');
    expect(err.message).toBe('read failed');
    expect(err.suggestion).toBe('The GATT operation failed. The device may have disconnected or the characteristic may be busy.');
  });

  it('is instanceof Error', () => {
    expect(new BeacioError('TIMEOUT')).toBeInstanceOf(Error);
  });
});

describe('BeacioError.from', () => {
  it('returns same instance for BeacioError input', () => {
    const original = new BeacioError('TIMEOUT');
    expect(BeacioError.from(original)).toBe(original);
  });

  it('maps "User cancelled" to USER_CANCELLED', () => {
    const err = BeacioError.from(new Error('User cancelled the request'));
    expect(err.code).toBe('USER_CANCELLED');
  });

  // ---------------------------------------------------------------------------
  // NotFoundError is OVERLOADED in Web Bluetooth. Chromium maps CHOOSER_CANCELLED
  // (the user dismissed the picker) AND a pile of genuine failures onto the same
  // DOMException name — see third_party/blink/renderer/modules/bluetooth/
  // bluetooth_error.cc lines 148-178. The message is the ONLY discriminator, and
  // the beacio polyfill reproduces Chromium's cancellation string verbatim at
  // both emitters — `activationRefusal` in src/extension/page/site-gate.ts,
  // which mints the activation-dismissed row, and `requestDevice`'s
  // USER_CANCELLED branch in src/beacio/api/bluetooth.ts, which throws through
  // `beacioDomException(CHOOSER_CANCELLED)`. Cited by SYMBOL: the line anchors
  // this note used to carry had both rotted (they now point at unrelated code).
  // Callers that suppress cancellation MUST therefore be able to tell them apart
  // from `code` alone — a caller must never have to re-sniff the raw message.
  // ---------------------------------------------------------------------------
  it('maps a cancelled chooser (NotFoundError + cancellation message) to USER_CANCELLED', () => {
    // The exact DOMException Chromium and the beacio polyfill throw.
    const err = BeacioError.from(
      new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError'),
      // requestDevice() passes this default — it must not override the classification.
      'DEVICE_NOT_FOUND',
    );
    expect(err.code).toBe('USER_CANCELLED');
  });

  it.each([
    'Web Bluetooth is not supported on this platform. For a list of supported platforms see: https://goo.gl/J6ASzs',
    'Bluetooth adapter not available.',
    "User selected a device that doesn't exist anymore.",
    'Web Bluetooth API globally disabled.',
    'User or their enterprise policy has disabled Web Bluetooth.',
    'User denied the browser permission to scan for Bluetooth devices.',
    'Bluetooth Low Energy not available.',
  ])('keeps a genuine NotFoundError failure as DEVICE_NOT_FOUND: %s', (message) => {
    const err = BeacioError.from(new DOMException(message, 'NotFoundError'), 'DEVICE_NOT_FOUND');
    expect(err.code).toBe('DEVICE_NOT_FOUND');
  });

  it('classifies real TypeErrors from the polyfill as INVALID_PARAMETER (convention 5)', () => {
    const err = BeacioError.from(new TypeError("Invalid UUID: 'bogus'"));
    expect(err.code).toBe('INVALID_PARAMETER');
    expect(err.message).toBe("Invalid UUID: 'bogus'");
  });

  it('maps "User canceled" (US spelling) to USER_CANCELLED', () => {
    const err = BeacioError.from(new Error('User canceled'));
    expect(err.code).toBe('USER_CANCELLED');
  });

  it('maps "no devices found" to DEVICE_NOT_FOUND', () => {
    const err = BeacioError.from(new Error('no devices found'));
    expect(err.code).toBe('DEVICE_NOT_FOUND');
  });

  it('maps "No Devices" to DEVICE_NOT_FOUND', () => {
    const err = BeacioError.from(new Error('No Devices'));
    expect(err.code).toBe('DEVICE_NOT_FOUND');
  });

  it('defaults to GATT_OPERATION_FAILED for unknown errors', () => {
    const err = BeacioError.from(new Error('something else'));
    expect(err.code).toBe('GATT_OPERATION_FAILED');
    expect(err.message).toContain('something else');
  });

  it('handles string input', () => {
    const err = BeacioError.from('raw string error');
    expect(err.code).toBe('GATT_OPERATION_FAILED');
    expect(err.message).toContain('raw string error');
  });

  it('uses provided fallback code', () => {
    const err = BeacioError.from(new Error('oops'), 'TIMEOUT');
    expect(err.code).toBe('TIMEOUT');
  });

  it('prefers DOMException name over message heuristics', () => {
    const domError = new DOMException('No Devices were found', 'SecurityError');
    const err = BeacioError.from(domError);

    expect(err.code).toBe('PERMISSION_DENIED');
  });

  it('preserves retryAfterMs metadata for disconnect-like errors', () => {
    const err = BeacioError.from(new DOMException('GATT Server is disconnected', 'NetworkError'));

    expect(err.code).toBe('DEVICE_DISCONNECTED');
    expect(err.retryAfterMs).toBe(1000);
  });
});

// REQ-SDK-05 AC6: "even a raw alert(error.toString()) reads as guidance". A native
// DOMException/Error can carry a multi-line stack and engine/competitor jargon in
// its .message; today BeacioError.from passes that raw text straight through for
// pass-through codes (TIMEOUT, DEVICE_DISCONNECTED, GATT_OPERATION_FAILED, …), so a
// site doing alert(error.toString()) leaks a stack frame and/or a competitor name.
// This pins the hygiene: for each simulated failure, error.toString() must contain
// no 'Bluefy', no literal 'undefined', and no raw stack-frame token — while the
// meaningful FIRST line of a clean native message is still preserved (no regression
// to the message-passthrough tests above).
describe('REQ-SDK-05 AC6: BeacioError.from sanitises .message so error.toString() leaks no stack/competitor', () => {
  // A realistic dirty native message: a human first line, then engine jargon, a
  // competitor name, a native URL, and stack frames — exactly what WebKit/a polyfill
  // bridge can surface on the navigator.bluetooth path.
  const DIRTY =
    "The connection was lost. via Bluefy https://webkit.example/bridge\n" +
    '    at Object.foo (webkit://internal/ble-bridge.js:42:7)\n' +
    '    at async app.js:518:13';

  // Each AC6-enumerated simulated failure, expressed as the native rejection the
  // bluetooth path would hand to BeacioError.from.
  const CASES: ReadonlyArray<{ label: string; native: unknown; code: string }> = [
    { label: 'timeout', native: new DOMException(DIRTY, 'TimeoutError'), code: 'TIMEOUT' },
    {
      label: 'disconnected',
      native: new DOMException(`GATT Server is disconnected. ${DIRTY}`, 'NetworkError'),
      code: 'DEVICE_DISCONNECTED',
    },
    {
      label: 'gatt-failure (default)',
      native: new DOMException(DIRTY, 'OperationError'),
      code: 'GATT_OPERATION_FAILED',
    },
    // user-cancel: the heuristic already drops the native message, but assert it too
    // so the full AC6 four-failure set is covered in one place.
    { label: 'user-cancel', native: new Error(`User cancelled. ${DIRTY}`), code: 'USER_CANCELLED' },
  ];

  for (const { label, native, code } of CASES) {
    it(`${label}: error.toString() carries no stack/Bluefy/undefined and keeps the right code`, () => {
      const err = BeacioError.from(native);
      const str = err.toString();

      expect(err.code).toBe(code);
      expect(str).not.toMatch(/Bluefy/i);
      expect(str).not.toContain('undefined');
      // Raw stack-frame + native-URL tokens must not survive.
      expect(str).not.toContain('\n    at ');
      expect(str).not.toMatch(/\bat\s+\S+\.js:\d+:\d+/);
      expect(str).not.toContain('webkit://');
      // A single, complete-sentence message — never a multi-line stack dump.
      expect(err.message.includes('\n')).toBe(false);
      expect(err.message.trim().length).toBeGreaterThan(0);
    });
  }

  it('preserves a clean single-line native message (no regression to passthrough)', () => {
    // The hygiene must be surgical: a clean message is kept verbatim so the existing
    // "message contains the native text" contracts above still hold.
    expect(BeacioError.from(new TypeError("Invalid UUID: 'bogus'")).message).toBe("Invalid UUID: 'bogus'");
    expect(BeacioError.from(new Error('something else')).message).toContain('something else');
    expect(BeacioError.from('raw string error').message).toContain('raw string error');
  });
});
