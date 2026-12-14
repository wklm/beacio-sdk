// packages/core/src/permissions-query.ts: the CDN/SDK §4.1 answer. Both callers'
// suites drive it end to end (tests/auto.permissions.test.ts and the CDN's
// src/cdn/beacio-permissions-shimless-facade.test.ts); these rows pin the answer type and the
// cases a caller cannot reach.
import { describe, expect, it, vi } from 'vitest';
import { answerFromGrants } from '../src/permissions-query';
import type { ShimAnswer } from '../src/permissions-query';

// Negative typecheck fixtures (`npm run typecheck` runs tests/tsconfig.json): each line below is an
// answer the shim must not be able to give. Widen ShimAnswer (a PermissionState state, or devices
// on 'denied') and the directive goes unused, which fails the typecheck.
void [
  // @ts-expect-error -- 'granted' is never synthesized: a chooser-based UA can always prompt.
  { state: 'granted', devices: [] } satisfies ShimAnswer,
  // @ts-expect-error -- a frame whose §11.1 policy blocks bluetooth holds no devices.
  { state: 'denied', devices: [{ id: 'a' }] } satisfies ShimAnswer,
];

const securityError = () =>
  new DOMException('Access to the feature "bluetooth" is disallowed by permissions policy.', 'SecurityError');

describe('answerFromGrants', () => {
  it("answers 'prompt' with no devices when there is no getDevices() to ask", async () => {
    expect(await answerFromGrants(undefined, undefined)).toEqual({ state: 'prompt', devices: [] });
    expect(await answerFromGrants({}, undefined)).toEqual({ state: 'prompt', devices: [] });
  });

  it("answers 'denied' with a frozen empty list on a SecurityError, even a synchronous one", async () => {
    for (const getDevices of [
      vi.fn(async () => {
        throw securityError();
      }),
      vi.fn(() => {
        throw securityError();
      }),
    ]) {
      const answer = await answerFromGrants({ getDevices }, undefined);
      expect(answer).toEqual({ state: 'denied', devices: [] });
      expect(Object.isFrozen(answer.devices)).toBe(true);
    }
  });

  it("keeps 'prompt' when getDevices() resolves with something that is no list", async () => {
    const getDevices = vi.fn(async () => 7 as unknown as []);
    expect(await answerFromGrants({ getDevices }, undefined)).toEqual({ state: 'prompt', devices: [] });
  });

  it('copies and freezes the grants, narrowed to the descriptor deviceId', async () => {
    const granted = [{ id: 'a' }, { id: 'b' }];
    const getDevices = vi.fn(async () => granted);
    const all = await answerFromGrants({ getDevices }, undefined);
    expect(all.devices).toEqual(granted);
    expect(all.devices).not.toBe(granted);
    expect(Object.isFrozen(all.devices)).toBe(true);
    expect((await answerFromGrants({ getDevices }, 'b')).devices).toEqual([{ id: 'b' }]);
    expect((await answerFromGrants({ getDevices }, 'gone')).devices).toEqual([]);
  });
});
