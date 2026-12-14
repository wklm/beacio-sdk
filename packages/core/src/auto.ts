/**
 * @beacio/core/auto — Transparent Web Bluetooth polyfill.
 *
 * Usage: import '@beacio/core/auto';
 *
 * - Chrome/Edge (native bluetooth): no-op
 * - Safari iOS (with extension): ensures navigator.bluetooth maps to extension API
 * - Safari iOS (without extension): lazy-loads install prompt on first requestDevice()
 * - Unsupported platforms: no-op (graceful degradation)
 */

import { detectPlatform, getBluetoothAPI, CDN_STUB_MARKER } from './platform';
import { BluetoothUUID } from './uuid';
import { BEACIO_EVENTS } from './events';
// S5-D: the unsupported-platform-install CONDITION row + factory. RELATIVE import on
// purpose — tsup knows nothing of the repo's BEACIO_ALIASES and must not need to.
// auto.mjs budget note: tree-shaking carries exactly this one row (MAX_AUTO_GZIP pin).
import { UNSUPPORTED_PLATFORM_INSTALL, beacioDomException } from './error-conditions';

import { patchPermissionsAPI } from './auto-permissions';
import { W3C_BLUETOOTH_MEMBERS, isEventHandlerMember, buildW3CFacade } from './auto-w3c-facade';
import { withAutoReconnect } from './auto-reconnect';

/**
 * §4 IDL-shaped fallback for platforms with no Web Bluetooth support
 * (unsupported-platform-stub-shape-nonconformant): a real EventTarget with
 * the full Bluetooth member set. requestDevice rejects with a NotFoundError
 * DOMException (never a plain Error), getAvailability resolves false,
 * getDevices resolves [], referringDevice is null.
 */
