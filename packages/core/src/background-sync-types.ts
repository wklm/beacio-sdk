// Background-sync types of the public @beacio/core API, moved whole out of types.ts (which re-exports
// them) so each file stays under the staged-file size policy.

import type { BackgroundProgram } from './background-program';
import type { BackgroundRuleInit, BackgroundRuleStatus } from './background-rule';

/** Options for registering a background keep-alive connection: with a program, with a rule, or with
 *  neither, never with both. */
export type BackgroundConnectionOptions =
  | {
      /** Unique identifier of the device to maintain a background connection to (from `BeacioDevice.id`). */
      deviceId: string;
      /**
       * A background program the companion app runs while it holds this connection, best-effort,
       * on its own timer: `activeWhen: 'always'` on a `uniform` or `split` timer (2000 to 600000 ms).
       * It is checked at the registration, which rejects one the companion app cannot run, and
       * replaces the one registered before; a registration of the same device with no program keeps
       * it, and one of another device drops it.
       */
      program?: BackgroundProgram;
      rule?: never;
    }
  | {
      /** Unique identifier of the device to maintain a background connection to (from `BeacioDevice.id`). */
      deviceId: string;
      /** The rule the beacio app runs once the person approves it. */
      rule: BackgroundRuleInit;
      program?: never;
    };

/**
 * Notification permission state, mirroring the Notification API.
 *
 * - `'granted'` -- User has allowed notifications
 * - `'denied'` -- User has blocked notifications
 * - `'prompt'` -- User has not yet been asked
 */
export type NotificationPermissionState = 'granted' | 'denied' | 'prompt';

/**
 * Template for iOS notifications delivered by background sync.
 * Supports placeholder interpolation: `{{value.utf8}}`, `{{value.hex}}`, `{{deviceName}}`, `{{timestamp}}`.
 */
export interface NotificationTemplate {
  /** Notification title. Supports `{{placeholder}}` interpolation. */
  title: string;
  /** Notification body text. Supports `{{placeholder}}` interpolation. */
  body: string;
  /** Deep-link URL opened when the user taps the notification. */
  url?: string;
  /** Play the default notification sound. Defaults to true when omitted. */
  sound?: boolean;
}

/** Configuration for an interactive reply action on a notification. */
export interface ReplyActionConfig {
  /** Button label shown in the notification (e.g. "Reply", "Send Command"). */
  actionTitle: string;
  /** Placeholder text in the reply text field. */
  placeholder?: string;
}

/**
 * Decoder format applied to raw characteristic bytes before evaluating a {@link NotificationCondition}.
 * Determines how the raw `DataView` bytes are interpreted as a numeric value.
 */
export type ConditionDecoder = 'uint8' | 'int16be' | 'int16le' | 'int32be' | 'float32le' | 'float32be';

/**
 * Comparison operator for evaluating whether a characteristic value should trigger a notification.
 *
 * - `'changed'` -- Fire when the decoded value differs from the previous reading
 * - `'always'` -- Fire on every characteristic update regardless of value
 * - Numeric operators compare the decoded value against {@link NotificationCondition.threshold}
 */
export type ConditionOperator = 'gt' | 'lt' | 'gte' | 'lte' | 'eq' | 'neq' | 'changed' | 'always';

/** Condition that must be met for a background characteristic notification to fire. */
export type NotificationCondition = {
  /** How to decode the raw characteristic bytes into a number. */
  decode: ConditionDecoder;
  /**
   * Byte offset into the characteristic value where the scalar is decoded.
   * Defaults to `0`. Lets a condition read past the start of a vendor frame —
   * e.g. a vendor device's CMD `0x01` reply puts the settings bitmask at
   * byte 14 and the auto-shutoff countdown at byte 9.
   */
  byteOffset?: number;
  /**
   * Optional bitwise-AND mask applied to the decoded **integer** before the
   * comparison, to isolate a single status bit in a packed flags byte. For
   * example, `{ decode: 'uint8', byteOffset: 14, mask: 0x02, operator: 'eq',
   * threshold: 2 }` fires on a vendor device's "setpoint reached" (byte 14, bit 1).
   * Ignored for the `float32*` decoders.
   */
  mask?: number;
  /**
   * Optional multiplier applied to the decoded value before the comparison, so
   * a raw integer can be compared in engineering units (e.g. a uint16 that is
   * `÷10 = °C` uses `scale: 0.1`, letting `threshold` be a real temperature).
   */
  scale?: number;
} & (
  {
    /** Comparison operator for edge-triggered notifications that do not compare against a fixed threshold. */
    operator: 'changed' | 'always';
  } | {
    /** Comparison operator to evaluate against `threshold`. */
    operator: Exclude<ConditionOperator, 'changed' | 'always'>;
    /** Reference value for numeric comparison operators. */
    threshold: number;
  }
);

/**
 * Options for registering background characteristic notifications.
 * When the condition is met, an iOS notification is delivered using the template.
 */
