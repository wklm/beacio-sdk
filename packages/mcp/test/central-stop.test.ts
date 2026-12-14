import { describe, expect, it, vi } from 'vitest';
import { curtainModels } from '../src/tools/curtain-page.js';
import { runExample } from '../src/tools/example.js';
import { runInstallPlan } from '../src/tools/install-plan.js';
import { curtain } from './support/curtain.js';
import { central, events, open } from './support/generated-pages.js';

const profiles = ['heart-rate', 'battery', 'cgm', 'custom', 'alerts', 'background'] as const;
function page(profile: (typeof profiles)[number], backgroundSync?: object) {
  const html = profile === 'alerts' || profile === 'background'
    ? runInstallPlan({ intent: profile }).actions.files_to_edit[0].insert
    : runExample({ profile }).html;
  const fixture = central();
  const result = open(html, fixture.bluetooth, { backgroundSync });
  if (profile === 'custom') {result.fields.service.value = '180f';}
  return { ...fixture, ...result };
}

function hold() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

describe.each(profiles)('generated %s', profile => {
  it('cancels a pending connection without waiting and protects a retry on another wrapper', async () => {
    const { fields, bluetooth, device, server } = page(profile);
    const begun = hold(), pending = hold();
    device.gatt.connected = false;
    device.gatt.disconnect.mockImplementation(() => { device.gatt.connected = false; });
    device.gatt.connect.mockImplementationOnce(async () => {
      begun.release();
      await pending.wait;
      return server;
    }).mockImplementationOnce(async () => {
      device.gatt.connected = true;
      return server;
    });
    const first = fields.start.onclick();
    await begun.wait;
    expect(fields.stop.disabled).toBe(false);
    await fields.stop.onclick();
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
    expect(fields.start.disabled).toBe(false);
    bluetooth.requestDevice.mockResolvedValueOnce({ ...device, ...events() });
    await fields.start.onclick();
    const reading = fields.status.textContent;
    pending.release();
    await first;
    device.emit('gattserverdisconnected');
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
    expect(device.gatt.connected).toBe(true);
    expect(server.getPrimaryService).toHaveBeenCalledOnce();
    expect(fields.status.textContent).toBe(reading);
    expect(fields.stop.disabled).toBe(false);
    await fields.stop.onclick();
    expect(device.gatt.connected).toBe(false);
  });

  it('ignores a chooser that returns after leaving, coming back and connecting again', async () => {
    const { fields, bluetooth, device, window } = page(profile);
    const pending = hold();
    const stale = central().device;
    bluetooth.requestDevice.mockImplementationOnce(async () => {
      await pending.wait;
      return stale;
    });
    const first = fields.start.onclick();
    window.emit('pagehide');
    window.emit('pageshow');
    expect(fields.start.disabled).toBe(false);
    expect(bluetooth.requestDevice).toHaveBeenCalledOnce();
    if (profile === 'custom') {expect(fields.service.disabled).toBe(false);}
    await fields.start.onclick();
    const reading = fields.status.textContent;
    pending.release();
    await first;
    expect(stale.gatt.connect).not.toHaveBeenCalled();
    expect(fields.status.textContent).toBe(reading);
    expect(fields.start.disabled).toBe(true);
    await fields.stop.onclick();
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
  });

  it('keeps the session on a visibility change and releases it on navigation', async () => {
    const { fields, bluetooth, window, document, measurement, device, notify } = page(profile);
    await fields.start.onclick();
    document.visibilityState = 'hidden';
    document.emit('visibilitychange');
    document.visibilityState = 'visible';
    document.emit('visibilitychange');
    expect(device.gatt.disconnect).not.toHaveBeenCalled();
    measurement.emit('beacio:overflow', { detail: { lostCount: 1 } });
    window.emit('pagehide');
    window.emit('pageshow');
    notify(0, 76);
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
    expect(fields.status.textContent).toContain('Disconnected');
    expect(fields.gap.textContent).toBe('');
    expect(fields.start.disabled).toBe(false);
    expect(fields.stop.disabled).toBe(true);
    expect(fields.sample.disabled).toBe(false);
    if (profile === 'alerts') {expect(fields.enable.disabled).toBe(true);}
    expect(bluetooth.requestDevice).toHaveBeenCalledOnce();
    await fields.start.onclick();
    expect(device.gatt.connect).toHaveBeenCalledTimes(2);
  });
});