function createUnsupportedBluetoothStub(): object {
  class BeacioUnsupportedBluetooth extends EventTarget {}
  const stub = new BeacioUnsupportedBluetooth();

  Object.defineProperty(stub, 'requestDevice', {
    value: async (..._args: Array<RequestDeviceOptions>) => {
      // Lazy-load the local detect surface for the install banner. detect now
      // lives INSIDE @beacio/core (src/detect/), so this is an intra-package
      // dynamic import — code-split into its own chunk so the eager polyfill
      // graph never carries the banner UI until the unsupported stub is used.
      // REQ-SDK-07: this zero-config call passes NO lang, so the banner's i18n
      // seam (src/detect/i18n.ts resolveStrings) derives the language from
      // navigator.language — a German-locale iPhone gets the German banner with
      // no config here. An explicit `lang` is only ever supplied by a caller that
      // wires showInstallBanner/initBeacio directly (e.g. a demo page passes
      // lang:'de'); core's stub stays config-free and localizable.
      try {
        const detect = await import('./detect');
        if (typeof detect.showInstallBanner === 'function') {
          detect.showInstallBanner();
        }
      } catch {
        // Defensive — the banner import must never break the rejection path.
      }
      // §4 requestDevice: when no device/chooser can ever match, the spec
      // rejection class is NotFoundError — never a plain Error. The sentence's
      // LEADING clause is Chromium's WEB_BLUETOOTH_NOT_SUPPORTED verbatim; only
      // the full beacio sentence may ever classify EXTENSION_NOT_INSTALLED.
      throw beacioDomException(UNSUPPORTED_PLATFORM_INSTALL);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(stub, 'getAvailability', {
    value: async () => false,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(stub, 'getDevices', {
    value: async () => [],
    writable: true,
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(stub, 'referringDevice', {
    get: () => null,
    enumerable: true,
    configurable: true,
  });

  for (const member of W3C_BLUETOOTH_MEMBERS) {
    if (!isEventHandlerMember(member)) {continue;}
    const eventType = member.slice(2);
    let current: EventListener | null = null;
    Object.defineProperty(stub, member, {
      get: () => current,
      set: (next: EventListener | null) => {
        if (current !== null) {stub.removeEventListener(eventType, current);}
        current = typeof next === 'function' ? (next) : null;
        if (current !== null) {stub.addEventListener(eventType, current);}
      },
      enumerable: true,
      configurable: true,
    });
  }

  // Marker so detectPlatform()/getBluetoothAPI() never mistake our own stub
  // for a native implementation (same convention as the CDN stubs). Keyed off the
  // shared CDN_STUB_MARKER so the writer can never drift from the readers.
  Object.defineProperty(stub, CDN_STUB_MARKER, {
    value: true,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  return stub;
}

let polyfillApplied = false;

/**
 * Install the transparent W3C `navigator.bluetooth` polyfill for the current
 * platform (no-op on native/unsupported per the branches below). Runs once at
 * module load via the bottom-of-file call for `import '@beacio/core/auto'`
 * consumers; also EXPORTED so the consolidated `browser-auto` entry can invoke
 * it explicitly (a bare side-effect import is tree-shakeable under the package's
 * `sideEffects` allowlist). Idempotent: the module-level guard makes a second
 * call a no-op so the two entry points never double-register the permissions
 * shim or the extension-ready listener.
 */
export function applyPolyfill(): void {
  if (polyfillApplied) {return;}
  if (typeof navigator === 'undefined') {return;}
  polyfillApplied = true;

  const bluetoothNavigator = navigator as Navigator & {
    bluetooth?: Bluetooth;
  };

  // Expose BluetoothUUID global (spec §4) on all platforms
  if (typeof window !== 'undefined' && !(window as { BluetoothUUID?: object }).BluetoothUUID) {
    (window as { BluetoothUUID?: object }).BluetoothUUID = BluetoothUUID;
  }

  // §10 [SecureContext] (polyfill-installs-in-insecure-contexts): the spec
  // marks `Navigator.bluetooth` [SecureContext], so plain-http pages must
  // never get the attribute — not even the throwing "unsupported" stub — and
  // navigator.permissions must stay unpatched. BluetoothUUID (above) is a
  // plain global and may stay. `=== false` keeps SSR/legacy environments that
  // do not implement isSecureContext on their previous behavior.
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return;
  }

  const platform = detectPlatform();

  if (platform === 'native') {
    // Chrome, Edge, etc. — native Web Bluetooth already works.
    //
    // A DORMANT beacio origin also detects as 'native': the extension's page
    // bootstrap occupies navigator.bluetooth before navigator.beacio (and its
    // __beacio sentinel) mounts on activation. Re-derive the platform when the
    // extension announces itself, so an extension without its own §4.1 shim
    // still gets the SDK's; on genuine Chrome/Edge the event never fires.
    //
    // navigator.bluetooth is deliberately NOT touched here: the bootstrap
    // facade owns it ([SameObject]), which is also why the safari-extension
    // branch's own `!bluetoothNavigator.bluetooth` guard below stands down.
    // window.beacioIOS needs no mirror either — the injected script mounts it
    // itself post-activation.
    if (typeof window !== 'undefined') {
      window.addEventListener(BEACIO_EVENTS.EXTENSION_READY, () => {
        if (detectPlatform() !== 'safari-extension') {return;}
        const api = getBluetoothAPI();
        if (api) {
          patchPermissionsAPI(api);
        }
      }, { once: true });
    }
    return;
  }

  if (platform === 'safari-extension') {
    // Extension provides the full vendor surface on navigator.beacio. We expose
    // two distinct facades here:
    //   1. navigator.bluetooth — W3C-only proxy (requestDevice, getAvailability,
    //      getDevices, onavailabilitychanged, EventTarget). Non-standard iOS
    //      members (peripheral, backgroundSync, getCapabilities) are hidden so
    //      portable code matches Chrome/Edge exactly.
    //   2. window.beacioIOS — vendor-prefixed iOS capabilities. The extension
    //      already mounts this; we only mirror when missing (e.g. if the
    //      polyfill loads in a context where it wasn't mounted).
    const api = getBluetoothAPI();
    if (api && !bluetoothNavigator.bluetooth) {
      // [SameObject] (navigator-bluetooth-getter-new-proxy-per-access): build
      // the facade ONCE — every access returns the identical object with
      // stable method identities. The facade is built over the auto-reconnect
      // interposer (REQ-SDK-13) so requestDevice hands back supervised devices on
      // the beacio runtime; every other W3C member forwards to the vendor api
      // unchanged, and the surface is byte-for-byte identical off the feature.
      const facade = buildW3CFacade(withAutoReconnect(api));
      Object.defineProperty(navigator, 'bluetooth', {
        get: () => facade,
        configurable: true,
      });
    }
    if (typeof window !== 'undefined' && !(window as { beacioIOS?: object }).beacioIOS) {
      const apiRec = api as { peripheral?: object; backgroundSync?: object; getCapabilities?: () => object } | undefined;
      const ios = apiRec?.peripheral || apiRec?.backgroundSync
        ? { peripheral: apiRec.peripheral, backgroundSync: apiRec.backgroundSync, getCapabilities: () => apiRec?.getCapabilities?.() }
        : undefined;
      if (ios) {
        Object.defineProperty(window, 'beacioIOS', {
          value: Object.freeze(ios as { peripheral?: object; backgroundSync?: object; getCapabilities?: () => object }), writable: false, enumerable: true, configurable: false,
        });
      }
    }
    // Permissions API (§4.1): extension active — honest shim backed by the
    // native grant query. State is 'prompt' (never synthetic 'granted').
    if (api) {
      patchPermissionsAPI(api);
    }
    return;
  }

  // Unsupported or Safari without extension — install the §4 IDL-shaped stub
  // (unsupported-platform-stub-shape-nonconformant).
  // navigator.permissions is intentionally NOT patched here: with no working
  // bluetooth API behind it, a synthetic PermissionStatus would be a lie —
  // the browser's native TypeError on the name matches Chrome's behavior.
  // [SameObject]: one stub for the page's lifetime — and ONLY when the slot is
  // free. A truthy navigator.bluetooth on an 'unsupported' page is always a
  // CDN_STUB_MARKER-stamped stub someone else installed (a real implementation
  // would have detected as 'native'), so the SDK owns nothing there.
  const ownStub: object | null = bluetoothNavigator.bluetooth ? null : createUnsupportedBluetoothStub();
  if (ownStub !== null) {
    Object.defineProperty(navigator, 'bluetooth', {
      get: () => ownStub,
      configurable: true,
    });
  }

  // §10 (api-unavailable-at-document-start): this one-shot probe can lose
  // the race against the extension's injected script — the throwing
  // "unsupported" stub must not stay installed forever on a page where the
  // extension comes up moments later. Re-bind deterministically on the
  // extension's ready signal. Registered even when the slot was already taken:
  // the §4.1 shim is slot-owner-independent, so a page whose navigator.bluetooth
  // belongs to the CDN script still gets the honest permissions shim.
  if (typeof window !== 'undefined') {
    window.addEventListener(BEACIO_EVENTS.EXTENSION_READY, () => {
      if (detectPlatform() !== 'safari-extension') {return;}
      const api = getBluetoothAPI();
      if (!api) {return;}
      // Ownership: only ever swap the stub THIS module created — compared by
      // IDENTITY, never by CDN_STUB_MARKER (the CDN stamps the same marker).
      // A CDN stub, a bootstrap facade or a native impl keeps the slot.
      const current = (navigator as { bluetooth?: object }).bluetooth;
      if (ownStub !== null && (current === undefined || current === ownStub)) {
        const upgraded = buildW3CFacade(withAutoReconnect(api));
        Object.defineProperty(navigator, 'bluetooth', {
          get: () => upgraded,
          configurable: true,
        });
      }
      // Extension active — the honest §4.1 permissions shim now applies.
      patchPermissionsAPI(api);
    }, { once: true });
  }
}

applyPolyfill();
