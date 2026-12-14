import { expectTypeOf, it } from 'vitest';
import type { BeacioBackgroundPrograms, BeacioPeripheral, BeacioPeripheralWriteRequest } from '../src';
import '../src/global';

it('types optional iOS managers and rejects unsupported calls before a device run', () => {
  const consume = async (window: Window, characteristic: BluetoothRemoteGATTCharacteristic) => {
    // @ts-expect-error TS18048 ordinary browsers need a capability check
    expectTypeOf(window.beacioIOS.peripheral.advertising).toEqualTypeOf<boolean>();
    const ios = window.beacioIOS;
    if (!ios) {return;}
    const capabilities = await ios.getCapabilities();
    expectTypeOf(capabilities.peripheralMode).toEqualTypeOf<boolean>();
    expectTypeOf(ios.backgroundSync).toExtend<BeacioBackgroundPrograms>();
    expectTypeOf(ios.peripheral).toEqualTypeOf<BeacioPeripheral>();
    expectTypeOf(characteristic.id).toEqualTypeOf<string | undefined>();
    ios.peripheral.onwriterequest = event => {
      expectTypeOf(event.detail).toEqualTypeOf<BeacioPeripheralWriteRequest>();
      // @ts-expect-error TS18047 failed decodes have no payload
      expectTypeOf(event.detail.value.byteLength).toEqualTypeOf<number>();
      if (event.detail.decodeError || !event.detail.value) {return;}
      expectTypeOf(event.detail.value).toEqualTypeOf<DataView>();
    };
    ios.peripheral.addEventListener('writerequest', event => {
      expectTypeOf(event.detail.value).toEqualTypeOf<DataView | null>();
      // @ts-expect-error TS2339 write data is in CustomEvent.detail
      expectTypeOf(event.value).toBeUnknown();
    });
    // @ts-expect-error TS2339 the Lock Screen hold has no page API
    ios.startLiveActivity();
    // @ts-expect-error TS2339 the method belongs to the background manager
    ios.registerBeaconScanning();
  };
  expectTypeOf(consume).toBeFunction();
});
