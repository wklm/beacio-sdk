// Peripheral-mode types of the public @beacio/core API, moved whole out of types.ts (which re-exports
// them) so each file stays under the staged-file size policy.

/** Options for starting BLE peripheral advertising. */
export interface BeacioPeripheralAdvertisingOptions {
  /** Local name included in advertisement data. */
  localName?: string;
  /** Services to register before advertising begins. */
  services?: Array<BeacioPeripheralServiceDefinition>;
  /** Service UUIDs to include in advertisement packets. */
  serviceUUIDs?: Array<BluetoothServiceUUID>;
  /** Manufacturer-specific data included in advertisements. */
  manufacturerData?: Array<{
    /** Bluetooth SIG company identifier (e.g. 0x004C for Apple). */
    companyIdentifier: number;
    /** Raw manufacturer data payload. */
    data: BufferSource;
  }>;
  /** Service-specific data included in advertisements. */
  serviceData?: Array<{
    /** Service UUID this data is associated with. */
    service: BluetoothServiceUUID;
    /** Raw service data payload. */
    data: BufferSource;
  }>;
  /** Whether the peripheral accepts incoming connections. Defaults to true. */
  connectable?: boolean;
  /** Transmit power level in dBm included in advertisements. */
  txPower?: number;
}

/** Incoming write request from a connected central device. */
export interface BeacioPeripheralWriteRequest {
  /** Platform device identifier of the central. */
  deviceId?: string;
  /** CoreBluetooth central UUID. */
  centralUUID?: string;
  /** Target service UUID. */
  serviceUuid?: string;
  /** Target characteristic UUID. */
  characteristicUuid?: string;
  /** A zero-length write is valid. A failed decode has no payload. */
  value: DataView | null;
  /** True when the incoming frame could not be decoded. */
  decodeError?: boolean;
  /** Byte offset for prepared writes. */
  offset?: number;
  /** CoreBluetooth can omit the write mode. A false value cannot prove a response was requested. */
  withoutResponse?: boolean;
}

/** A central's first subscription or last unsubscribe. A link can stay open with no subscriptions. */
export interface BeacioPeripheralConnectionStateChange {
  /** Platform device identifier of the central. */
  deviceId?: string;
  /** CoreBluetooth central UUID. */
  centralUUID?: string;
  /** Whether this central has an active subscription. */
  connected?: boolean;
  /** Per-central subscription state. Use subscriptionchange for the characteristic's subscriber count. */
  subscriberCount?: number;
}

/** Subscription (notify/indicate) state change from a central device. */
export interface BeacioPeripheralSubscriptionChange {
  /** Platform device identifier of the central. */
  deviceId?: string;
  /** CoreBluetooth central UUID. */
  centralUUID?: string;
  /** Service UUID of the subscribed characteristic. */
  serviceUuid?: string;
  /** Characteristic UUID the central subscribed to or unsubscribed from. */
  characteristicUuid?: string;
  /** Whether the central is now subscribed (true) or unsubscribed (false). */
  subscribed?: boolean;
  /** Total subscriber count for this characteristic after the change. */
  subscriberCount?: number;
}

/** Options for sending a notification/indication to subscribed centrals. */
export interface BeacioPeripheralSendOptions {
  /** Service UUID containing the characteristic. */
  serviceUuid: string;
  /** Characteristic UUID to send the value update on. */
  characteristicUuid: string;
  /** Raw value to send as a notification/indication. */
  value: BufferSource;
}

/**
 * GATT characteristic property for peripheral-mode services.
 * Determines which operations centrals can perform on the characteristic.
 */
export type BeacioPeripheralCharacteristicProperty =
  | 'read'
  | 'write'
  | 'writeWithoutResponse'
  | 'notify'
  | 'indicate';

/** Definition of a characteristic within a peripheral-mode GATT service. */
export interface BeacioPeripheralCharacteristicDefinition {
  /** Characteristic UUID. Mutually exclusive with `uuid` (provide one). */
  characteristicUuid?: BluetoothCharacteristicUUID;
  /** Characteristic UUID (alias). Mutually exclusive with `characteristicUuid`. */
  uuid?: BluetoothCharacteristicUUID;
  /** Supported operations. Array form or object form (`{ read: true, notify: true }`). */
  properties?: Array<BeacioPeripheralCharacteristicProperty> | Partial<Record<BeacioPeripheralCharacteristicProperty, boolean>>;
  /** ATT permission set. Accepts synonyms: `'writeable'`/`'writable'` are equivalent to `'write'`. */
  permissions?: Array<'read' | 'readable' | 'write' | 'writeable' | 'writable'>;
  /** Initial static value for read requests before any writes occur. */
  value?: BufferSource;
}

/** Definition of a GATT service to register in peripheral mode. */
export interface BeacioPeripheralServiceDefinition {
  /** Service UUID. Mutually exclusive with `uuid` (provide one). */
  serviceUuid?: BluetoothServiceUUID;
  /** Service UUID (alias). Mutually exclusive with `serviceUuid`. */
  uuid?: BluetoothServiceUUID;
  /** Whether this is a primary service. Defaults to true. */
  isPrimary?: boolean;
  /** Characteristics to include in this service. */
  characteristics?: Array<BeacioPeripheralCharacteristicDefinition>;
}

