import { describe, expect, it, vi } from 'vitest';
import { runExample } from '../src/tools/example.js';
import { runInstallPlan } from '../src/tools/install-plan.js';
import { runIOSExtrasGuide } from '../src/tools/ios-extras-guide.js';
import { central, events, open, peer } from './support/generated-pages.js';

function hold() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

it.each(['Reload this page and try again.', 'Beacio activation timed out'])('recovers from %s before the generic chooser or service branch', async message => {
  const err = { name: 'NotFoundError', message };
  const { bluetooth } = central();
  const chooser = open(runExample({ profile: 'custom' }).html, bluetooth);
  bluetooth.requestDevice.mockRejectedValueOnce(err);
  await chooser.fields.start.onclick();
  expect(chooser.fields.status.textContent).toContain('Reload');
  const { fields, peripheral } = peer();
  peripheral.addService.mockRejectedValueOnce(err);
  await fields.start.onclick();
  expect(fields.status.textContent).toContain('Reload');
});

it('offers a model-based path when the user has no UUID or BLE protocol', async () => {
  const { bluetooth } = central();
  const { fields } = open(runExample({ profile: 'custom' }).html, bluetooth);
  await fields.start.onclick();
  expect(fields.status.textContent).toContain('model');
  expect(fields.status.textContent).toContain('advertisement scan');
});

describe('scan while visible', () => {
  it('counts broadcasts locally without a chooser, website pass or device history', async () => {
    const scan = { active: true, stop: vi.fn() };
    const bluetooth = { ...events(), requestLEScan: vi.fn(async () => scan) };
    const plan = runInstallPlan({ intent: 'nearby' });
    const { fields, document } = open(plan.actions.files_to_edit[0].insert, bluetooth);
    const started = fields.start.onclick();
    expect(bluetooth.requestLEScan).toHaveBeenCalledWith({ acceptAllAdvertisements: true, keepRepeatedDevices: true });
    await started;
    bluetooth.emit('advertisementreceived', { device: { name: 'private' } });
    expect(fields.status.textContent).toBe('Advertisements received · 1');
    document.visibilityState = 'hidden';
    document.emit('visibilitychange');
    expect(scan.stop).toHaveBeenCalledOnce();
    bluetooth.emit('advertisementreceived');
    expect(fields.status.textContent).toContain('Scan stopped');
  });

  it('stops a late scan after a user cancellation', async () => {
    const scan = { active: true, stop: vi.fn() };
    const bluetooth = { ...events(), requestLEScan: vi.fn(async () => scan) };
    const { fields } = open(runInstallPlan({ intent: 'nearby' }).actions.files_to_edit[0].insert, bluetooth);
    const started = fields.start.onclick();
    await fields.stop.onclick();
    await started;
    expect(scan.stop).toHaveBeenCalledOnce();
    expect(fields.start.disabled).toBe(false);
  });
});