export interface CharacteristicNotificationOptions {
  /** Device identifier (from `BeacioDevice.id`). */
  deviceId: string;
  /** GATT service UUID containing the characteristic. Accepts names, 4/8-hex, or full 128-bit UUIDs. */
  serviceUUID: BluetoothServiceUUID;
  /** GATT characteristic UUID to monitor. Accepts names, 4/8-hex, or full 128-bit UUIDs. */
  characteristicUUID: BluetoothCharacteristicUUID;
  /** Notification content template with placeholder support. */
  template: NotificationTemplate;
  /** Condition that must be satisfied for the notification to fire. */
  condition: NotificationCondition;
  /** Optional interactive reply action attached to the notification. */
  replyAction?: ReplyActionConfig;
  /** Minimum seconds between consecutive notifications for this registration. Prevents notification spam. */
  cooldownSeconds?: number;
}

/** Filter criteria for beacon scanning. Multiple filters are OR-combined. */
export interface BeaconScanFilter {
  /** Service UUIDs to match in advertisement data. */
  services?: Array<BluetoothServiceUUID>;
  /** Match devices whose name starts with this prefix (case-sensitive). */
  namePrefix?: string;
}

/** Options for registering a background beacon scan that delivers iOS notifications on discovery. */
export interface BeaconScanningOptions {
  /** One or more filters to match against BLE advertisements. Filters are OR-combined. */
  filters: Array<BeaconScanFilter>;
  /** Minimum seconds between consecutive beacon notifications. Prevents notification spam. */
  cooldownSeconds?: number;
  /** Notification content template delivered when a matching beacon is found. */
  template: NotificationTemplate;
}

/**
 * Discriminator for background sync registration types.
 *
 * - `'connection'` -- Keep-alive device connection
 * - `'characteristic-notification'` -- Characteristic value monitoring with iOS notifications
 * - `'beacon-scan'` -- BLE advertisement scanning with iOS notifications
 */
export type BackgroundRegistrationType =
  | 'connection'
  | 'characteristic-notification'
  | 'beacon-scan';

/** Handle for an active background sync registration. Use to update or cancel the registration. */
export interface BackgroundRegistration {
  /** Unique identifier for this registration. */
  readonly id: string;
  /** The kind of background operation this registration represents. */
  readonly type: BackgroundRegistrationType;
  /** Unix timestamp (ms) when the registration was created. */
  readonly createdAt: number;
  /** Unix timestamp (ms) of the last time this registration triggered a notification. */
  readonly lastTriggeredAt?: number;
  /** A connection registration's rule, when it offered one. */
  readonly rule?: BackgroundRuleStatus;
  /** Cancel this registration and stop the background operation. */
  unregister(): Promise<void>;
  /** Update the notification template for this registration. */
  update(template: Partial<NotificationTemplate>): Promise<void>;
}

/**
 * Background sync API for maintaining BLE connections and delivering iOS notifications
 * when Safari is not in the foreground.
 *
 * Access via `ble.backgroundSync`. Requires the companion app to be running in IPC relay mode.
 * Falls back to a stub that throws `BLUETOOTH_UNAVAILABLE` when Bluetooth is unavailable
 * or `GATT_OPERATION_FAILED` when the extension runtime is missing.
 */
export interface BeacioBackgroundSync {
  /** Request iOS notification permission. Must be granted before registering notification-based syncs. */
  requestPermission(): Promise<NotificationPermissionState>;
  /** Register a keep-alive background connection to a device. */
  requestBackgroundConnection(options: BackgroundConnectionOptions): Promise<BackgroundRegistration>;
  /** Register characteristic monitoring with iOS notification delivery. */
  registerCharacteristicNotifications(options: CharacteristicNotificationOptions): Promise<BackgroundRegistration>;
  /** Register beacon scanning with iOS notification delivery on discovery. */
  registerBeaconScanning(options: BeaconScanningOptions): Promise<BackgroundRegistration>;
  /** List all active background sync registrations for the current origin. */
  getRegistrations(): Promise<Array<BackgroundRegistration>>;
  /** Cancel a registration by ID. */
  unregister(registrationId: string): Promise<void>;
  /** Update the notification template of an existing registration. */
  update(registrationId: string, template: Partial<NotificationTemplate>): Promise<void>;
  /** Release all resources held by the background sync manager. */
  destroy(): void;
  /** Alias for {@link requestBackgroundConnection}. */
  connect(options: BackgroundConnectionOptions): Promise<BackgroundRegistration>;
  /** Alias for {@link registerCharacteristicNotifications}. */
  subscribe(options: CharacteristicNotificationOptions): Promise<BackgroundRegistration>;
  /** Alias for {@link registerBeaconScanning}. */
  scan(options: BeaconScanningOptions): Promise<BackgroundRegistration>;
  /** Alias for {@link getRegistrations}. */
  list(): Promise<Array<BackgroundRegistration>>;
}
