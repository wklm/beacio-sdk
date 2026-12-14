/**
 * @beacio/core/auto internals: the navigator.permissions.query bluetooth patch (§4.1). The only
 * consumer is ./auto.
 *
 * The shim, with its honesty rules, is ./permissions-query, which the CDN script installs too.
 * Its status comes from ./permission-status, which page.js builds its own
 * status with.
 */
import { shimPermissionsQuery } from './permissions-query';
import type { GrantSource } from './permissions-query';

/**
 * Patches navigator.permissions.query to answer { name: 'bluetooth' } from `api`'s grants. ./auto
 * calls it only once detectPlatform() answered 'safari-extension', so navigator exists.
 */
export function patchPermissionsAPI(api: GrantSource): void {
  shimPermissionsQuery(() => api);
}
