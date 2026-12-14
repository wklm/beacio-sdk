/**
 * @beacio/core/auto internals: the raw-path foreground auto-reconnect supervisor (REQ-SDK-13).
 *
 * Moved verbatim out of auto.ts (pure-move split, no behaviour change); the
 * only consumer is ./auto.
 */

import type { RawAutoReconnectConfig } from './types';
import { parseReconnectOptions, runReconnect, thrownRefusesReconnect } from './reconnect-options';
import type { ResolvedReconnectOptions } from './reconnect-options';

// ---------------------------------------------------------------------------
// REQ-SDK-13 — Foreground auto-reconnect + subscription recovery for the RAW
// polyfilled navigator.bluetooth path.
//
// beacio's free foreground reconnect engine lives on the BeacioDevice wrapper
// (device.ts handleDisconnect/startAutoReconnect + notification-manager
// recoverSubscriptions). Real drop-in apps — a vanilla-JS demo page — consume
// the BARE global (navigator.bluetooth.requestDevice / device.gatt /
// characteristic.startNotifications) and so never reach that engine: a transient
// drop forces a full page reload.
//
// We close that gap WITHOUT touching the W3C facade surface or asking the app to
// instantiate Beacio: requestDevice's returned device is interposed by a thin,
// invariant-safe forwarding Proxy (get-trap only — it hides and lies about
// nothing, only swapping a handful of prototype METHOD identities, so frozen
// vendor instances and their readonly own props pass through untouched, unlike
// the facade's rejected hide-non-configurable Proxy). The interposer records the
// live gatt server, the discovered service UUIDs, and the (service,
// characteristic) pairs that had startNotifications active, then on an UNEXPECTED
// gattserverdisconnected runs the documented exponential backoff loop
// (defaults mirror AutoReconnectOptions: 1s/30s/2x/Infinity), reconnecting via
// the discovery fast-path (gatt.connectAndDiscover) when present and re-arming
// every recorded subscription. An intentional gatt.disconnect() flips a flag so
// the echoed event is ignored (matches device.ts:861 intentional/unexpected
// classification). Default-on for the beacio runtime; never installed off it.
// An attempt refused with SecurityError (beacio's gesture refusal after
// the user's Stop in its app) ends the loop; the page's own connect() from a
// tap reconnects, and the device stays disconnected until then.
// ---------------------------------------------------------------------------

/**
 * Per-device reconnect state shared between the interposing proxies and the
 * disconnect supervisor.
 */
interface SupervisorState {
  /** Live gatt server from the most recent connect()/connectAndDiscover(). */
  server: BluetoothRemoteGATTServer | null;
  /** Whether the app called gatt.disconnect() itself (→ ignore the echoed event). */
  intentional: boolean;
  /** Whether a backoff loop is already running (guards against re-entrancy). */
  reconnecting: boolean;
  abort: AbortController | null;
  /** `service|characteristic` → the UUIDs needed to re-walk + re-arm on reconnect. */
  subscriptions: Map<string, { service: string; characteristic: string }>;
}

/**
 * A transparent get-trap forwarding Proxy. The `overrides` map supplies replacement
 * values (typically wrapped methods) for specific keys; every other access reflects
 * the target faithfully so the proxy preserves all ES essential invariants —
 * including readonly own props on a frozen vendor instance — because it never hides
 * a property nor reports a value different from the target for any OWN property
 * (the overridden keys are prototype methods, which carry no own-descriptor on the
 * instance). This is why a plain forwarding interposer is safe here even though the
 * facade (which had to HIDE non-configurable vendor own props) could not be a Proxy.
 */