describe('peripheral sessions', () => {
  it.each(['success', 'cancel', 'failure'])('keeps only the latest matching early write after a confirmed start (%s)', async outcome => {
    const { fields, peripheral, serviceUuid, characteristicUuid, data } = peer();
    const begun = hold(), held = hold();
    peripheral.advertise.mockImplementationOnce(async () => {
      begun.release();
      await held.wait;
      if (outcome === 'failure') {throw new Error('Busy');}
      peripheral.advertising = true;
    });
    const starting = fields.start.onclick();
    await begun.wait;
    const write = peripheral.onwriterequest;
    expect(write).toBeTypeOf('function');
    const detail = { serviceUuid, characteristicUuid, value: data };
    write?.({ detail: { ...detail, value: new DataView(new ArrayBuffer(0)) } });
    write?.({ detail });
    write?.({ detail: { ...detail, characteristicUuid: 'other', value: null } });
    expect(fields.incoming.textContent).toBe('');
    if (outcome === 'cancel') {await fields.stop.onclick();}
    held.release();
    await starting;
    if (outcome === 'success') {
      expect(fields.incoming.textContent).toBe('Peer · hello');
    } else {
      expect(peripheral.onwriterequest).toBeNull();
      expect(fields.incoming.textContent).toBe('');
      await fields.start.onclick();
      write?.({ detail });
      expect(fields.incoming.textContent).toBe('');
    }
  });

  it.each(['before', 'after'])('stops on an advertising event %s Stop even when the start reply is outstanding', async order => {
    const { fields, peripheral } = peer();
    const held = hold();
    const begun = hold();
    peripheral.advertise.mockImplementationOnce(async () => {
      begun.release();
      await held.wait;
      peripheral.advertising = true;
    });
    const starting = fields.start.onclick();
    await begun.wait;
    const advertising = () => {
      peripheral.advertising = true;
      peripheral.onadvertisingstatechange?.({ detail: { advertising: true } });
    };
    if (order === 'before') {advertising();}
    const stopping = fields.stop.onclick();
    if (order === 'after') {advertising();}
    expect(peripheral.stopAdvertising).toHaveBeenCalledOnce();
    await stopping;
    expect(fields.status.textContent).toContain('unconfirmed');
    expect(fields.start.disabled).toBe(true);
    expect(peripheral.onwriterequest).toBeNull();
    await fields.send.onclick();
    expect(peripheral.send).not.toHaveBeenCalled();
    held.release();
    await starting;
    expect(peripheral.stopAdvertising).toHaveBeenCalledTimes(2);
    expect(peripheral.advertising).toBe(false);
    expect(fields.send.disabled).toBe(true);
    expect(fields.start.disabled).toBe(false);
    expect(fields.status.textContent).toContain('Advertising stopped');
  });

  it('turns off application traffic immediately and permits manual recovery from a pending stop', async () => {
    const { fields, peripheral, serviceUuid, characteristicUuid, data } = peer();
    const event = { detail: { serviceUuid, characteristicUuid, value: data } };
    await fields.start.onclick();
    const write = peripheral.onwriterequest;
    write?.(event);
    expect(fields.incoming.textContent).toBe('Peer · hello');
    const sending = hold();
    peripheral.send.mockImplementationOnce(async () => {
      await sending.wait;
      return { accepted: true, sent: true, queued: false, subscriberCount: 1 };
    });
    const lateSend = fields.send.onclick();
    const pending = hold();
    peripheral.stopAdvertising.mockImplementationOnce(() => pending.wait);
    const stopping = fields.stop.onclick();
    expect(fields.send.disabled).toBe(true);
    expect(peripheral.onwriterequest).toBeNull();
    write?.(event);
    expect(fields.incoming.textContent).toBe('');
    expect(fields.status.textContent).toContain('Retry Stop');
    sending.release();
    await lateSend;
    expect(fields.status.textContent).toContain('Retry Stop');
    expect(fields.send.disabled).toBe(true);
    await fields.stop.onclick();
    expect(peripheral.stopAdvertising).toHaveBeenCalledTimes(2);
    expect(fields.start.disabled).toBe(true);
    pending.release();
    await stopping;
    expect(fields.start.disabled).toBe(false);
  });

  it('accepts a peer without an offset and distinguishes an empty write from a decoding failure', async () => {
    const { fields, peripheral, serviceUuid, characteristicUuid, data } = peer();
    await fields.start.onclick();
    const detail = { serviceUuid, characteristicUuid, value: data };
    peripheral.onwriterequest?.({ detail });
    expect(fields.incoming.textContent).toBe('Peer · hello');
    peripheral.onwriterequest?.({ detail: { ...detail, value: new DataView(new ArrayBuffer(0)) } });
    expect(fields.incoming.textContent).toBe('Peer · empty message');
    peripheral.onwriterequest?.({ detail: { ...detail, value: null, decodeError: true } });
    expect(fields.incoming.textContent).toBe('Unreadable message');
  });

  it('Stop while adding cancels before advertising', async () => {
    const { fields, peripheral } = peer();
    const held = hold();
    peripheral.addService.mockImplementationOnce(() => held.wait);
    const starting = fields.start.onclick();
    expect(fields.stop.disabled).toBe(false);
    const stopping = fields.stop.onclick();
    held.release();
    await Promise.all([starting, stopping]);
    expect(peripheral.advertise).not.toHaveBeenCalled();
    expect(fields.start.disabled).toBe(false);
    await fields.start.onclick();
    expect(peripheral.addService).toHaveBeenCalledOnce();
    expect(peripheral.advertise).toHaveBeenCalledOnce();
  });

  it.each(['resolve', 'duplicate', 'stop before', 'stop after', 'stop then duplicate'])(
    'leaves a different advertisement alone during service setup (%s)', async order => {
      const { fields, peripheral } = peer();
      const held = hold();
      const existing = vi.fn();
      peripheral.onwriterequest = peripheral.onsubscriptionchange = peripheral.onadvertisingstatechange = existing;
      peripheral.addService.mockImplementationOnce(async () => {
        await held.wait;
        if (order.includes('duplicate')) {throw new Error('Service private is already registered');}
      });
      const starting = fields.start.onclick();
      expect(peripheral.addService).toHaveBeenCalledOnce();
      if (order === 'stop before') {await fields.stop.onclick();}
      peripheral.advertising = true;
      peripheral.onadvertisingstatechange?.({ detail: { advertising: true } });
      if (order === 'stop after' || order === 'stop then duplicate') {await fields.stop.onclick();}
      expect(peripheral.stopAdvertising).not.toHaveBeenCalled();
      held.release();
      await starting;
      expect(peripheral.advertise).not.toHaveBeenCalled();
      expect(peripheral.stopAdvertising).not.toHaveBeenCalled();
      expect(peripheral.advertising).toBe(true);
      expect(fields.status.textContent).toMatch(/Already advertising.*Review the current session/);
      expect(fields.status.textContent).not.toMatch(/private|stopped|Tap Stop/);
      expect(fields.stop.disabled).toBe(true);
      expect(fields.send.disabled).toBe(true);
      expect(peripheral.onadvertisingstatechange).toBe(existing);
      expect(peripheral.onwriterequest).toBe(existing);
      expect(peripheral.onsubscriptionchange).toBe(existing);
    },
  );

  it('releases the radio when Stop settles and ignores events from a later advertisement', async () => {
    const { fields, peripheral } = peer();
    await fields.start.onclick();
    const previous = peripheral.onadvertisingstatechange;
    await fields.stop.onclick();
    expect(peripheral.onadvertisingstatechange).toBeNull();
    peripheral.advertising = true;
    previous?.({ detail: { advertising: true } });
    expect(peripheral.stopAdvertising).toHaveBeenCalledOnce();
    expect(peripheral.advertising).toBe(true);
    expect(fields.stop.disabled).toBe(true);
    expect(fields.send.disabled).toBe(true);
  });

  it('stops late advertising and leaves a failed stop retryable', async () => {
    const { fields, peripheral } = peer();
    const held = hold();
    const begun = hold();
    peripheral.advertise.mockImplementationOnce(async () => {
      begun.release();
      await held.wait;
      peripheral.advertising = true;
    });
    peripheral.stopAdvertising.mockRejectedValueOnce(new Error('Busy'));
    const starting = fields.start.onclick();
    await begun.wait;
    const stopping = fields.stop.onclick();
    held.release();
    await Promise.all([starting, stopping]);
    expect(peripheral.stopAdvertising).toHaveBeenCalledOnce();
    expect(fields.stop.disabled).toBe(false);
    expect(fields.send.disabled).toBe(true);
    await fields.stop.onclick();
    expect(fields.start.disabled).toBe(false);
    expect(peripheral.advertising).toBe(false);
  });

  it('ignores a foreign service and rejects offsets, long messages and invalid UTF-8', async () => {
    const { fields, peripheral, serviceUuid, characteristicUuid, data } = peer();
    await fields.start.onclick();
    const detail = { serviceUuid, characteristicUuid, offset: 0, value: data };
    peripheral.onwriterequest?.({ detail: { ...detail, serviceUuid: 'not-this-service' } });
    expect(fields.status.textContent).toContain('Advertising.');
    expect(fields.incoming.textContent).toBe('');
    for (const invalid of [{ offset: 3 }, { value: new DataView(new ArrayBuffer(81)) },
      { value: new DataView(Uint8Array.of(255).buffer) }]) {
      peripheral.onwriterequest?.({ detail: { ...detail, ...invalid } });
      expect(fields.incoming.textContent).toBe('Unreadable message');
    }
  });
});

