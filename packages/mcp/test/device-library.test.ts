import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { deviceProfiles, SWITCHBOT_GATT } from '@beacio/core/devices';
import { describe, expect, it, vi } from 'vitest';
import { runExample } from '../src/tools/example.js';
import { deviceIndex, deviceRecord } from '../src/tools/device-library.js';
import { central, open } from './support/generated-pages.js';

const custom = runExample({ profile: 'custom' }).html;
const entry = join(import.meta.dirname, '../dist/cli/index.js');

describe('read-only service finder', () => {
  it('only asks for one selected service and leaves other grants alone', async () => {
    const { bluetooth, server } = central();
    const { fields } = open(custom, bluetooth);
    fields.known.value = SWITCHBOT_GATT.service;
    const pending = fields.start.onclick();
    expect(bluetooth.requestDevice).toHaveBeenCalledExactlyOnceWith({
      acceptAllDevices: true, optionalServices: [SWITCHBOT_GATT.service],
    });
    expect(fields.known.disabled).toBe(true);
    await pending;
    expect(server.getPrimaryService).toHaveBeenCalledWith(SWITCHBOT_GATT.service);
    expect(fields.status.textContent).toContain('Verify the model');
    await fields.stop.onclick();
    expect(fields.known.disabled).toBe(false);
  });

  it('checks the listed services only with a deliberate selection and never reads a payload', async () => {
    const { bluetooth, server } = central();
    const readValue = vi.fn();
    const unexpected = vi.fn();
    const records = [{
      uuid: SWITCHBOT_GATT.service,
      getCharacteristics: async () => [{ uuid: SWITCHBOT_GATT.write, properties: { write: true }, readValue }],
    }, { uuid: 'unknown', getCharacteristics: unexpected }];
    const getPrimaryServices = vi.fn(async () => records);
    Object.assign(server, { getPrimaryServices });
    const { fields } = open(custom, bluetooth);
    await fields.start.onclick();
    expect(bluetooth.requestDevice).toHaveBeenCalledWith({ acceptAllDevices: true, optionalServices: [] });
    expect(getPrimaryServices).not.toHaveBeenCalled();
    fields.known.value = 'listed';
    await fields.start.onclick();
    const unique = [...new Set(deviceProfiles.map(({ service }) => service))];
    expect(bluetooth.requestDevice).toHaveBeenLastCalledWith({ acceptAllDevices: true, optionalServices: unique });
    expect(getPrimaryServices).toHaveBeenCalledOnce();
    expect(unexpected).not.toHaveBeenCalled();
    expect(readValue).not.toHaveBeenCalled();
    expect(fields.status.textContent).toContain('SwitchBot (shared service)');
    expect(fields.status.textContent).toContain(SWITCHBOT_GATT.write + ' (write)');
    expect(fields.status.textContent).not.toContain('unknown');
    expect(custom).not.toMatch(/\.writeValue|fetch\(|sendBeacon|localStorage|\.readValue/);
    await fields.stop.onclick();
    getPrimaryServices.mockResolvedValueOnce([]);
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('None of these services found');
  });

  it('handles a missing service list without hiding site errors or unrelated matches', async () => {
    const { bluetooth, server } = central();
    const missing = { name: 'NotFoundError' };
    const getPrimaryServices = vi.fn()
      .mockRejectedValueOnce(missing)
      .mockResolvedValueOnce([
        { uuid: SWITCHBOT_GATT.service, getCharacteristics: async () => { throw missing; } },
        { uuid: deviceProfiles.find(record => record.id === 'battery')?.service,
          getCharacteristics: async () => [{ uuid: 'local-characteristic' }] },
      ])
      .mockRejectedValueOnce({ name: 'SecurityError' })
      .mockRejectedValueOnce({ ...missing, message: 'User has not enabled Web Bluetooth for this origin.' })
      .mockRejectedValueOnce({ name: 'NetworkError' });
    Object.assign(server, { getPrimaryServices });
    const { fields } = open(custom, bluetooth);
    fields.known.value = 'listed';
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('advertisement scan');
    expect(fields.known.disabled).toBe(false);
    expect(fields.start.disabled).toBe(false);
    expect(fields.stop.disabled).toBe(true);
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('No characteristics found');
    expect(fields.status.textContent).toContain('local-characteristic');
    await fields.stop.onclick();
    for (const hint of ['permission', 'Enable Web Bluetooth', 'Reconnect']) {
      await fields.start.onclick();
      expect(fields.status.textContent).toContain(hint);
      expect(fields.known.disabled).toBe(false);
    }
  });

  it('disconnects a late connection without inspecting it or disturbing the next request', async () => {
    const { bluetooth, device, server } = central();
    let finish!: () => void;
    let began!: () => void;
    const starting = new Promise<void>(resolve => { began = resolve; });
    device.gatt.connect.mockImplementationOnce(async () => {
      began();
      await new Promise<void>(resolve => { finish = resolve; });
      return server;
    });
    const { fields } = open(custom, bluetooth);
    fields.service.value = '180f';
    const pending = fields.start.onclick();
    await starting;
    await fields.stop.onclick();
    const replacement = central();
    replacement.device.id = 'other';
    bluetooth.requestDevice.mockResolvedValueOnce(replacement.device);
    await fields.start.onclick();
    const report = fields.status.textContent;
    finish();
    await pending;
    expect(server.getPrimaryService).not.toHaveBeenCalled();
    expect(device.gatt.disconnect).toHaveBeenCalledTimes(2);
    expect(replacement.device.gatt.disconnect).not.toHaveBeenCalled();
    expect(fields.status.textContent).toBe(report);
  });
});

describe('device facts supplied to agents', () => {
  it('keeps the catalog independent of device input', () => {
    for (const record of deviceProfiles) {
      expect(deviceIndex()).toContain(record.id);
      expect(deviceRecord(record.id).profile).toEqual(record);
      expect(custom).toContain('value="' + record.service + '"');
    }
    expect(() => deviceRecord('unknown')).toThrow('app custom');
  });

  it.runIf(existsSync(entry))('prints a record with evidence or rejects without echoing input', () => {
    const local = (...args: Array<string>) => spawnSync(process.execPath, [entry, 'devices', ...args], { encoding: 'utf8' });
    expect(local().stdout).toContain('switchbot-curtain');
    const record = local('battery');
    expect(record.status, record.stderr).toBe(0);
    expect(JSON.parse(record.stdout)).toEqual(deviceRecord('battery'));
    const invalid = local('private-device');
    expect(invalid.status).toBe(2);
    expect(invalid.stdout + invalid.stderr).not.toContain('private-device');
  }, 20_000);
});
