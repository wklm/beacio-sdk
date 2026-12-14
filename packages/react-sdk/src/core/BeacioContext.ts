import { createContext } from 'react';
import type { RequestDeviceOptions, Beacio, BeacioDevice, BeacioError } from '@beacio/core';
import type { ExtensionInstallState } from './ExtensionDetector';

export interface BeacioContextValue {
  isAvailable: boolean;
  isExtensionInstalled: boolean;
  extensionInstallState: ExtensionInstallState;
  isLoading: boolean;
  isScanning: boolean;
  devices: Array<BeacioDevice>;
  error: BeacioError | null;
  core: Beacio;
  requestDevice: (options?: RequestDeviceOptions) => Promise<BeacioDevice | null>;
  getDevices: () => Promise<Array<BeacioDevice>>;
  requestLEScan: (options?: BluetoothLEScanOptions) => Promise<BluetoothLEScan | null>;
  stopScan: () => void;
}

// The provider and useScan can each cancel a request, even before the
// platform returns a handle. Keep that coordination off the public API.
export interface ScanOwner {
  onStop: () => void;
  cancel?: () => void;
}

export interface InternalContext extends BeacioContextValue {
  requestLEScan: (options?: BluetoothLEScanOptions, owner?: ScanOwner) => Promise<BluetoothLEScan | null>;
}

export const BeacioContext = createContext<InternalContext | null>(null);
