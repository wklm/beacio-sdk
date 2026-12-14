import { expect, expectTypeOf, it } from 'vitest';
import { createDeviceLink } from '../src/device-link';
import type { DeviceLink } from '../src/device-link';
// @ts-expect-error TS2459 Epoch is module-private
import type { Epoch } from '../src/device-link';
// @ts-expect-error TS2459 Link is module-private
import type { Link } from '../src/device-link';

// tsc -p packages/core/tests/tsconfig.json (part of npm run typecheck) checks the four @ts-expect-error rows;
// Vitest does not type-check. tsc reports TS2578 when the line under a directive has no error, but it does not
// check which error that line has: the code in each directive is the one tsc reports there without it.
// What these rows give: device-link.ts does not export Epoch or Link (TS2459), DeviceLink.server is readonly
// (TS2540), and DeviceLink has no epoch member to index (TS7053). What they do not give: a cast such as
// `link as unknown as { server: unknown }` still compiles.
type _Epoch = Epoch;
type _Link = Link;

it('keeps Epoch and Link unexported (TS2459), DeviceLink.server readonly (TS2540) and epoch off DeviceLink (TS7053)', () => {
  const link = createDeviceLink();
  expect(link.server).toBeNull();
  expectTypeOf(link).toEqualTypeOf<DeviceLink>();
  // Not called: if DeviceLink.server is a getter with no setter, the TS2540 assignment throws a TypeError at run
  // time (module code is strict).
  const fixtures = (gatt: BluetoothRemoteGATTServer) => {
    // @ts-expect-error TS2540 the server slot is readonly
    link.server = gatt;
    // @ts-expect-error TS7053 DeviceLink has no epoch
    void link['epoch'];
  };
  void fixtures;
});
