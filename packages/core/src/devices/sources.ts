/** References to reviewed protocol facts. No upstream implementation is bundled. */
export interface DeviceSource {
  readonly url: string;
  readonly revision: string;
  readonly license: string;
  readonly checkedOn: string;
}

const checkedOn = '2026-12-12';

function github(repo: string, revision: string, license: string) {
  return (path: string): DeviceSource => ({
    url: `https://github.com/${repo}/blob/${revision}/${path}`,
    revision,
    license,
    checkedOn,
  });
}

export const vendor = github(
  'OpenWonderLabs/SwitchBotAPI-BLE',
  'd24982611f3c2a495f49fcd86191c08b6bf52fa9',
  'No repository license declared',
);
export const pySwitchbot = github(
  'sblibs/pySwitchbot',
  'bc0a5325e8f192ea6b2547d5c3bf70d1d327a803',
  'MIT',
);
export const nordic = github(
  'nrfconnect/sdk-nrf',
  '54f2c91536469ebc4121a296f745e839e8cc8ee6',
  'LicenseRef-Nordic-5-Clause',
);
const registry = github(
  'WebBluetoothCG/registries',
  '228b62c31c177c9b770b79896aec9ef660f62216',
  'Apache-2.0',
);

function sig(url: string, revision: string): DeviceSource {
  return { url, revision, license: 'Bluetooth SIG proprietary', checkedOn };
}

export const standardSources = {
  heartRate: sig(
    'https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/HRS_v1.0/out/en/index-en.html',
    'HRS 1.0',
  ),
  battery: sig(
    'https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/BAS_v1.1/out/en/index-en.html',
    'BAS 1.1',
  ),
  cycling: sig(
    'https://www.bluetooth.com/wp-content/uploads/Files/Specification/HTML/CSCS_v1.0/out/en/index-en.html',
    'CSCS 1.0',
  ),
  environment: sig(
    'https://www.bluetooth.com/specifications/specs/environmental-sensing-service-1-0/',
    'ESS 1.0',
  ),
};

export const characteristicSources = [
  sig(
    'https://btprodspecificationrefs.blob.core.windows.net/gatt-specification-supplement/GATT_Specification_Supplement.pdf',
    'GSS 2026-09-09',
  ),
  registry('gatt_assigned_services.txt'),
  registry('gatt_assigned_characteristics.txt'),
];
