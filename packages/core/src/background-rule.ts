/**
 * A rule a page offers with its background connection
 * (`requestBackgroundConnection({ deviceId, rule })`): when the device notifies a value on one
 * characteristic that a data filter matches, the beacio app writes the next of a few values to another
 * characteristic. The person approves the rule once in the beacio app.
 *
 * Characteristics are the objects the page holds and values are `BufferSource`s, as in Web Bluetooth's
 * own dictionaries. The native side checks every value and refuses, never clamps, one out of range. A
 * type test locks these types to the wire's (`protocol/beacio-wire.generated.jtd`, generated from Swift).
 */

/** The trigger: the standard's data filter (`BluetoothDataFilterInit`) on a characteristic the page
 *  started notifications on. */
export interface BackgroundRuleWhenInit {
  characteristic: BluetoothRemoteGATTCharacteristic;
  /** 1 to 32 bytes a notified value must start with, under `mask`. */
  dataPrefix: BufferSource;
  /** Which bits of `dataPrefix` count: as many bytes as `dataPrefix`; every bit when absent. */
  mask?: BufferSource;
}

/** What the beacio app writes on a match: the next of `values`, in turn from the first. */
export interface BackgroundRuleSendInit {
  characteristic: BluetoothRemoteGATTCharacteristic;
  /** 1 to 8 values of 1 to 512 bytes, no two equal. */
  values: Array<BufferSource>;
  /** `'required'`: with response; `'never'`: without; by the characteristic's properties when absent. */
  response?: 'required' | 'never';
}

/** One set-up write: what the beacio app writes to `characteristic` each time it starts listening on a
 *  connection. */
export interface BackgroundRuleSetupInit {
  characteristic: BluetoothRemoteGATTCharacteristic;
  /** 1 to 512 bytes. */
  value: BufferSource;
  /** `'required'`: with response; `'never'`: without; by the characteristic's properties when absent. */
  response?: 'required' | 'never';
}

/** Explicit stops; both count within one session of the rule. */
export interface BackgroundRuleStopInit {
  /** Stop after this many writes in a session: 1 to 100000. */
  afterWrites?: number;
  /** Stop when a session has lasted this long: 1 to 28800000 ms, 28800000 when absent. */
  afterDuration?: number;
}

/** A rule a page offers with `requestBackgroundConnection({ deviceId, rule })`. */
export interface BackgroundRuleInit {
  when: BackgroundRuleWhenInit;
  send: BackgroundRuleSendInit;
  /** The least time from one write to the next: 500 to 600000 ms, 500 when absent. */
  minimumInterval?: number;
  stop?: BackgroundRuleStopInit;
  /** The site's name for the rule: 1 to 40 characters. */
  name?: string;
  /** The site's name for each value, one per value in their order: 1 to 24 characters each. */
  labels?: Array<string>;
  /** 1 to 8 writes the beacio app makes, in order, each time it starts listening on a connection. They must be
   *  safe to repeat. */
  setup?: Array<BackgroundRuleSetupInit>;
}

/** A registration's rule: the person's answer, as the Permissions API names it, and whether beacio
 *  runs it now. Fires `change` when either changes. */
export interface BackgroundRuleStatus extends EventTarget {
  readonly state: PermissionState;
  readonly active: boolean;
}
