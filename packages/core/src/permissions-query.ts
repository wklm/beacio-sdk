/**
 * @beacio/permissions-query: the navigator.permissions.query({ name: 'bluetooth' }) shim (§4.1)
 * that the CDN script (src/cdn/loader/permissions.ts, through the BEACIO_ALIASES entry) and
 * @beacio/core/auto (./auto-permissions) both install. page.js never loads it: the extension's own
 * shim answers from Swift (src/extension/page/permissions-query-shim.ts).
 *
 * Honesty rules (permissions-query-bluetooth-unsupported):
 * - The callers install it only where an extension-backed bluetooth API exists, and it stands down
 *   where page.js's own shim answers (its key on navigator.permissions). Unsupported
 *   platforms keep the browser's behaviour: a TypeError on the name, as in Chrome.
 * - The state is 'prompt', since a chooser-based UA can always prompt; 'granted' is never
 *   synthesized. It is 'denied' when this frame's §11.1 permissions policy blocks bluetooth: the
 *   live instance runs that check and its getDevices() rejects with SecurityError. Any
 *   other rejection is no verdict. ShimAnswer makes the rest unrepresentable.
 * - BluetoothPermissionResult.devices is the native grant query (getDevices()), filtered by
 *   descriptor.deviceId when present. descriptor.filters needs advertisement data the page does not
 *   have, so it is ignored (a best-effort superset, never an error).
 * - No 'change' event is dispatched, though onchange is a real event handler (./permission-status).
 *   This shim answers where page.js's does not, in two places:
 *   - Beside extensions 1.2.0-2.2.0, which predate the marker. Those have no permission observer
 *     (the extension's observer slot landed on 2026-10-15), and a grant is revoked in
 *     the extension's popup or in Settings, out of the page's sight. A change stream fed by this
 *     page's own requestDevice() would miss every revocation, and on a dormant origin
 *     requestDevice() runs on the page bootstrap's facade, which the SDK leaves untouched
 *     ([SameObject]).
 *   - On a newer extension's 'yielded' surface. src/extension/page-full.ts installs page.js's shim,
 *     and so its marker, only where its standard surface is installed. A foreign
 *     navigator.bluetooth or a frozen Navigator.prototype makes it yield, and it still publishes
 *     its vendor surface (navigator.beacio) there. That extension has the observer, but only
 *     page.js's shim binds statuses to it (PermissionStatuses), so this shim's statuses get no
 *     'change' there either. It stays that way. page.js keeps out of navigator.permissions where
 *     it yields, and page-full.test.ts pins that. A marker set without page.js's answer would leave
 *     the page no bluetooth answer at all. Copying the observer binding into this shim would take
 *     browser-auto past its gzip budget (MAX_BROWSER_AUTO_GZIP in tests/bundle-size-budget.test.ts).
 *     The page still gets one answer, because page.js gives none.
 *   A page that needs the current grants queries again: each query reads getDevices() afresh.
 */
import { PERMISSIONS_QUERY_MARKER, buildPermissionStatus } from './permission-status';
import type { PermissionAnswer } from './permission-status';

/** A remembered device as getDevices() returns it. */
interface GrantedDevice {
  readonly id?: string;
}

/** The live bluetooth instance an answer is read from. */
export interface GrantSource {
  getDevices?: () => Promise<ReadonlyArray<GrantedDevice>>;
}

/**
 * What this shim may answer, the status's own PermissionAnswer over getDevices()'s devices: never
 * 'granted', and a frame its policy denies holds no devices.
 */
export type ShimAnswer = PermissionAnswer<GrantedDevice>;

/** The §4.1 answer from `api`'s grants, narrowed to `deviceId` when the descriptor names one. */
export async function answerFromGrants(
  api: GrantSource | undefined,
  deviceId: unknown,
): Promise<ShimAnswer> {
  let devices: ReadonlyArray<GrantedDevice> = [];
  if (typeof api?.getDevices === 'function') {
    try {
      const granted = await api.getDevices();
      devices =
        deviceId === undefined ? [...granted] : granted.filter((device) => device.id === deviceId);
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === 'SecurityError') {
        return { state: 'denied', devices: Object.freeze([] as const) };
      }
    }
  }
  return { state: 'prompt', devices: Object.freeze(devices) };
}

/**
 * Wraps navigator.permissions.query: { name: 'bluetooth' } is answered from api()'s grants, read
 * on every query (the CDN's live instance can mount after the wrap), and every other name reaches
 * the browser's own query. Wraps nothing and returns false without navigator.permissions, or where
 * page.js's shim answers.
 */
export function shimPermissionsQuery(api: () => GrantSource | undefined): boolean {
  const permissions = navigator.permissions;
  if (
    !permissions ||
    (permissions as unknown as Record<symbol, unknown>)[PERMISSIONS_QUERY_MARKER] === true
  ) {
    return false;
  }
  const query = permissions.query.bind(permissions);
  permissions.query = async (descriptor: PermissionDescriptor): Promise<PermissionStatus> =>
    (descriptor as { name: string }).name === 'bluetooth'
      ? buildPermissionStatus(globalThis as Window & typeof globalThis, {
          answer: await answerFromGrants(api(), (descriptor as { deviceId?: unknown }).deviceId),
        })
      : query(descriptor);
  return true;
}
