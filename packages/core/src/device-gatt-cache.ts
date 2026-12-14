import { BeacioError } from './errors';
import { resolveUUID } from './uuid';

/**
 * REQ-SDK-05 AC3: is this native rejection the "service not declared in
 * optionalServices" failure? WebKit raises it as a SecurityError DOMException
 * ("Origin is not allowed to access the service…"); other engines word it as an
 * access/allowed/blocklist failure. We match the SecurityError name OR that
 * access-denied phrasing so the operator gets the actionable remedy regardless of
 * engine wording, while genuine non-permission GATT failures still fall through to
 * BeacioError.from.
 */
function isUndeclaredServiceSecurityError<T>(error: T): boolean {
  const name =
    typeof error === 'object' && error !== null && 'name' in error && typeof (error as { name: string }).name === 'string'
      ? (error as { name: string }).name
      : '';
  if (name === 'SecurityError') {return true;}
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    (msg.includes('not allowed to access') || msg.includes('blocklist') || msg.includes('blocked')) &&
    msg.includes('service')
  );
}

/**
 * REQ-SDK-05 AC3: build the human, stack-free SecurityError for an undeclared
 * service. The .message is a complete plain-English sentence that NAMES the
 * offending service UUID (canonical resolved form) and states the optionalServices
 * remedy (mirroring SUGGESTIONS.SERVICE_NOT_FOUND), with no native URL/jargon, no
 * stack, and no competitor name. A SecurityError DOMException is the W3C-correct
 * class a raw `catch` already special-cases.
 */
function undeclaredServiceError(uuid: string): DOMException {
  return new DOMException(
    `This site is not allowed to access the Bluetooth service ${uuid}. ` +
      `Add "${uuid}" to the optionalServices array in your requestDevice() options, ` +
      `then reconnect.`,
    'SecurityError'
  );
}

/** Per-connection GATT lookup/cache owner, shared with notification recovery. */
export class DeviceGattCache {
  private primaryServicesCache: Array<BluetoothRemoteGATTService> | null = null;
  private serviceCache = new Map<string, BluetoothRemoteGATTService>();
  readonly charCache = new Map<string, BluetoothRemoteGATTCharacteristic>();

  constructor(
    private readonly getServer: () => BluetoothRemoteGATTServer | null,
    private readonly isConnected: () => boolean,
  ) {}

  resetPrimary(): void { this.primaryServicesCache = null; }

  clear(): void {
    this.serviceCache.clear();
    this.primaryServicesCache = null;
    this.charCache.clear();
  }

  async getPrimaryServices(): Promise<Array<BluetoothRemoteGATTService>> {
    if (!this.isConnected()) {throw new BeacioError('DEVICE_DISCONNECTED');}
    if (this.primaryServicesCache) {return this.primaryServicesCache;}

    try {
      const server = this.getServer();
      if (server === null || server === undefined) {throw new Error('GATT server is not connected');}
      const services = await server.getPrimaryServices();
      const normalizedServices = services.map((service) => {
        const cached = this.serviceCache.get(service.uuid) ?? service;
        this.serviceCache.set(service.uuid, cached);
        return cached;
      });
      this.primaryServicesCache = normalizedServices;
      return normalizedServices;
    } catch (error) {
      throw BeacioError.from(error);
    }
  }
  /**
   * Look up (and cache) `characteristic` on `service`. The characteristic argument
   * resolves against the characteristic table first (`current_time` is
   * also a service name).
   */
  async getCharacteristic(service: string, characteristic: string): Promise<BluetoothRemoteGATTCharacteristic> {
    if (!this.isConnected()) {throw new BeacioError('DEVICE_DISCONNECTED');}

    const key = this.charKey(service, characteristic);
    const cached = this.charCache.get(key);
    if (cached) {return cached;}

    const svc = await this.getService(service);
    const charUUID = resolveUUID(characteristic, 'characteristic');
    try {
      const char = await svc.getCharacteristic(charUUID);
      this.charCache.set(key, char);
      return char;
    } catch (error) {
      throw BeacioError.from(error);
    }
  }

  /** Look up (and cache) the primary `service`, resolved against the service table first. */
  private async getService(service: string): Promise<BluetoothRemoteGATTService> {
    const uuid = resolveUUID(service, 'service');
    if (this.primaryServicesCache) {
      const discoveredService = this.primaryServicesCache.find((entry) => entry.uuid === uuid);
      if (discoveredService) {return discoveredService;}
    }

    const cached = this.serviceCache.get(uuid);
    if (cached) {return cached;}

    try {
      const server = this.getServer();
      if (server === null || server === undefined) {throw new Error('GATT server is not connected');}
      const svc = await server.getPrimaryService(uuid);
      this.serviceCache.set(uuid, svc);
      return svc;
    } catch (error) {
      // REQ-SDK-05 AC3: the dominant real failure for a vanilla site is
      // forgetting to declare a service in requestDevice({ optionalServices }).
      // WebKit then rejects getPrimaryService with a SecurityError carrying terse,
      // jargon-laden, UUID-LESS text — the one detail (which service) the operator
      // needs to fix is dropped, and BeacioError.from would flatten it to a generic
      // PERMISSION_DENIED. Re-raise it as a SecurityError DOMException whose message
      // is a complete plain-English sentence naming THIS service's canonical UUID and
      // the optionalServices remedy, with no leaked stack / native URL / jargon.
      if (isUndeclaredServiceSecurityError(error)) {
        throw undeclaredServiceError(uuid);
      }
      throw BeacioError.from(error);
    }
  }

  /** Cache key `<service uuid>:<characteristic uuid>`, each resolved as its own kind. */
  private charKey(service: string, characteristic: string): string {
    return `${resolveUUID(service, 'service')}:${resolveUUID(characteristic, 'characteristic')}`;
  }
}
