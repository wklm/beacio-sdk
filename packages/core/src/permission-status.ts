/**
 * @beacio/permission-status: the one source of the §4.1 bluetooth PermissionStatus and of the key
 * the CDN and SDK shims stand down on.
 *
 * page.js (src/extension/page/permissions-query-shim.ts), the CDN script and @beacio/core/auto
 * build their statuses here. page.js imports this file by the '@beacio/permission-status' entry of
 * BEACIO_ALIASES (webpack.config.js). The CDN script and @beacio/core/auto reach it through
 * ./permissions-query, which imports it by relative path: the CDN's src/cdn/loader/permissions.ts
 * loads that module by the '@beacio/permissions-query' alias, and tsdown bundles it from auto.ts
 * through ./auto-permissions. page.js bundles this file, so it holds realm mechanics only
 * (PAGE_WORLD_MODULE_SET in scripts/ci/check-page-world-imports.mjs): each caller hands in the cell
 * its answer comes from.
 *
 * beacio-permission-status/one-source (eslint/guard-rules/permission-status-source.mjs) rejects the
 * key and a PermissionStatus.prototype read outside this file and its own test, in the TypeScript
 * it lints: the shipped trees (src/, each package's src/, the Cloudflare workers' src/ and
 * cloudflare/shared/) and each package's tests/. `npm run lint` runs it on all of them, `npm run
 * lint:guards` on src/ and the packages' src/ only. JavaScript, scripts/ and the e2e suites are
 * outside it, and the rule's header lists the spellings it does not read.
 */

/**
 * page.js defines this key on navigator.permissions once its own §4.1 shim answers 'bluetooth', and
 * the CDN and SDK shims stand down on it, so a page gets one answer. Never rename it: the
 * extension updates under pages that pin a CDN or SDK build, and a build that no longer finds the
 * key would answer a second time.
 */
export const PERMISSIONS_QUERY_MARKER = Symbol.for('beacio.permissionsQuery');

/**
 * What a status reports: 'prompt' with the remembered devices, or 'denied' with none. 'granted' is
 * never reported, since a chooser-based UA can always prompt. The extension's cell holds Swift's
 * answer (BluetoothPermissionQuery.Answer: prompt with devices, or denied with none), which page.js
 * forwards as src/beacio/api/bluetooth-permissions.ts types it from the wire's PermissionState enum;
 * the CDN/SDK shim's cell holds its ShimAnswer (./permissions-query), this type over getDevices()'s
 * devices.
 */
export type PermissionAnswer<Device extends object = object> =
  | { readonly state: 'prompt'; readonly devices: ReadonlyArray<Device> }
  | { readonly state: 'denied'; readonly devices: readonly [] };

/** The status reads its answer from here on every access, so the cell's owner may replace it. */
export interface PermissionStatusCell {
  answer: PermissionAnswer;
}

/**
 * A real EventTarget of `win`'s realm, so addEventListener and dispatchEvent pass the WebIDL brand
 * check (an object that only inherits from one fails it), placed on PermissionStatus's
 * prototype where the page has that interface. Its own state, name, devices and onchange shadow the
 * prototype's brand-checked getters.
 *
 * onchange is an EventHandler IDL attribute (HTML §8.1.8.1). Its listener is added with the first
 * callback and keeps its place when the callback is replaced. A non-object becomes null
 * (LegacyTreatNonObjectAsNull), a false return cancels the event, and only this status may be the
 * accessors' receiver.
 */
export function buildPermissionStatus(
  win: Window & typeof globalThis,
  cell: PermissionStatusCell,
): PermissionStatus {
  const status = new win.EventTarget();
  if (typeof win.PermissionStatus === 'function') {
    Object.setPrototypeOf(status, win.PermissionStatus.prototype);
  }
  let handler: object | null = null;
  const listener = (event: Event): void => {
    if (typeof handler === 'function' && Reflect.apply(handler, status, [event]) === false) {
      event.preventDefault();
    }
  };
  return Object.defineProperties(status, {
    state: { get: (): PermissionAnswer['state'] => cell.answer.state, enumerable: true },
    name: { get: (): string => 'bluetooth', enumerable: true },
    devices: { get: (): ReadonlyArray<object> => cell.answer.devices, enumerable: true },
    onchange: {
      // Each throw is the attribute's brand check. It carries no message: one would cost
      // browser-auto's gzip budget, and Safari's own names the interface.
      get(this: unknown): object | null {
        if (this !== status) {throw new win.TypeError();}
        return handler;
      },
      set(this: unknown, value: unknown) {
        if (this !== status) {throw new win.TypeError();}
        // A primitive (undefined, false, a string, a symbol) becomes null.
        const next = Object(value) === value ? (value as object) : null;
        if (handler === null && next !== null) {status.addEventListener('change', listener);}
        if (handler !== null && next === null) {status.removeEventListener('change', listener);}
        handler = next;
      },
      enumerable: true,
    },
  }) as PermissionStatus;
}
