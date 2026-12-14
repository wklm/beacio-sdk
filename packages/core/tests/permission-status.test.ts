// packages/core/src/permission-status.ts: the one §4.1 status builder and stand-down key that
// page.js, the CDN script and @beacio/core/auto share. The extension's suites
// (src/extension/page/permissions-query-shim*.test.ts) cover the onchange attribute through page.js;
// these rows pin what the CDN and SDK depend on, in the realm they run in.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS_QUERY_MARKER, buildPermissionStatus } from '../src/permission-status';
import type { PermissionAnswer, PermissionStatusCell } from '../src/permission-status';

const win = window;

// Negative typecheck fixtures (`npm run typecheck` runs tests/tsconfig.json): no status reports
// these, whether its cell holds the extension's decoded Swift answer or the CDN/SDK shim's. Widen
// PermissionAnswer (a string state, or devices on 'denied') and a directive goes unused (TS2578).
void [
  // @ts-expect-error -- 'granted' is never reported: a chooser-based UA can always prompt.
  { state: 'granted', devices: [] } satisfies PermissionAnswer,
  // @ts-expect-error -- no state outside the two answers gets past the boundary decode.
  { state: 'restricted', devices: [] } satisfies PermissionAnswer,
  // @ts-expect-error -- a 'denied' answer holds no devices.
  { state: 'denied', devices: [{ id: 'a' }] } satisfies PermissionAnswer,
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('@beacio/permission-status', () => {
  // The one place the key is spelled out (beacio-permission-status/one-source exempts this file):
  // the extension updates under pages that pin CDN and SDK builds, which read this exact key.
  it("stands down on the registered symbol 'beacio.permissionsQuery'", () => {
    expect(PERMISSIONS_QUERY_MARKER).toBe(Symbol.for('beacio.permissionsQuery'));
  });

  it('reads state and devices from the cell on every access', () => {
    const devices = Object.freeze([{ id: 'a' }]);
    const cell: PermissionStatusCell = { answer: { state: 'prompt', devices } };
    const status = buildPermissionStatus(win, cell);
    expect([status.name, status.state, (status as unknown as { devices: unknown }).devices]).toEqual([
      'bluetooth',
      'prompt',
      devices,
    ]);
    cell.answer = { state: 'denied', devices: Object.freeze([] as const) };
    expect(status.state).toBe('denied');
    expect((status as unknown as { devices: unknown }).devices).toEqual([]);
  });

  it('is a real EventTarget where the page has no PermissionStatus', () => {
    const status = buildPermissionStatus(win, { answer: { state: 'prompt', devices: [] } });
    expect(Object.getPrototypeOf(status)).toBe(EventTarget.prototype);
    const listener = vi.fn();
    status.addEventListener('change', listener);
    status.dispatchEvent(new Event('change'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  // Safari has PermissionStatus and jsdom does not: a stand-in whose getters throw off-brand, as
  // WebIDL's do. Re-prototyping to anything else (EventTarget.prototype, Object.prototype) fails here.
  it("lands on the page's PermissionStatus.prototype, its own getters shadowing the branded ones", () => {
    class PermissionStatusStandIn extends EventTarget {
      get state(): never {
        throw new TypeError('Illegal invocation');
      }
      get name(): never {
        throw new TypeError('Illegal invocation');
      }
      get onchange(): never {
        throw new TypeError('Illegal invocation');
      }
    }
    vi.stubGlobal('PermissionStatus', PermissionStatusStandIn);
    const status = buildPermissionStatus(win, { answer: { state: 'prompt', devices: [] } });
    expect(Object.getPrototypeOf(status)).toBe(PermissionStatusStandIn.prototype);
    expect([status.state, status.name, status.onchange]).toEqual(['prompt', 'bluetooth', null]);
    const onchange = vi.fn();
    status.onchange = onchange;
    status.dispatchEvent(new Event('change'));
    expect(onchange).toHaveBeenCalledTimes(1);
  });

  // HTML: null deactivates the handler, so its listener leaves the list; the next callback joins
  // at the end, after listeners added in between.
  it('drops the onchange listener on null, and a later callback runs last', () => {
    const status = buildPermissionStatus(win, { answer: { state: 'prompt', devices: [] } });
    const seen: Array<string> = [];
    status.onchange = () => seen.push('first');
    status.addEventListener('change', () => seen.push('listener'));
    status.onchange = null;
    status.onchange = () => seen.push('second');
    status.dispatchEvent(new Event('change'));
    expect(seen).toEqual(['listener', 'second']);
  });

  // The onchange accessors are this status's own, and only it may be their receiver. Plain property
  // access passes. A receiver WebIDL's brand check rejects, one that is no PermissionStatus (a plain
  // object, another EventTarget, an object inheriting from the status, none), throws a TypeError and
  // changes nothing. WebIDL would take another PermissionStatus, whose handler its prototype
  // accessor reads; these accessors never touch another status's handler, so they throw there too.
  it('takes plain property access and rejects a foreign receiver, as the WebIDL brand check does', () => {
    const status = buildPermissionStatus(win, { answer: { state: 'prompt', devices: [] } });
    const other = buildPermissionStatus(win, { answer: { state: 'prompt', devices: [] } });
    const onchange = vi.fn();
    status.onchange = onchange;
    expect([status.onchange, Reflect.get(status, 'onchange')]).toEqual([onchange, onchange]);
    expect(Reflect.set(status, 'onchange', null)).toBe(true);
    expect(status.onchange).toBeNull();

    const { get, set } = Object.getOwnPropertyDescriptor(status, 'onchange')!;
    const inheriting = Object.create(status) as PermissionStatus;
    for (const receiver of [{}, new EventTarget(), inheriting, undefined, other]) {
      expect(() => Reflect.apply(get!, receiver, [])).toThrow(TypeError);
      expect(() => Reflect.apply(set!, receiver, [onchange])).toThrow(TypeError);
    }
    expect(() => inheriting.onchange).toThrow(TypeError);
    expect(() => {
      inheriting.onchange = onchange;
    }).toThrow(TypeError);
    expect(() => Reflect.get(status, 'onchange', {})).toThrow(TypeError);
    status.dispatchEvent(new Event('change'));
    other.dispatchEvent(new Event('change'));
    expect(onchange).not.toHaveBeenCalled();
    expect([status.onchange, other.onchange]).toEqual([null, null]);
  });
});
