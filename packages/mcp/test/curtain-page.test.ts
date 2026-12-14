import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  SWITCHBOT_GATT, decodeCurtainReply, encodeCurtainPosition, encodeCurtainQuery,
} from '@beacio/core/devices';
import { curtainModels } from '../src/tools/curtain-page.js';
import { curtain, dataView, vectors } from './support/curtain.js';

describe.each(curtainModels)('%s', profile => {
  it('uses the chooser directly, grants the documented service and waits for an explicit query', async () => {
    const { fields, bluetooth, service, server, transcript, rx, tx, match, device } = curtain(profile);
    expect(bluetooth.requestDevice).not.toHaveBeenCalled();
    const starting = fields.connect.onclick();
    expect(bluetooth.requestDevice).toHaveBeenCalledExactlyOnceWith({
      acceptAllDevices: true, optionalServices: [SWITCHBOT_GATT.service],
    });
    expect(bluetooth.getAvailability).not.toHaveBeenCalled();
    await starting;
    expect(server.getPrimaryService).toHaveBeenCalledExactlyOnceWith(SWITCHBOT_GATT.service);
    expect(service.getCharacteristic).toHaveBeenCalledWith(SWITCHBOT_GATT.write);
    expect(service.getCharacteristic).toHaveBeenCalledWith(SWITCHBOT_GATT.notify);
    expect(rx.startNotifications).toHaveBeenCalledOnce();
    expect(transcript).toEqual([]);
    expect(fields.inspection.hidden).toBe(false);
    expect(fields.controls.hidden).toBe(true);
    expect(fields.read.disabled).toBe(true);
    await fields.read.onclick();
    expect(transcript).toEqual([]);
    match();
    expect(fields.read.disabled).toBe(false);
    await fields.read.onclick();
    expect(rx.startNotifications).toHaveBeenCalledBefore(tx.writeValueWithResponse);
    expect(transcript).toEqual([[...encodeCurtainQuery('info')], [...encodeCurtainQuery('status')]]);
    expect(fields.movement.hidden).toBe(true);
    expect(fields.allow.checked).toBe(false);
    expect(fields.details.textContent).toContain('Firmware byte');
    expect(fields.device.textContent).toBe(device.name);
    expect(fields.identity.hidden).toBe(false);
  });

  it('decodes actual packet vectors, including nonzero DataView offsets, and checks movement separately', () => {
    const { context } = curtain(profile);
    const rows = vectors(profile);
    for (const kind of ['info', 'position', 'status'] as const) {
      const value = dataView(rows[kind].response);
      const expected = decodeCurtainReply(kind, value);
      const decoded = runInNewContext(`decode('${kind}', fixture)`, Object.assign(context, { fixture: value }));
      if (expected.kind === 'info') {
        expect(decoded).toEqual({ position: expected.position, firmware: expected.firmwareByte, reversed: expected.reversed });
      } else if (expected.kind === 'status') {
        expect(decoded).toEqual({ motion: 0, position: expected.position, battery: expected.battery });
      } else {
        expect(expected.kind).toBe('position');
        expect(decoded).toBeUndefined();
      }
    }
  });

  it('serializes one movement, waits for idle readback, and accepts all integer percentages', async () => {
    const { fields, start, motions, transcript, timers } = curtain(profile);
    await start();
    expect(fields.movement.hidden).toBe(false);
    const moving = fields.half.onclick();
    await fields.close.onclick();
    await moving;
    expect(motions()).toEqual([vectors(profile).position.request]);
    expect(transcript.slice(-3)).toEqual([
      [...encodeCurtainPosition(profile, 50)], [...encodeCurtainQuery('status')], [...encodeCurtainQuery('status')],
    ]);
    expect(fields.status.textContent).toContain('Confirmed at 50% closed');
    await fields.open.onclick();
    expect(fields.level.textContent).toBe('0% closed');
    await fields.close.onclick();
    expect(fields.level.textContent).toBe('100% closed');
    fields.percent.valueAsNumber = 37;
    fields.speed.value = profile === 'switchbot-curtain-3' ? 'low' : 'high';
    await fields.move.onclick();
    expect(motions().at(-1)).toEqual(profile === 'switchbot-curtain-3'
      ? [...encodeCurtainPosition(profile, 37, 'low')] : [...encodeCurtainPosition(profile, 37)]);
    expect(fields.level.textContent).toBe('37% closed');
    expect(timers.size).toBe(0);
  });

  it('does not send a movement without consent, including a direct callback invocation', async () => {
    const { fields, motions, match } = curtain(profile);
    await fields.connect.onclick();
    match();
    await fields.read.onclick();
    await fields.half.onclick();
    expect(motions()).toEqual([]);
    expect(fields.allow.checked).toBe(false);
  });

  it('simulates first, then exits to fresh hardware controls without reusing permission', async () => {
    const { fields, bluetooth, consent, transcript } = curtain(profile);
    await fields.simulate.onclick();
    expect(fields.mode.textContent).toContain('Simulation');
    await fields.read.onclick();
    consent(true);
    await fields.half.onclick();
    expect(fields.level.textContent).toBe('50% closed');
    await fields.open.onclick();
    expect(fields.level.textContent).toBe('0% closed');
    await fields.close.onclick();
    expect(fields.level.textContent).toBe('100% closed');
    expect(bluetooth.requestDevice).not.toHaveBeenCalled();
    await fields.end.onclick();
    await fields.connect.onclick();
    expect(fields.allow.checked).toBe(false);
    expect(fields.match.checked).toBe(false);
    expect(fields.movement.hidden).toBe(true);
    expect(transcript).toEqual([]);
  });
});