/** Snapshot of a registered peripheral characteristic at a point in time. */
export interface BeacioPeripheralCharacteristicRecord {
  /** Canonical service UUID this characteristic belongs to. */
  serviceUuid: string;
  /** Canonical characteristic UUID. */
  characteristicUuid: string;
  /** List of property names this characteristic supports. */
  properties: Array<string>;
  /** Current characteristic value as raw bytes. */
  value: Uint8Array;
  /** Number of centrals currently subscribed to this characteristic. */
  subscriberCount: number;
  /** Number of updates waiting for submission to CoreBluetooth. */
  pendingNotifications: number;
}

/** Snapshot of a registered peripheral service at a point in time. */
export interface BeacioPeripheralServiceRecord {
  /** Canonical service UUID. */
  serviceUuid: string;
  /** Whether this is a primary service. */
  isPrimary: boolean;
  /** Characteristics registered within this service. */
  characteristics: Array<BeacioPeripheralCharacteristicRecord>;
}

/** Local state after a value update. Verify the expected bytes on the receiving central. */
export interface BeacioPeripheralSendResult {
  /** An update can be accepted locally even with no subscribers. */
  accepted: boolean;
  /** CoreBluetooth accepted this update for immediate submission. Peer receipt is still unknown. */
  sent: boolean;
  /** True if this characteristic has any pending updates, possibly from earlier calls. */
  queued: boolean;
  /** Number of updates waiting for submission on this characteristic. */
  pendingCount: number;
  /** Number of centrals currently subscribed to this characteristic. */
  subscriberCount: number;
  /** Service UUID of the updated characteristic. */
  serviceUuid: string;
  /** Characteristic UUID that was updated. */
  characteristicUuid: string;
}

/** Event type map for the peripheral `addEventListener` interface. */
export interface BeacioPeripheralEventMap {
  /** Fired when a connected central writes to a characteristic. */
  writerequest: CustomEvent<BeacioPeripheralWriteRequest>;
  /** Fired when a central subscribes to or unsubscribes from notifications. */
  subscriptionchange: CustomEvent<BeacioPeripheralSubscriptionChange>;
  /** Fired on a central's first subscription or last unsubscribe. */
  connectionstatechange: CustomEvent<BeacioPeripheralConnectionStateChange>;
  /** Fired when advertising state changes (started/stopped). */
  advertisingstatechange: CustomEvent<{ advertising?: boolean; localName?: string | null; serviceUUIDs?: Array<string> }>;
  /** Signals an opportunity to submit updates. The queue may be unchanged. */
  notificationready: CustomEvent<BeacioPeripheralNotificationReady>;
}

/** Detail payload for the `notificationready` event. */
export interface BeacioPeripheralNotificationReady {
  /** Service UUID of the characteristic that became ready. */
  serviceUuid?: string;
  /** Characteristic UUID that is ready to accept more notifications. */
  characteristicUuid?: string;
  /** Number of updates still pending at the time of the event. */
  pendingCount?: number;
}

/**
 * Peripheral-mode API for acting as a BLE GATT server.
 * Access via `ble.peripheral`. Supports service registration, advertising, and notification delivery.
 * Falls back to a stub that throws `GATT_OPERATION_FAILED` on unsupported platforms.
 */
export interface BeacioPeripheral {
  /** Whether the peripheral is currently advertising. */
  readonly advertising: boolean;
  /** Start advertising with the given options. Registers any included services first. */
  advertise(options: BeacioPeripheralAdvertisingOptions): Promise<void>;
  /** Register a GATT service. Must be called before advertising if not included in advertise options. */
  addService(service: BeacioPeripheralServiceDefinition): Promise<BeacioPeripheralServiceRecord>;
  /** Stop advertising. Does not unregister services. */
  stopAdvertising(): Promise<void>;
  /** Send a notification/indication value update to all subscribed centrals. */
  send(options: BeacioPeripheralSendOptions): Promise<BeacioPeripheralSendResult>;
  /** Release listeners. Stop advertising explicitly. Existing connections may remain. */
  destroy(): void;
  /** Register an event listener. See {@link BeacioPeripheralEventMap} for event types. */
  addEventListener<K extends keyof BeacioPeripheralEventMap>(type: K, listener: (this: BeacioPeripheral, ev: BeacioPeripheralEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  /** Remove a previously registered event listener. */
  removeEventListener<K extends keyof BeacioPeripheralEventMap>(type: K, listener: (this: BeacioPeripheral, ev: BeacioPeripheralEventMap[K]) => void, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
  /** Called when a central writes to a characteristic. */
  onwriterequest: ((this: BeacioPeripheral, ev: BeacioPeripheralEventMap['writerequest']) => void) | null;
  /** Called when a central subscribes to or unsubscribes from notifications. */
  onsubscriptionchange: ((this: BeacioPeripheral, ev: BeacioPeripheralEventMap['subscriptionchange']) => void) | null;
  /** Called on a central's first subscription or last unsubscribe. */
  onconnectionstatechange: ((this: BeacioPeripheral, ev: BeacioPeripheralEventMap['connectionstatechange']) => void) | null;
  /** Called when advertising state changes. */
  onadvertisingstatechange: ((this: BeacioPeripheral, ev: BeacioPeripheralEventMap['advertisingstatechange']) => void) | null;
  /** Called when the sender can try again. Confirm receipt independently on the central. */
  onnotificationready: ((this: BeacioPeripheral, ev: BeacioPeripheralEventMap['notificationready']) => void) | null;
}