function forwardingProxy<T extends object>(target: T, overrides: { [key: string]: object }): T {
  // PROTOTYPE methods (EventTarget's addEventListener, the GATT class methods) are
  // bound to the target so they keep a valid `this` when called as `proxy.method()`
  // — otherwise WebKit throws "Illegal invocation" / private-field brand-check
  // errors. OWN function-valued props are returned UNBOUND so app-assigned event
  // handlers (navigator.bluetooth.onX = fn) round-trip with their exact identity
  // and so partial-mock own methods keep their jest-spy reference. Bindings are
  // cached per key for a STABLE identity across reads ([SameObject]).
  const boundCache = new Map<PropertyKey, (...args: Array<object>) => object>();
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (typeof prop === 'string' && Object.hasOwn(overrides, prop)) {
        return overrides[prop];
      }
      const value = Reflect.get(obj, prop, receiver);
      if (typeof value !== 'function') {return value;}
      if (Object.hasOwn(obj, prop)) {return value;}
      let bound = boundCache.get(prop);
      if (!bound) {
        bound = value.bind(obj) as (...a: Array<object>) => object;
        boundCache.set(prop, bound);
      }
      return bound;
    },
  });
}

/** Wrap a characteristic so start/stopNotifications keep the recovery registry in sync. */
function superviseCharacteristic(
  characteristic: BluetoothRemoteGATTCharacteristic,
  serviceUuid: string,
  state: SupervisorState,
): BluetoothRemoteGATTCharacteristic {
  const key = `${serviceUuid}|${characteristic.uuid}`;
  return forwardingProxy(characteristic, {
    startNotifications: async () => {
      const result = await characteristic.startNotifications();
      state.subscriptions.set(key, { service: serviceUuid, characteristic: characteristic.uuid });
      return result;
    },
    stopNotifications: async () => {
      const result = await characteristic.stopNotifications();
      state.subscriptions.delete(key);
      return result;
    },
  }) as BluetoothRemoteGATTCharacteristic;
}

/** Wrap a service so characteristics it hands out are supervised. */
function superviseService(
  service: BluetoothRemoteGATTService,
  state: SupervisorState,
): BluetoothRemoteGATTService {
  return forwardingProxy(service, {
    getCharacteristic: async (uuid: BluetoothCharacteristicUUID) => {
      const characteristic = await service.getCharacteristic(uuid);
      return superviseCharacteristic(characteristic, service.uuid, state);
    },
    getCharacteristics: async (uuid?: BluetoothCharacteristicUUID) => {
      const characteristics = await (service as {
        getCharacteristics: (u?: BluetoothCharacteristicUUID) => Promise<Array<BluetoothRemoteGATTCharacteristic>>;
      }).getCharacteristics(uuid);
      return characteristics.map((c) => superviseCharacteristic(c, service.uuid, state));
    },
  }) as BluetoothRemoteGATTService;
}

/** Wrap a gatt server so service lookups are supervised and the live server is recorded. */
function superviseServer(
  server: BluetoothRemoteGATTServer,
  state: SupervisorState,
): BluetoothRemoteGATTServer {
  state.server = server;
  return forwardingProxy(server, {
    getPrimaryService: async (uuid: BluetoothServiceUUID) => {
      const service = await server.getPrimaryService(uuid);
      return superviseService(service, state);
    },
    getPrimaryServices: async (uuid?: BluetoothServiceUUID) => {
      const services = await server.getPrimaryServices(uuid);
      return services.map((s) => superviseService(s, state));
    },
  }) as BluetoothRemoteGATTServer;
}

/** Wrap a device's gatt so connect/disconnect feed the supervisor. */
function superviseGatt(
  gatt: BluetoothRemoteGATTServer,
  state: SupervisorState,
): BluetoothRemoteGATTServer {
  return forwardingProxy(gatt, {
    connect: async () => {
      state.intentional = false;
      const server = await gatt.connect();
      return superviseServer(server, state);
    },
    disconnect: () => {
      // App-initiated teardown — the next gattserverdisconnected is its echo and
      // must NOT trigger auto-reconnect (matches device.ts:861).
      state.intentional = true;
      state.abort?.abort();
      state.subscriptions.clear();
      state.server = null;
      gatt.disconnect();
    },
  }) as BluetoothRemoteGATTServer;
}

/** Re-acquire and re-subscribe every recorded characteristic after a reconnect. */
async function recoverSubscriptions(
  server: BluetoothRemoteGATTServer,
  state: SupervisorState,
): Promise<void> {
  for (const { service, characteristic } of [...state.subscriptions.values()]) {
    try {
      const svc = await server.getPrimaryService(service);
      const ch = await svc.getCharacteristic(characteristic);
      await ch.startNotifications();
    } catch {
      // Characteristic may no longer exist after a firmware/service change; drop
      // the stale entry so we stop trying to re-arm it (mirrors
      // notification-manager.recoverSubscriptions deleting stale registry keys).
      state.subscriptions.delete(`${service}|${characteristic}`);
    }
  }
}

