import { describe, expect, it } from 'vitest';
import { BeacioError } from '../../src/errors';

import { presentError } from '../../src/detect/error-presenter';

import { ALL_CORE_CODES, clear, errorPresenterFixture } from './__testsupport__/error-presenter';

describe("REQ-SDK-05 seam: presentError tracks @beacio/core BeacioErrorCode contract", () => {
  errorPresenterFixture();

// Anti-vacuity: a silently-emptied union (or an emptied pack) must not let the
  // loop below pass over zero codes.
  it('enumerates the full core code set', () => {
    expect(ALL_CORE_CODES.length).toBeGreaterThanOrEqual(19);
  });

// For EVERY code, a core BeacioError must ROUND-TRIP through the presenter onto
  // a rendered card stamped with that same code — the seam property this file
  // owns, and the one thing a compile-time Record cannot buy. The CONTENT of the
  // shipped copy (non-empty, no leaked stack token / URL / competitor name / bare
  // "undefined") is asserted once, by error-presenter.test.ts's AC6 loop, which
  // carries the stronger bare-'https://' URL token.
  it('round-trips every core BeacioErrorCode onto the rendered card', () => {
    for (const code of ALL_CORE_CODES) {
      clear();
      const el = presentError(new BeacioError(code));
      expect(el).not.toBeNull();
      expect(el?.dataset.beacioErrorCode).toBe(code);
    }
  });
});
