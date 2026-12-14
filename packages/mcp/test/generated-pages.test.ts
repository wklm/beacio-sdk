import { describe, expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { PROFILES, runExample } from '../src/tools/example.js';
import { runInstallPlan } from '../src/tools/install-plan.js';
import { runIOSExtrasGuide } from '../src/tools/ios-extras-guide.js';

import { central, open, peer } from './support/generated-pages.js';

describe('standalone pages', () => {
  it.each(PROFILES)('loads %s without an API, package, device or network', profile => {
    const { html } = runExample({ profile });
    const { fields } = open(html);
    expect(fields.setup.hidden).toBe(profile === 'lock');
  });

  it.each([
    ['nearby', 'Nearby scanning', 'sample'],
    ['peripheral-chat', 'Bluetooth advertising', 'demo'],
    ['beacon', 'Beacon alerts', 'demo'],
  ] as const)('offers a simulation for missing %s alongside working GATT', async (role, missing, action) => {
    const { bluetooth } = central();
    const html = role === 'nearby'
      ? runInstallPlan({ intent: role }).actions.files_to_edit[0].insert
      : runExample({ profile: role }).html;
    const { fields } = open(html, bluetooth);
    expect(fields.help.textContent).toContain(missing);
    expect(fields.help.textContent).toContain('iPhone or iPad');
    expect(fields.help.textContent).toMatch(/sample|Simulate/);
    await fields[action].onclick();
    expect(fields.status.textContent).toContain('Simulated');
    expect(bluetooth.requestDevice).not.toHaveBeenCalled();
  });

  it('rechecks after setup without automatically replaying a chooser', async () => {
    const { fields, window, navigator, document } = open(runExample({ profile: 'battery' }).html);
    navigator.standalone = true;
    document.emit('visibilitychange');
    expect(fields.help.textContent).toContain('Home Screen');
    expect(fields.setup.hidden).toBe(true);
    navigator.standalone = false;
    const { bluetooth } = central();
    navigator.bluetooth = bluetooth;
    window.emit('pageshow');
    expect(fields.setup.hidden).toBe(true);
    expect(bluetooth.requestDevice).not.toHaveBeenCalled();
    const clicked = fields.start.onclick();
    expect(bluetooth.requestDevice).toHaveBeenCalledExactlyOnceWith({ acceptAllDevices: true, optionalServices: [0x18_0f] });
    expect(bluetooth.getAvailability).not.toHaveBeenCalled();
    await clicked;
    expect(fields.status.textContent).toBe('81%');
  });

  it('distinguishes cancellation from site refusal and never copies exception text', async () => {
    const { bluetooth } = central();
    const { fields } = open(runExample({ profile: 'battery' }).html, bluetooth);
    bluetooth.requestDevice.mockRejectedValueOnce({ name: 'NotFoundError', message: 'private peer' });
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('No device selected');
    expect(fields.status.textContent).not.toContain('private');
    expect(bluetooth.requestDevice).toHaveBeenCalledTimes(1);
    bluetooth.requestDevice.mockRejectedValueOnce({ name: 'NotFoundError', message: 'User has not enabled Web Bluetooth for this origin.' });
    await fields.start.onclick();
    expect(fields.status.textContent).toMatch(/iPhone[^.]*Page Menu.{0,20}iPad[^.]*Manage Extensions[^.]*address bar.{0,24}beacio → Enable Web Bluetooth/);
    expect(fields.start.disabled).toBe(false);
  });

  it('uses the exact custom service only after user input', async () => {
    const { bluetooth, device, server } = central();
    const { fields } = open(runExample({ profile: 'custom' }).html, bluetooth);
    fields.service.value = 'invalid';
    await fields.start.onclick();
    expect(bluetooth.requestDevice).not.toHaveBeenCalled();
    fields.service.value = '0x1812';
    await fields.start.onclick();
    expect(bluetooth.requestDevice).not.toHaveBeenCalled();
    expect(fields.status.textContent).toContain('restricted');
    fields.service.value = '';
    await fields.start.onclick();
    expect(device.gatt.connect).not.toHaveBeenCalled();
    const uuid = '15272d83-9286-4e16-9b41-51db0be0d944';
    fields.service.value = uuid;
    await fields.start.onclick();
    expect(bluetooth.requestDevice).toHaveBeenLastCalledWith({ acceptAllDevices: true, optionalServices: [uuid] });
    expect(server.getPrimaryService).toHaveBeenCalledWith(uuid);
    await fields.stop.onclick();
    fields.service.value = '0x180f';
    await fields.start.onclick();
    expect(bluetooth.requestDevice).toHaveBeenLastCalledWith({ acceptAllDevices: true, optionalServices: [0x18_0f] });
    expect(server.getPrimaryService).toHaveBeenCalledWith(0x18_0f);
    expect(fields.status.textContent).toContain('<b>peer</b>');
  });

  it('decodes 8/16-bit notifications, delayed batches, loss and truncated packets and resubscribes', async () => {
    const { bluetooth, device, measurement, notify, service } = central();
    const { fields, window } = open(runExample({ profile: 'heart-rate' }).html, bluetooth);
    measurement.startNotifications.mockImplementationOnce(async () => notify(0, 72));
    await fields.start.onclick();
    expect(fields.status.textContent).toBe('Last reading · 72 bpm · delayed 7 s');
    measurement.emit('characteristicvaluechanged', {
      target: { value: new DataView(Uint8Array.of(0, 74).buffer) }, timeStamp: 10_000,
    });
    window.emit('pageshow');
    expect(fields.status.textContent).toBe('Last reading · 74 bpm');
    notify(1, 44, 1);
    expect(fields.status.textContent).toContain('300 bpm');
    notify(1, 44);
    expect(fields.status.textContent).toContain('Incomplete');
    measurement.emit('beacio:overflow', { detail: { lostCount: 0 } });
    expect(fields.gap.textContent).toContain('count 0');
    measurement.emit('beacio:overflow', { detail: {} });
    expect(fields.gap.textContent).toContain('unknown');
    device.emit('gattserverdisconnected');
    notify(0, 99);
    expect(fields.status.textContent).toContain('Disconnected');
    await fields.start.onclick();
    expect(service.getCharacteristic).toHaveBeenCalledTimes(2);
    expect(measurement.startNotifications).toHaveBeenCalledTimes(2);
    await fields.stop.onclick();
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
  });

  it('discards late results from an earlier connection', async () => {
    const { bluetooth, measurement } = central();
    let finish!: (view: DataView<ArrayBuffer>) => void;
    let began!: () => void;
    const pending = new Promise<DataView<ArrayBuffer>>(resolve => { finish = resolve; });
    const waiting = new Promise<void>(resolve => { began = resolve; });
    measurement.readValue.mockImplementationOnce(() => { began(); return pending; });
    const { fields } = open(runExample({ profile: 'battery' }).html, bluetooth);
    const previous = fields.start.onclick();
    await waiting;
    await fields.stop.onclick();
    await fields.start.onclick();
    finish(new DataView(Uint8Array.of(12).buffer));
    await previous;
    expect(fields.status.textContent).toBe('81%');
  });

  it('critical examples remain simulated and require fresh confirmation', async () => {
    const { fields, confirm } = open(runExample({ profile: 'lock' }).html);
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('Simulated');
    confirm.mockReturnValueOnce(false);
    await fields.start.onclick();
    expect(fields.status.textContent).toBe('Cancelled');
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});

describe('background registrations', () => {
  it('never silently reuses an existing connection and only stops an owned registration on return', async () => {
    const { bluetooth } = central();
    const existing = { id: 'existing', type: 'connection', createdAt: 10, unregister: vi.fn() };
    const owned = { id: 'owned', type: 'connection', createdAt: 11, unregister: vi.fn() };
    const backgroundSync = {
      getRegistrations: vi.fn(async () => [existing]),
      requestBackgroundConnection: vi.fn(async () => owned),
    };
    const storage = new Map<string, string>();
    const page = () => open(runIOSExtrasGuide({ api: 'backgroundSync' }).example, bluetooth, { backgroundSync }, storage).fields;
    const fields = page();
    await fields.start.onclick();
    await fields.enable.onclick();
    expect(backgroundSync.requestBackgroundConnection).not.toHaveBeenCalled();
    await fields.disable.onclick();
    expect(existing.unregister).not.toHaveBeenCalled();
    backgroundSync.getRegistrations.mockResolvedValueOnce([]);
    await fields.enable.onclick();
    expect(backgroundSync.requestBackgroundConnection).toHaveBeenCalledExactlyOnceWith({ deviceId: 'local' });
    backgroundSync.getRegistrations.mockResolvedValueOnce([owned]).mockResolvedValue([]);
    await page().disable.onclick();
    expect(owned.unregister).toHaveBeenCalledOnce();
    expect(storage.size).toBe(0);
  });

  it('asks permission, handles denials and uses the beacon handle for teardown', async () => {
    const owned = { type: 'beacon-scan', id: 'scan', unregister: vi.fn() };
    const backgroundSync = {
      getRegistrations: vi.fn<() => Promise<Array<typeof owned>>>(async () => []),
      requestPermission: vi.fn(async () => 'denied'),
      registerBeaconScanning: vi.fn(async () => owned),
    };
    const { fields } = open(runExample({ profile: 'beacon' }).html, undefined, { backgroundSync });
    await fields.enable.onclick();
    expect(backgroundSync.registerBeaconScanning).not.toHaveBeenCalled();
    backgroundSync.requestPermission.mockResolvedValue('granted');
    await fields.enable.onclick();
    expect(backgroundSync.registerBeaconScanning).toHaveBeenCalledOnce();
    backgroundSync.getRegistrations.mockResolvedValueOnce([owned]).mockResolvedValue([]);
    await fields.disable.onclick();
    expect(owned.unregister).toHaveBeenCalledOnce();
  });

  it('checks the selected target again across async registration work', async () => {
    const { bluetooth } = central();
    const backgroundSync = {
      getRegistrations: vi.fn(async () => []),
      requestBackgroundConnection: vi.fn(),
    };
    const { fields } = open(runIOSExtrasGuide({ api: 'backgroundSync' }).example, bluetooth, { backgroundSync });
    await fields.start.onclick();
    const registering = fields.enable.onclick();
    await fields.stop.onclick();
    await registering;
    expect(backgroundSync.requestBackgroundConnection).not.toHaveBeenCalled();
  });

  it('honors Stop while registration is pending', async () => {
    const { bluetooth } = central();
    const owned = { id: 'temporary', type: 'connection', createdAt: 10, unregister: vi.fn() };
    let finish!: (handle: typeof owned) => void;
    let began!: () => void;
    const pending = new Promise<typeof owned>(resolve => { finish = resolve; });
    const waiting = new Promise<void>(resolve => { began = resolve; });
    const backgroundSync = {
      getRegistrations: vi.fn<() => Promise<Array<typeof owned>>>(async () => []),
      requestBackgroundConnection: vi.fn(() => { began(); return pending; }),
    };
    const { fields } = open(runIOSExtrasGuide({ api: 'backgroundSync' }).example, bluetooth, { backgroundSync });
    await fields.start.onclick();
    const registering = fields.enable.onclick();
    await waiting;
    await fields.disable.onclick();
    backgroundSync.getRegistrations.mockResolvedValueOnce([owned]);
    finish(owned);
    await registering;
    expect(owned.unregister).toHaveBeenCalledOnce();
    expect(fields.result.textContent).toContain('stopped');
  });

  it('uses a notifying one-byte Battery Level for the threshold, never heart-rate flags', async () => {
    const { bluetooth } = central();
    const backgroundSync = {
      getRegistrations: vi.fn(async () => []),
      requestPermission: vi.fn(async () => 'granted'),
      registerCharacteristicNotifications: vi.fn(async () => ({ id: 'alert' })),
    };
    const { fields } = open(runIOSExtrasGuide({ api: 'notifications' }).example, bluetooth, { backgroundSync });
    await fields.start.onclick();
    await fields.enable.onclick();
    expect(backgroundSync.registerCharacteristicNotifications).toHaveBeenCalledWith(expect.objectContaining({
      serviceUUID: '0000180f-0000-1000-8000-00805f9b34fb',
      characteristicUUID: '00002a19-0000-1000-8000-00805f9b34fb',
      condition: { decode: 'uint8', operator: 'lt', threshold: 20 },
    }));
  });
});

describe('phone as peripheral', () => {
  it('checks both start and stop results even when calls resolve', async () => {
    const { fields, peripheral } = peer();
    peripheral.advertise.mockImplementationOnce(async () => {});
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('not confirmed');
    expect(fields.send.disabled).toBe(true);
    await fields.start.onclick();
    expect(fields.send.disabled).toBe(false);
    expect(peripheral.addService).toHaveBeenCalledOnce();
    peripheral.stopAdvertising.mockImplementationOnce(async () => {});
    const previousHandler = peripheral.onwriterequest;
    await fields.stop.onclick();
    expect(fields.status.textContent).toContain('Still advertising');
    expect(fields.stop.disabled).toBe(false);
    await fields.send.onclick();
    expect(peripheral.send).not.toHaveBeenCalled();
    previousHandler?.({});
    expect(fields.status.textContent).toContain('Still advertising');
    await fields.stop.onclick();
    expect(fields.status.textContent).toContain('Advertising stopped');
  });

  it('reads the event detail and never treats submission as delivery', async () => {
    const { fields, peripheral, serviceUuid, characteristicUuid, data } = peer();
    await fields.start.onclick();
    peripheral.onwriterequest?.({ detail: { serviceUuid, characteristicUuid, offset: 0, value: null, decodeError: true } });
    expect(fields.incoming.textContent).toBe('Unreadable message');
    peripheral.onwriterequest?.({ detail: { serviceUuid, characteristicUuid, offset: 0, value: data } });
    expect(fields.incoming.textContent).toBe('Peer · hello');
    await fields.send.onclick();
    expect(fields.status.textContent).toContain('No subscriber reported');
    expect(fields.status.textContent).toContain('resubscribe');
    peripheral.send.mockResolvedValueOnce({ accepted: true, sent: false, subscriberCount: 1, queued: true });
    await fields.send.onclick();
    expect(fields.status.textContent).toContain('Queued.');
    peripheral.send.mockResolvedValueOnce({ accepted: true, sent: true, subscriberCount: 1, queued: false });
    await fields.send.onclick();
    expect(fields.status.textContent).toContain('Submitted.');
    expect(fields.incoming.textContent).toBe('Peer · hello');
  });

  it.each(['stop', 'end'])('clears peer text at %s and ignores late writes before and after restart', async reason => {
    const { fields, peripheral, serviceUuid, characteristicUuid, data } = peer();
    await fields.start.onclick();
    const previous = peripheral.onwriterequest;
    const event = { detail: { serviceUuid, characteristicUuid, offset: 0, value: data } };
    previous?.(event);
    expect(fields.incoming.textContent).toBe('Peer · hello');
    if (reason === 'stop') {
      await fields.stop.onclick();
    } else {
      peripheral.advertising = false;
      peripheral.onadvertisingstatechange?.({ detail: { advertising: false } });
    }
    expect(fields.incoming.textContent).toBe('');
    previous?.(event);
    expect(fields.incoming.textContent).toBe('');
    await fields.start.onclick();
    previous?.(event);
    expect(fields.status.textContent).toContain('Advertising.');
    expect(fields.incoming.textContent).toBe('');
    peripheral.onwriterequest?.(event);
    expect(fields.incoming.textContent).toBe('Peer · hello');
  });

  it('reports an unavailable method without a dummy chooser', async () => {
    const { fields, peripheral } = peer();
    peripheral.addService.mockRejectedValueOnce({ name: 'NotSupportedError' });
    await fields.start.onclick();
    expect(fields.status.textContent).toContain('website pass');
    expect(peripheral.advertise).not.toHaveBeenCalled();
  });
});

describe('bounded program template', () => {
  it('requires a connected target and explicit action, ends on return, and exposes a stop', async () => {
    const device = central().device;
    const characteristic = { service: { device }, id: 'live' };
    const stop = { onclick: vi.fn() };
    const confirm = vi.fn(() => false);
    const declareProgram = vi.fn(async () => ({ window: 'armed', away: 'unavailable' }));
    const operation = { effect: 'actuate', confirmation: 'connection-session' };
    const context = { window: { beacioIOS: { backgroundSync: { declareProgram } } }, confirm, stop, device, characteristic, operation };
    const snippet = runIOSExtrasGuide({ api: 'programs' }).example;
    const start = () => runInNewContext(snippet + "\narm(device, characteristic, [1], 'Simulated indicator', stop, operation)", context);
    for (const unsafe of [undefined, {}, { ...operation, effect: 'read' }, { ...operation, effect: 'actuate-critical' }, { ...operation, confirmation: 'per-write' }]) {
      const result = runInNewContext(snippet + "\narm(device, characteristic, [1], 'Unsafe', stop, operation)", { ...context, operation: unsafe });
      expect(await result).toContain('Keep manual controls');
    }
    for (const invalid of ["[], 'Indicator'", "[256], 'Indicator'", "[1], ' '"]) {
      expect(await runInNewContext(snippet + '\narm(device, characteristic, ' + invalid + ', stop)', context)).toContain('Supply');
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(await start()).toBe('Cancelled');
    expect(declareProgram).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(true);
    expect(await start()).toContain('Armed');
    expect(declareProgram).toHaveBeenCalledWith(expect.objectContaining({
      characteristicId: characteristic.id, activeWhen: 'pageHidden',
      stop: { afterWrites: 3, afterDurationMs: 10_000, onReturn: 'end' },
    }));
    stop.onclick();
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
    device.gatt.connected = false;
    expect(await start()).toContain('Rediscover');
    expect(declareProgram).toHaveBeenCalledOnce();
  });
});