/** Run the documented exponential-backoff reconnect loop after an unexpected drop. */
function startReconnectLoop(state: SupervisorState, backoff: ResolvedReconnectOptions): void {
  if (state.reconnecting) {return;}
  const server = state.server;
  if (!server) {return;}
  state.reconnecting = true;

  // Snapshot which UUIDs to discover so the fast-path can warm them in one round-trip.
  const serviceUUIDs = [...new Set([...state.subscriptions.values()].map((s) => s.service))];

  const controller = new AbortController();
  state.abort = controller;
  void runReconnect(backoff, controller.signal, async () => {
    const fastPath = (server as {
      connectAndDiscover?: (uuids: Array<BluetoothServiceUUID>) => Promise<Array<BluetoothRemoteGATTService>>;
    }).connectAndDiscover;
    if (typeof fastPath === 'function' && serviceUUIDs.length > 0) {
      await fastPath.call(server, serviceUUIDs);
    } else {
      await server.connect();
    }
    await recoverSubscriptions(server, state);
  }, thrownRefusesReconnect).finally(() => {
    state.reconnecting = false;
    if (state.abort === controller) {state.abort = null;}
  });
}

/**
 * Interpose a foreground auto-reconnect supervisor over a device returned by the
 * polyfilled requestDevice. No-op-safe: a device without addEventListener/gatt
 * (e.g. a partial shape) is returned untouched.
 */
function superviseDevice(device: BluetoothDevice, backoff: ResolvedReconnectOptions): BluetoothDevice {
  if (!device || typeof device.addEventListener !== 'function') {return device;}

  const state: SupervisorState = {
    server: null,
    intentional: false,
    reconnecting: false,
    abort: null,
    subscriptions: new Map(),
  };

  // Attach to the RAW device so we see the extension's gattserverdisconnected
  // regardless of any listener the app adds through the wrapper.
  device.addEventListener('gattserverdisconnected', () => {
    if (state.intentional) {
      state.intentional = false;
      return;
    }
    startReconnectLoop(state, backoff);
  });

  let supervisedGatt: BluetoothRemoteGATTServer | undefined;
  return forwardingProxy(device, {
    get gatt(): BluetoothRemoteGATTServer | undefined {
      const raw = device.gatt;
      if (!raw) {return undefined;}
      // Cache so the intentional flag set via device.gatt.disconnect() is visible
      // to the same supervised gatt the app keeps using ([SameObject]-style).
      if (!supervisedGatt) {supervisedGatt = superviseGatt(raw, state);}
      return supervisedGatt;
    },
  } as { [key: string]: object }) as BluetoothDevice;
}

/**
 * Wrap a vendor API's requestDevice so every returned device is supervised
 * (REQ-SDK-13). Returns the SAME api object when auto-reconnect is disabled or the
 * api has no requestDevice, so the W3C facade build is unaffected off the feature.
 */
export function withAutoReconnect(api: object): object {
  const raw = (typeof window !== 'undefined'
    ? (window as { beacioAutoReconnect?: RawAutoReconnectConfig }).beacioAutoReconnect
    : undefined) ?? {};
  const source = api as { requestDevice?: (...args: Array<RequestDeviceOptions>) => Promise<BluetoothDevice> };
  if (raw.enabled === false || typeof source.requestDevice !== 'function') {return api;}
  let backoff: ResolvedReconnectOptions;
  try {
    backoff = parseReconnectOptions(raw);
  } catch (error) {
    console.warn('[beacio] Automatic reconnection disabled: invalid configuration.', error);
    return api;
  }

  const originalRequestDevice = source.requestDevice.bind(api);
  return forwardingProxy(api, {
    requestDevice: async (...args: Array<RequestDeviceOptions>) => {
      const device = await originalRequestDevice(...args);
      return superviseDevice(device, backoff);
    },
  });
}
