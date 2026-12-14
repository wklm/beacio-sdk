/**
 * @beacio/core/auto internals: the W3C Bluetooth member set and the W3C facade builder.
 *
 * Moved verbatim out of auto.ts (pure-move split, no behaviour change); the
 * only consumer is ./auto.
 */

/**
 * Members allowed on the polyfilled `navigator.bluetooth`. Everything else
 * (peripheral, backgroundSync, getCapabilities, debug, __beacio, etc.) is
 * filtered out so the polyfill surface matches the W3C Web Bluetooth spec
 * exactly. iOS-specific capabilities are reached via `window.beacioIOS`.
 */
export const W3C_BLUETOOTH_MEMBERS: ReadonlySet<string> = new Set([
  // Bluetooth interface (spec §4)
  'requestDevice',
  'getAvailability',
  'getDevices',
  // §4 "[SameObject] readonly attribute BluetoothDevice? referringDevice" —
  // constant null on iOS (no referring-device navigation mechanism exists),
  // but the attribute must be present and read null, never undefined.
  'referringDevice',
  // §6.6.6 IDL event handlers — Bluetooth includes
  // BluetoothDeviceEventHandlers, CharacteristicEventHandlers AND
  // ServiceEventHandlers, so all mixin onX attributes are part of the
  // standard surface (bubbled §6.6.1 tree events are handled at the root).
  'onavailabilitychanged',
  'onadvertisementreceived',
  'ongattserverdisconnected',
  'oncharacteristicvaluechanged',
  'onserviceadded',
  'onservicechanged',
  'onserviceremoved',
  // EventTarget
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
]);

/**
 * Event-handler IDL attributes must round-trip with identity (the getter
 * returns the exact function assigned) and their accessors must run against
 * the real Bluetooth instance — never bind them and never route their
 * get/set through the proxy receiver.
 */
export function isEventHandlerMember(prop: string): boolean {
  return prop.startsWith('on');
}

/**
 * W3C facade over the live vendor API.
 *
 * A PLAIN EventTarget-derived object instead of a Proxy
 * (facade-proxy-violates-essential-invariants): the injected vendor object
 * carries NON-CONFIGURABLE own properties (`debug`, `__beacio`), and any
 * Proxy whose traps hide non-configurable target properties throws
 * TypeError during ordinary introspection (Object.keys, spread, `in`,
 * JSON.stringify). A plain object satisfies every ES invariant by
 * construction — vendor members are simply absent.
 *
 * - Methods are bound ONCE at build time → stable identities ([SameObject]
 *   method-identity half of navigator-bluetooth-getter-new-proxy-per-access).
 * - onX EventHandler attributes forward get/set to the live instance so the
 *   accessor runs against its real private storage and assignment reads back
 *   (proxy-receiver-breaks-handler-attribute-readback).
 * - referringDevice forwards (defaulting to null per §4) and stays readonly.
 * - Expando writes behave like any plain platform object wrapper and never
 *   reach the vendor surface.
 */
export function buildW3CFacade(api: object): object {
  class BeacioW3CBluetooth extends EventTarget {}
  const facade = new BeacioW3CBluetooth();
  const source = api as { [key: string]: EventListener | BluetoothServiceUUID | BluetoothCharacteristicUUID | object };

  for (const member of W3C_BLUETOOTH_MEMBERS) {
    if (isEventHandlerMember(member)) {
      Object.defineProperty(facade, member, {
        get: () => (source[member] as EventListener) ?? null,
        set: (value) => { source[member] = value; },
        enumerable: true,
        configurable: true,
      });
      continue;
    }
    if (member === 'referringDevice') {
      Object.defineProperty(facade, member, {
        get: () => (source[member] as BluetoothDevice | null) ?? null,
        enumerable: true,
        configurable: true,
      });
      continue;
    }
    const value = source[member];
    if (typeof value === 'function') {
      Object.defineProperty(facade, member, {
        value: (value as (...args: Array<object>) => object).bind(api),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    // Members the live API does not implement as functions (e.g. EventTarget
    // methods on a partial mock) fall through to the facade's own inherited
    // EventTarget implementation.
  }
  return facade;
}
