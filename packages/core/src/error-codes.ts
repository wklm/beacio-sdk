// Moved verbatim out of error-taxonomy.ts (pure-move split under the 20 KB staged-file cap).

/**
 * Machine-readable error codes for all Beacio operations.
 * Use in catch blocks to handle specific failure modes.
 *
 * @example
 * ```typescript
 * try {
 *   await device.read('heart_rate', 'heart_rate_measurement')
 * } catch (e) {
 *   if (e instanceof BeacioError) {
 *     switch (e.code) {
 *       case 'DEVICE_DISCONNECTED': await device.connect(); break;
 *       case 'CHARACTERISTIC_NOT_READABLE': device.subscribe(...); break;
 *       default: console.error(e.suggestion);
 *     }
 *   }
 * }
 * ```
 */
export type BeacioErrorCode =
  /** Invalid argument passed to an SDK method (e.g. negative timeout, malformed UUID). Not retriable. */
  | 'INVALID_PARAMETER'
  /** Browser or platform does not support Web Bluetooth at all. Not retriable. */
  | 'BLUETOOTH_UNAVAILABLE'
  /** The Beacio Safari extension is not installed. Show an install banner via `@beacio/core/detect`. Not retriable. */
  | 'EXTENSION_NOT_INSTALLED'
  /**
   * The Beacio Safari extension is installed but has not been enabled for THIS
   * origin (Safari's per-site extension grant), so `navigator.bluetooth` is inert
   * here. Distinct from {@link EXTENSION_NOT_INSTALLED} (nothing installed at all)
   * and from `DEVICE_NOT_FOUND` (the radio ran and found nothing) — the recovery is to
   * allow beacio on every website in Safari's extension settings, not "move the device closer".
   * Not retriable.
   */
  | 'EXTENSION_NOT_ENABLED'
  /** User denied Bluetooth permission, or the call was not triggered by a user gesture. Not retriable. */
  | 'PERMISSION_DENIED'
  /** A device write session lacks approval for this operation or target. Not retriable. */
  | 'CONSENT_REQUIRED'
  /** No BLE device matched the given scan filters, or the device picker returned empty. Not retriable. */
  | 'DEVICE_NOT_FOUND'
  /** GATT operation attempted on a disconnected device. Retriable -- call `connect()` first. */
  | 'DEVICE_DISCONNECTED'
  /** Device did not respond within the connection timeout window. Retriable -- check range and advertising state. */
  | 'CONNECTION_TIMEOUT'
  /** The requested GATT service UUID was not found on the connected device. Not retriable. */
  | 'SERVICE_NOT_FOUND'
  /** The requested characteristic UUID was not found in the specified service. Not retriable. */
  | 'CHARACTERISTIC_NOT_FOUND'
  /** The characteristic does not support the read property. Use `subscribe()` for notify-only characteristics. Not retriable. */
  | 'CHARACTERISTIC_NOT_READABLE'
  /** The characteristic does not support write or writeWithoutResponse. Not retriable. */
  | 'CHARACTERISTIC_NOT_WRITABLE'
  /** The characteristic does not support notify or indicate. Use `read()` for polling. Not retriable. */
  | 'CHARACTERISTIC_NOT_NOTIFIABLE'
  /** Generic GATT failure (device busy, stack error, disconnected mid-operation). Retriable. */
  | 'GATT_OPERATION_FAILED'
  /** A BLE scan is already running. Stop the current scan before starting a new one. Retriable. */
  | 'SCAN_ALREADY_IN_PROGRESS'
  /** `Beacio.maxConnections` limit reached. Disconnect another device before connecting. Not retriable. */
  | 'CONNECTION_LIMIT_REACHED'
  /** User dismissed the device picker without selecting a device. Not retriable. */
  | 'USER_CANCELLED'
  /** A read/write/connect operation did not complete within the specified timeout. Retriable. */
  | 'TIMEOUT'
  /** A chunked write may have taken partial effect. Verify state before any further action. Not retriable. */
  | 'WRITE_INCOMPLETE';

/**
 * The ONE canonical label of Safari's per-extension grant control — the
 * Page Menu → beacio gesture target. Defined exactly once here,
 * in the shared leaf both the SDK entry and the detect subpath already bundle
 * (so composing it adds no bundle weight to either), and composed into every
 * user-facing surface that names the control. No core string names it now: the
 * detect packs (`detect/i18n.ts`) since 2026-11-12 (one wording
 * on iPhone, iPad and Mac) and the `errors.ts` SUGGESTIONS since Mac Safari support both name
 * the destination, Safari's extension settings; the README and tests compare
 * against it. Truths it pins:
 *  - U9-DOCS-COHERENCE — this is the ~30-site canonical spelling;
 *  - R-43's GRANT_WORDING_CANONICAL anchor — canonical REQUIRED on live
 *    surfaces; the dropped-"on" legacy spelling is tolerated only on archived
 *    leaving artifacts;
 *  - the OUTCOME F-B device split (iOS 26.6) — the Settings-app row is a
 *    DIFFERENT control ("Other Websites") and must never be canonicalized
 *    into this label.
 */
export const IOS_GRANT_WORDING_CANONICAL = 'Allow on Every Website';

/**
 * Codes that are safe to retry. `BeacioError.isRetriable` is computed from this
 * set, `withRetry` obeys it, and the branded card shows a retry affordance for
 * exactly these — one set, so the SDK and the UI can never disagree.
 */
export const RETRIABLE_CODES: ReadonlySet<BeacioErrorCode> = new Set<BeacioErrorCode>([
  'DEVICE_DISCONNECTED',
  'CONNECTION_TIMEOUT',
  'GATT_OPERATION_FAILED',
  'TIMEOUT',
  'SCAN_ALREADY_IN_PROGRESS',
]);

/**
 * Per-code backoff hint applied to a CLASSIFIED native failure
 * (`BeacioError.from`). Reproduces the `{ retryAfterMs: 1000 }` that used to be
 * repeated at each of the four disconnect/timeout classification sites. A code
 * absent here yields `undefined`, i.e. "no hint — use the caller's backoff".
 */
export const RETRY_AFTER_MS: Readonly<Partial<Record<BeacioErrorCode, number>>> = {
  DEVICE_DISCONNECTED: 1000,
  TIMEOUT: 1000,
};
