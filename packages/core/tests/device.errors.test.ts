import { describe, expect, it } from 'vitest';
import { BeacioError } from '../src/errors';
import { resolveUUID } from '../src/uuid';
import { createConnectedDevice } from './__testsupport__/device-fixture';

// REQ-SDK-05 AC3 + AC4: every DOMException @beacio/core throws on the
// navigator.bluetooth path must carry a complete plain-English .message. The
// dominant real failure for a vanilla-JS site is forgetting to declare a
// service in requestDevice({ optionalServices }): WebKit then rejects
// getPrimaryService with a SecurityError, and today device.getService rethrows it
// as a GENERIC PERMISSION_DENIED BeacioError that DROPS the offending UUID — the
// one detail the operator needs to fix the call. This pins the remediation:
// getService must throw a SecurityError DOMException whose .message NAMES the
// in-scope service UUID and states it must be added to optionalServices (mirroring
// SUGGESTIONS.SERVICE_NOT_FOUND), with no leaked stack and no competitor name.
// AC4 control: the existing BeacioError.code/.suggestion mappings must NOT regress.
describe('REQ-SDK-05 @beacio/core surfaces human DOMException messages on the bluetooth path', () => {
  // A custom 128-bit service UUID an operator would pass to requestDevice — not a
  // SIG-registered name — so getService reaches server.getPrimaryService (no cache
  // hit) and the canonical resolved form is what the message must name.
  const VENDOR_SERVICE = '00000001-1234-4abc-8def-0123456789ab';

  it('AC3: a missing-optionalServices SecurityError names the offending UUID + optionalServices remedy (no stack, no Bluefy)', async () => {
    const { device, getPrimaryService } = createConnectedDevice();
    await device.connect();

    // WebKit's real shape when a service is not in optionalServices: a
    // SecurityError DOMException with terse, jargon-laden, UUID-less text.
    getPrimaryService.mockImplementationOnce(() =>
      Promise.reject(
        new DOMException(
          `Origin is not allowed to access the service. Tip: Add the service UUID to 'optionalServices' in requestDevice() options. https://goo.gl/HxfxSQ`,
          'SecurityError'
        )
      )
    );

    let thrown: unknown;
    try {
      await device.read(VENDOR_SERVICE, 'battery_level');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const err = thrown as Error & { message: string; name: string };

    // (1) It is a SecurityError DOMException — the W3C-correct class the demo's
    // raw `catch` already special-cases — not flattened to a generic Error.
    expect(err.name).toBe('SecurityError');
    expect(err).toBeInstanceOf(DOMException);

    // (2) The message NAMES the offending service UUID in its canonical resolved
    // form (whatever case resolveUUID produces), so the operator knows WHICH
    // service to declare.
    const canonical = resolveUUID(VENDOR_SERVICE);
    const haystack = err.message.toLowerCase();
    expect(haystack).toContain(canonical.toLowerCase());

    // (3) It states the optionalServices remedy in plain English.
    expect(err.message).toMatch(/optionalServices/);
    expect(err.message).toMatch(/requestDevice/);

    // (4) No leaked stack frames, no WebKit jargon dump, no competitor names.
    expect(err.message).not.toMatch(/Bluefy/i);
    expect(err.message).not.toContain('\n    at ');
    expect(err.message).not.toMatch(/goo\.gl|HxfxSQ/);
  });

  // AC6: drive the enumerated simulated failures through the real device.read()
  // seam (not just BeacioError.from in isolation) and assert the surfaced
  // error.toString() — what a raw catch(e){alert(e.toString())} would show — leaks
  // no stack frame and no competitor name. The native rejection deliberately
  // carries a multi-line stack + a competitor name + a native URL, mimicking
  // WebKit/the polyfill bridge.
  it('AC6: a dirty mid-operation disconnect surfaced by device.read() has a clean error.toString()', async () => {
    const dirtyDisconnect = new DOMException(
      "GATT Server is disconnected. via Bluefy https://webkit.example/x\n    at z (app.js:518:13)",
      'NetworkError'
    );
    const { device } = createConnectedDevice({ characteristicPromise: Promise.reject(dirtyDisconnect) });
    await device.connect();

    let thrown: unknown;
    try {
      await device.read('heart_rate', 'heart_rate_measurement');
    } catch (error) {
      thrown = error;
    }
    const str = (thrown as Error).toString();
    expect(str).not.toMatch(/Bluefy/i);
    expect(str).not.toContain('\n    at ');
    expect(str).not.toMatch(/\bat\s+\S+\.js:\d+:\d+/);
    expect(str).not.toContain('webkit://');
    expect(str).not.toContain('https://');
    expect(str).not.toContain('undefined');
  });

  it('AC4 (no regression): BeacioError.code/.suggestion mappings are unchanged', () => {
    // Spot-check the mappings REQ-SDK-05 must not disturb while refining the
    // SecurityError message (these mirror errors.test.ts).
    const disconnected = new BeacioError('DEVICE_DISCONNECTED');
    expect(disconnected.code).toBe('DEVICE_DISCONNECTED');
    expect(disconnected.suggestion).toBe('Call device.connect() before performing GATT operations.');
    expect(disconnected.isRetriable).toBe(true);

    const serviceNotFound = new BeacioError('SERVICE_NOT_FOUND');
    expect(serviceNotFound.code).toBe('SERVICE_NOT_FOUND');
    expect(serviceNotFound.suggestion).toMatch(/requestDevice filters|service UUID/);

    // BeacioError.from still maps a plain SecurityError (with no service context)
    // to PERMISSION_DENIED — the general path is preserved.
    const generic = BeacioError.from(new DOMException('not allowed', 'SecurityError'));
    expect(generic.code).toBe('PERMISSION_DENIED');
  });
});