it.each(['busy', 'low', 'offline'])('offers a local %s scenario with no live writes', async scenario => {
  const { fields, consent, bluetooth, transcript } = curtain();
  await fields.simulate.onclick();
  await fields.read.onclick();
  consent(true);
  fields.scenario.value = scenario;
  await fields.half.onclick();
  expect(fields.movement.hidden).toBe(true);
  expect(fields.allow.checked).toBe(false);
  expect(bluetooth.requestDevice).not.toHaveBeenCalled();
  expect(transcript).toEqual([]);
});

it.each(['busy', 'low-power', 'disconnected', 'unexpected authentication', 'malformed acknowledgement'])(
  'never replays a movement on %s', async reason => {
    const { fields, start, behavior, motions, reply } = curtain();
    const responses: Record<string, Array<number>> = {
      busy: [3], 'low-power': [6], disconnected: [14], 'unexpected authentication': [0x80], 'malformed acknowledgement': [1],
    };
    await start();
    behavior.onMovement = () => reply(responses[reason]);
    await fields.half.onclick();
    expect(motions()).toHaveLength(1);
    expect(fields.status.textContent).toContain('No automatic retry');
    expect(fields.status.textContent).not.toContain('Confirmed');
    expect(fields.allow.checked).toBe(false);
    expect(fields.movement.hidden).toBe(true);
  },
);

it('does not mistake an acknowledgement or a settled wrong position for completion', async () => {
  const { fields, start, behavior, motions } = curtain();
  await start();
  behavior.hold = true;
  await fields.half.onclick();
  expect(motions()).toHaveLength(1);
  expect(fields.status.textContent).toContain('Position unconfirmed');
  expect(fields.allow.checked).toBe(false);
});

it.each([
  ['chain', 'info', 3, 2], ['uncalibrated', 'info', 5, 0], ['fault', 'info', 4, 8],
  ['moving', 'info', 5, 5], ['unknown flags', 'info', 5, 68], ['incompatible firmware', 'info', 2, 55],
  ['changed direction', 'info', 4, 0x80], ['invalid battery', 'info', 1, 150],
  ['delayed', 'status', 1, 0x40], ['unrecognized movement', 'status', 1, 0x30], ['chain status', 'status', 3, 2],
] as const)('checks %s again immediately before movement', async (_label, kind, index, value) => {
  const { fields, start, behavior, motions } = curtain();
  await start();
  behavior[kind][index] = value;
  await fields.half.onclick();
  expect(motions()).toEqual([]);
  expect(fields.allow.checked).toBe(false);
  expect(fields.movement.hidden).toBe(true);
});

it.each(['/frame', '/standalone', '/setup'])('handles missing context or setup %s without a chooser', async path => {
  const { fields, bluetooth, context, window } = curtain();
  if (path === '/frame') {window.top = {};}
  else {
    Object.assign(context.navigator, { bluetooth: undefined, standalone: path === '/standalone' });
  }
  window.emit('pageshow');
  await fields.connect.onclick();
  expect(bluetooth.requestDevice).not.toHaveBeenCalled();
  expect(fields.help.hidden).toBe(false);
  expect(fields.setup.hidden).toBe(path !== '/setup');
  Object.assign(context.navigator, { bluetooth, standalone: false });
  window.top = window;
  window.emit('pageshow');
  expect(fields.help.hidden).toBe(true);
  expect(bluetooth.requestDevice).not.toHaveBeenCalled();
});

it('fails closed on a denied site, lack of notifications or an unsupported write type', async () => {
  const { fields, bluetooth, rx, tx, transcript } = curtain();
  bluetooth.requestDevice.mockRejectedValueOnce({ name: 'NotFoundError', message: 'User has not enabled Web Bluetooth for this origin.' });
  await fields.connect.onclick();
  expect(fields.status.textContent).toContain('Page Menu');
  rx.properties.notify = false;
  await fields.connect.onclick();
  expect(fields.status.textContent).toContain('write and notify');
  rx.properties.notify = true;
  tx.properties.write = false;
  await fields.connect.onclick();
  expect(fields.status.textContent).toContain('write and notify');
  expect(transcript).toEqual([]);
});