it.each(['id', 'GATT', 'server', 'reject'] as const)('protects the current connection after a late result (%s)', async kind => {
  const { fields, device, server, window, bluetooth } = page('battery');
  const pending = hold(), begun = hold();
  const replacement = central().device;
  if (kind === 'GATT') {
    replacement.id = device.id = '';
    replacement.gatt = device.gatt;
  }
  if (kind === 'server') {replacement.id = device.id = '';}
  device.gatt.connect.mockImplementationOnce(async () => {
    begun.release();
    await pending.wait;
    if (kind === 'reject') {throw new Error('Old failure');}
    return kind === 'server' ? Object.assign(replacement.gatt, server) : server;
  });
  const first = fields.start.onclick();
  await begun.wait;
  window.emit('pagehide');
  window.emit('pageshow');
  expect(device.gatt.disconnect).toHaveBeenCalledOnce();
  bluetooth.requestDevice.mockResolvedValueOnce(replacement);
  await fields.start.onclick();
  pending.release();
  await first;
  expect(fields.status.textContent).toBe('81%');
  expect(device.gatt.disconnect).toHaveBeenCalledOnce();
  expect(fields.stop.disabled).toBe(false);
});

it('preserves site activation instructions on return without replaying the chooser', async () => {
  const { fields, window, bluetooth } = page('heart-rate');
  bluetooth.requestDevice.mockRejectedValueOnce({
    name: 'NotFoundError', message: 'User has not enabled Web Bluetooth for this origin.',
  });
  await fields.start.onclick();
  window.emit('pagehide');
  window.emit('pageshow');
  expect(fields.status.textContent).toContain('Enable Web Bluetooth');
  expect(fields.start.disabled).toBe(false);
  expect(bluetooth.requestDevice).toHaveBeenCalledOnce();
});

it('ignores a late custom selection that originally requested no service', async () => {
  const { fields, window, bluetooth, device } = page('custom');
  const pending = hold();
  bluetooth.requestDevice.mockImplementationOnce(async () => { await pending.wait; return device; });
  fields.service.value = '';
  const first = fields.start.onclick();
  window.emit('pagehide');
  window.emit('pageshow');
  fields.service.value = '180f';
  await fields.start.onclick();
  pending.release();
  await first;
  expect(fields.status.textContent).toContain('Granted characteristics');
  expect(fields.service.disabled).toBe(true);
});

it.each(['background', 'alerts'] as const)('preserves an approved %s registration until its own Stop', async profile => {
  const type = profile === 'background' ? 'connection' : 'characteristic-notification';
  const owned = { id: 'existing', type, createdAt: 123, unregister: vi.fn() };
  const register = vi.fn(async () => owned);
  const getRegistrations = vi.fn(async () => [owned]).mockResolvedValueOnce([]);
  const { fields, device, window } = page(profile, {
    getRegistrations, requestPermission: async () => 'granted',
    requestBackgroundConnection: register, registerCharacteristicNotifications: register,
  });
  await fields.start.onclick();
  await fields.enable.onclick();
  expect(fields.result.textContent).toContain('Registered');
  window.emit('pagehide');
  window.emit('pageshow');
  await vi.waitFor(() => expect(fields.result.textContent).toContain('Already registered'));
  expect(fields.status.textContent).toContain('separate Stop');
  expect(device.gatt.disconnect).toHaveBeenCalledOnce();
  expect(owned.unregister).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledOnce();
  getRegistrations.mockResolvedValueOnce([owned]).mockResolvedValue([]);
  await fields.disable.onclick();
  expect(owned.unregister).toHaveBeenCalledOnce();
  expect(fields.result.textContent).toContain('stopped');
});

describe.each(curtainModels)('%s', profile => {
  it.each(['id', 'GATT'])('does not close a fresh connection with the same %s or transfer consent', async kind => {
    const { fields, device, server, bluetooth, transcript, window } = curtain(profile);
    const pending = hold(), begun = hold();
    const earlier = kind === 'id' ? { ...device, id: 'same', gatt: { ...device.gatt } } : { ...device };
    const later = { ...device, ...events(), id: 'same' };
    bluetooth.requestDevice.mockResolvedValueOnce(earlier).mockResolvedValueOnce(later);
    earlier.gatt.connect.mockImplementationOnce(async () => {
      begun.release();
      await pending.wait;
      return server;
    });
    const first = fields.connect.onclick();
    await begun.wait;
    window.emit('pagehide');
    window.emit('pageshow');
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
    await fields.connect.onclick();
    pending.release();
    await first;
    expect(device.gatt.disconnect).toHaveBeenCalledOnce();
    expect(device.gatt.connected).toBe(true);
    expect(fields.inspection.hidden).toBe(false);
    expect(fields.allow.checked).toBe(false);
    expect(fields.match.checked).toBe(false);
    expect(transcript).toEqual([]);
  });
});
