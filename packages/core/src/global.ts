/// <reference types="web-bluetooth" />

import type { BeacioBackgroundPrograms } from './background-program';
import type { BeacioBackgroundSync } from './background-sync-types';
import type { BeacioPeripheral } from './peripheral-types';

/** Present when the extension provides the iOS facade. Check each method at runtime. */
interface BeacioIOS {
  readonly backgroundSync: BeacioBackgroundSync & BeacioBackgroundPrograms;
  readonly peripheral: BeacioPeripheral;
  getCapabilities(): Promise<{
    protocolVersion: number;
    features: ReadonlyArray<string>;
    peripheralMode: boolean;
    maxScanDuration: number;
    maxBatchOperations: number;
  }>;
}

declare global {
  interface Navigator {
    bluetooth: Bluetooth;
    beacio?: Bluetooth & BeacioIOS;
  }

  interface Window {
    readonly beacioIOS?: BeacioIOS;
  }

  interface BluetoothRemoteGATTCharacteristic {
    /** Extension-issued handle. A characteristic UUID is not a program target. */
    readonly id?: string;
  }
}