it.each(['hidden','pagehide','device','model','revoke'])('drops consent on %s and never replays on return', async cause => {
  const { fields, start, window, document, device, bluetooth, consent, motions } = curtain();
  await start();
  if (cause === 'hidden') {
    document.visibilityState = 'hidden';
    document.emit('visibilitychange');
    document.visibilityState = 'visible';
    document.emit('visibilitychange');
  } else if (cause === 'device') {device.emit('gattserverdisconnected');}
  else if (cause === 'model') {
    fields.model.value = 'switchbot-curtain-3';
    fields.model.onchange();
  } else if (cause === 'revoke') {consent(false);}
  else {window.emit('pagehide');}
  window.emit('pageshow');
  expect(fields.allow.checked).toBe(false);
  expect(fields.movement.hidden).toBe(true);
  expect(bluetooth.requestDevice).toHaveBeenCalledOnce();
  expect(motions()).toEqual([]);
});

it('invalidates an unanswered request and ignores a late reply after reconnect', async () => {
  const { start, fields, behavior, expire, motions, rx, timers } = curtain();
  await start();
  const attach = vi.spyOn(rx, 'addEventListener');
  await fields.end.onclick();
  await start();
  const old = attach.mock.calls[0][1];
  behavior.onMovement = () => expire();
  await fields.half.onclick();
  expect(fields.status.textContent).toContain('No confirmed reply');
  expect(motions()).toHaveLength(1);
  expect(timers.size).toBe(0);
  await fields.connect.onclick();
  old({ target: rx });
  expect(fields.controls.hidden).toBe(true);
  expect(fields.allow.checked).toBe(false);
  expect(fields.inspection.hidden).toBe(false);
});

it('honors a disconnect during a movement with no status traffic after disconnection', async () => {
  const { fields, start, behavior, device, transcript, motions } = curtain();
  await start();
  behavior.onMovement = () => device.emit('gattserverdisconnected');
  await fields.half.onclick();
  expect(motions()).toHaveLength(1);
  expect(transcript.at(-1)?.[2]).toBe(0x45);
  expect(fields.allow.checked).toBe(false);
  expect(fields.status.textContent).toContain('Disconnected');
});

it('allows withdrawing a model match while a query is pending', async () => {
  const { fields, tx, match, device } = curtain();
  await fields.connect.onclick();
  match();
  tx.writeValueWithResponse.mockImplementationOnce(async () => {});
  const reading = fields.read.onclick();
  fields.match.checked = false;
  fields.match.onchange();
  await reading;
  expect(tx.writeValueWithResponse).toHaveBeenCalledOnce();
  expect(fields.status.textContent).toContain('Model match withdrawn');
  expect(device.gatt.connected).toBe(false);
  expect(fields.allow.checked).toBe(false);
});

it('revoking movement consent during preflight aborts the command', async () => {
  const { fields, start, consent, motions } = curtain();
  await start();
  const moving = fields.half.onclick();
  consent(false);
  await moving;
  expect(motions()).toEqual([]);
  expect(fields.allow.checked).toBe(false);
  expect(fields.status.textContent).toContain('Permission revoked');
});

it('rejects unsolicited or duplicate notifications and invalidates the session', async () => {
  const { fields, start, reply, behavior, motions } = curtain();
  await start();
  reply([1, 100, 0]);
  expect(fields.status.textContent).toContain('Unexpected reply');
  expect(fields.allow.checked).toBe(false);
  await start();
  behavior.onMovement = () => {
    reply([1, 100, 0]);
    reply([1, 100, 0]);
  };
  await fields.half.onclick();
  expect(motions()).toHaveLength(1);
  expect(fields.status.textContent).toContain('Duplicate reply');
  expect(fields.allow.checked).toBe(false);
});

it('discards a late chooser result after the user ends a connection attempt', async () => {
  const { fields, device, bluetooth } = curtain();
  const waiting = fields.connect.onclick();
  expect(bluetooth.requestDevice).toHaveBeenCalledOnce();
  await fields.end.onclick();
  await waiting;
  expect(device.gatt.connect).not.toHaveBeenCalled();
  expect(fields.match.checked).toBe(false);
});

it.each([-1, 101, 2.5, Number.NaN])('rejects an invalid slider position %s', async value => {
  const { fields, start, motions } = curtain();
  await start();
  fields.percent.valueAsNumber = value;
  await fields.move.onclick();
  expect(motions()).toEqual([]);
});