describe('persistent background work', () => {
  it('ties a beacon record to the exact advertised service filter', async () => {
    const service = '12345678-1234-4678-9234-56789abcdef0';
    const other = '12345678-1234-4678-9234-56789abcdef2';
    const saved = new Map<string, string>();
    const owned = { id: 'my-beacon', type: 'beacon-scan', unregister: vi.fn() };
    const backgroundSync = {
      getRegistrations: vi.fn<() => Promise<Array<typeof owned>>>(async () => []),
      requestPermission: vi.fn(async () => 'granted'),
      registerBeaconScanning: vi.fn(async () => owned),
    };
    const html = runExample({ profile: 'beacon' }).html;
    expect(html.split(service)).toHaveLength(2);
    const original = open(html, undefined, { backgroundSync }, saved);
    await original.fields.enable.onclick();
    expect(backgroundSync.registerBeaconScanning).toHaveBeenCalledWith(expect.objectContaining({
      filters: [{ services: [service] }],
    }));
    expect(JSON.parse([...saved.values()][0])).toEqual({ id: owned.id, purpose: owned.type, target: service });
    backgroundSync.getRegistrations.mockResolvedValue([owned]);
    const changed = open(html.replace(service, other), undefined, { backgroundSync }, saved);
    await changed.fields.disable.onclick();
    expect(changed.fields.result.textContent).toContain('different beacon filter');
    expect(owned.unregister).not.toHaveBeenCalled();
    expect(saved.size).toBe(1);
  });

  function fixture() {
    const { bluetooth, device } = central();
    let active = false;
    const owned = {
      id: 'local-registration', type: 'connection', createdAt: 10,
      unregister: vi.fn(async () => { active = false; }),
    };
    const backgroundSync = {
      getRegistrations: vi.fn(async () => active ? [owned] : []),
      requestBackgroundConnection: vi.fn(async () => { active = true; return owned; }),
    };
    const storage = new Map<string, string>();
    const create = (path?: string) => open(runIOSExtrasGuide({ api: 'backgroundSync' }).example, bluetooth, { backgroundSync }, storage, path);
    return { create, owned, backgroundSync, device, storage };
  }

  it('keeps the reading when a battery cannot notify and skips all permissions and registrations', async () => {
    const { bluetooth, measurement } = central();
    measurement.properties.notify = false;
    const backgroundSync = {
      getRegistrations: vi.fn(async () => []),
      requestPermission: vi.fn(async () => 'granted'),
      registerCharacteristicNotifications: vi.fn(),
    };
    const { fields } = open(runIOSExtrasGuide({ api: 'notifications' }).example, bluetooth, { backgroundSync });
    expect(fields.enable.disabled).toBe(true);
    await fields.start.onclick();
    expect(fields.status.textContent).toBe('81%');
    expect(fields.result.textContent).toContain('require a notifying Battery Level');
    expect(fields.enable.disabled).toBe(true);
    await fields.enable.onclick();
    expect(backgroundSync.requestPermission).not.toHaveBeenCalled();
    expect(backgroundSync.registerCharacteristicNotifications).not.toHaveBeenCalled();
  });

  it('skips permission and registration in a preview frame', async () => {
    const backgroundSync = {
      getRegistrations: vi.fn(async () => []),
      requestPermission: vi.fn(async () => 'granted'),
      registerBeaconScanning: vi.fn(),
    };
    const { fields, window } = open(runExample({ profile: 'beacon' }).html, undefined, { backgroundSync });
    window.top = {};
    await fields.enable.onclick();
    expect(backgroundSync.requestPermission).not.toHaveBeenCalled();
    expect(backgroundSync.registerBeaconScanning).not.toHaveBeenCalled();
  });

  it.each([['/index.html', '/'], ['/', '/index.html'], ['/demo/index.html', '/demo/']])(
    'recovers a registration made on %s after reopening %s', async (first, reopened) => {
      const { create, owned, storage } = fixture();
      const { fields } = create(first);
      await fields.start.onclick();
      await fields.enable.onclick();
      await create('/other/index.html').fields.disable.onclick();
      await create('/myindex.html').fields.disable.onclick();
      expect(owned.unregister).not.toHaveBeenCalled();
      const returned = create(reopened);
      await returned.fields.disable.onclick();
      expect(owned.unregister).toHaveBeenCalledOnce();
      expect(returned.fields.result.textContent).toContain('stopped');
      expect(storage.size).toBe(0);
    },
  );

  it('cannot stop a different app or a different device from an old record', async () => {
    const { create, owned, device, storage } = fixture();
    const { fields } = create();
    await fields.start.onclick();
    await fields.enable.onclick();
    expect(storage.size).toBe(1);
    await create('/other/').fields.disable.onclick();
    device.id = 'different';
    const another = create().fields;
    await another.start.onclick();
    await another.disable.onclick();
    expect(another.result.textContent).toContain('different target');
    expect(owned.unregister).not.toHaveBeenCalled();
    expect(storage.size).toBe(1);
  });

  it('rolls back a storage failure, retaining a usable handle if cleanup also fails', async () => {
    const { create, owned, storage } = fixture();
    const { fields, localStorage } = create();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    owned.unregister.mockRejectedValueOnce(new Error('busy'));
    await fields.start.onclick();
    await fields.enable.onclick();
    expect(owned.unregister).toHaveBeenCalledOnce();
    expect(fields.result.textContent).toContain('retry Stop');
    await fields.disable.onclick();
    expect(owned.unregister).toHaveBeenCalledTimes(2);
    expect(fields.result.textContent).toContain('stopped');
    expect(storage.size).toBe(0);
  });

  it('keeps the ownership record until absence is confirmed', async () => {
    const { create, owned, storage } = fixture();
    const { fields } = create();
    await fields.start.onclick();
    await fields.enable.onclick();
    owned.unregister.mockResolvedValueOnce(undefined);
    await fields.disable.onclick();
    expect(storage.size).toBe(1);
    expect(fields.result.textContent).toContain('retry Stop');
    await fields.disable.onclick();
    expect(fields.result.textContent).toContain('stopped');
    expect(storage.size).toBe(0);
  });
});
