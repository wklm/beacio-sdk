import React from 'react';
import { act } from '@testing-library/react';
import { BeacioProvider, useBeacio } from '../../../src/core/BeacioProvider';
import type { Beacio} from '@beacio/core';
import { BeacioDevice } from '@beacio/core';
import { renderHookSettled } from '../../helpers/settle';

export type RawDevice = { id: string; name: string; gatt?: unknown };

export const makeRaw = (id: string) => {
      const d = new (((globalThis as unknown) as { BluetoothDevice: new () => RawDevice }).BluetoothDevice)();
      d.id = id;
      d.name = id;
      return d;
    };

export const wrap = (raw: RawDevice) => new BeacioDevice(raw as unknown as BluetoothDevice);

export const makeScan = () => ({ active: true, stop: vi.fn(function (this: { active: boolean }) { this.active = false; }) });

export const setup = async (coreA: Beacio, coreB: Beacio) => {
      let ble = coreA;
      const snapshots: Array<ReturnType<typeof useBeacio>> = [];
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <BeacioProvider ble={ble}>{children}</BeacioProvider>
      );
      const hook = await renderHookSettled(() => {
        const ctx = useBeacio();
        snapshots.push(ctx);
        return ctx;
      }, { wrapper });
      const switchTo = async (next: Beacio) => {
        ble = next;
        await act(async () => {
          hook.rerender();
        });
      };
      const switchToB = () => switchTo(coreB);
      return { ...hook, snapshots, switchTo, switchToB };
    };
