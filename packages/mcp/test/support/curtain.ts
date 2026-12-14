import { runInNewContext } from 'node:vm';
import { vi } from 'vitest';
import { SWITCHBOT_GATT, deviceProfiles } from '@beacio/core/devices';
import type { CurtainModel } from '@beacio/core/devices';
import { runExample } from '../../src/tools/example.js';
import { events } from './generated-pages.js';

type Field = {
  checked: boolean; disabled: boolean; hidden: boolean; value: string; valueAsNumber: number; textContent: string;
  style: { width: string }; onclick: () => Promise<void>; onchange: () => void; oninput: () => void;
};

export function dataView(bytes: Array<number>) {
  // Real characteristic notifications can be views into a larger packet.
  return new DataView(Uint8Array.from([254, ...bytes, 253]).buffer, 1, bytes.length);
}

export function vectors(profile: CurtainModel) {
  const item = deviceProfiles.find(p => p.id === profile);
  if (!item) {throw new Error('Missing curtain profile');}
  const pair = (kind: 'info' | 'position' | 'status') => {
    const row = item.operations.find(operation => operation.id === kind);
    if (!row?.requestHex) {throw new Error('Missing operation');}
    return {
      request: [...Buffer.from(row.requestHex, 'hex')],
      response: [...Buffer.from(row.responseHex, 'hex')],
    };
  };
  return { info: pair('info'), position: pair('position'), status: pair('status') };
}

/** A local GATT fixture. Drive the shipped page through a chooser, without executing project files. */
export function curtain(profile: CurtainModel = 'switchbot-curtain') {
  const { html, code } = runExample({ profile });
  const fixtures = vectors(profile);
  const fields: Record<string, Field> = {};
  for (const [tag, id] of html.matchAll(/<[^>]*\sid="([^"]+)"[^>]*>/g)) {
    fields[id] = {
      checked: false, textContent: '', hidden: tag.includes('hidden'), disabled: tag.includes('disabled'),
      value: '', valueAsNumber: 50, style: { width: '' }, onclick: async () => {}, onchange: () => {}, oninput: () => {},
    };
  }
  fields.scenario.value = 'normal';
  fields.speed.value = 'high';
  const timers = new Set<() => void>();
  const document = { ...events(), visibilityState: 'visible', getElementById: (id: string) => fields[id] };
  const window = { ...events(), isSecureContext: true, top: {} };
  window.top = window;
  const transcript: Array<Array<number>> = [];
  const rx = {
    ...events(), properties: { notify: true },
    value: dataView([0]), startNotifications: vi.fn(async () => {}),
  };
  const reply = (bytes: Array<number>) => {
    rx.value = dataView(bytes);
    rx.emit('characteristicvaluechanged', { target: rx });
  };
  let position = fixtures.info.response[6];
  let target = position;
  const behavior = {
    info: [...fixtures.info.response],
    status: [...fixtures.status.response],
    hold: false,
    onMovement: (frame: Array<number>) => {
      target = frame[6];
      reply([1, position, 0]);
    },
  };
  const tx = {
    properties: { write: true },
    writeValueWithResponse: vi.fn(async (packet: Uint8Array) => {
      const frame = [...packet];
      transcript.push(frame);
      if (frame[1] === 2) {
        const info = [...behavior.info];
        info[6] = position;
        reply(info);
      } else if (frame[2] === 0x45) {
        behavior.onMovement(frame);
      } else {
        const status = [...behavior.status];
        status[4] = position;
        if (target !== position && !behavior.hold) {
          status[1] = position > target ? 0x10 : 0x20;
          position = target;
        }
        reply(status);
      }
    }),
  };
  const service = {
    getCharacteristic: vi.fn(async (uuid: string) => {
      if (uuid === SWITCHBOT_GATT.write) {return tx;}
      if (uuid === SWITCHBOT_GATT.notify) {return rx;}
      throw new Error('Wrong characteristic');
    }),
  };
  const server = { connected: false, getPrimaryService: vi.fn(async () => service) };
  const device = {
    ...events(), name: '<img src=x onerror=alert(1)>',
    gatt: { connected: false,
      connect: vi.fn(async () => { server.connected = device.gatt.connected = true; return server; }),
      disconnect: vi.fn(() => { server.connected = device.gatt.connected = false; }),
    },
  };
  const bluetooth = { requestDevice: vi.fn(async () => device), getAvailability: vi.fn() };
  const navigator = { bluetooth, standalone: false };
  const context = {
    document, navigator, window,
    setTimeout: (callback: () => void, duration: number) => {
      if (duration === 6000) {timers.add(callback);}
      else {queueMicrotask(callback);}
      return callback;
    },
    clearTimeout: (callback: () => void) => timers.delete(callback),
  };
  runInNewContext(code, context);
  const consent = (allowed: boolean) => {
    fields.allow.checked = allowed;
    fields.allow.onchange();
  };
  const match = () => {
    fields.match.checked = true;
    fields.match.onchange();
  };
  const start = async () => {
    await fields.connect.onclick();
    match();
    await fields.read.onclick();
    consent(true);
  };
  const expire = () => { for (const callback of timers) {callback();} };
  const motions = () => transcript.filter(frame => frame[2] === 0x45);
  return { fields, context, consent, match, bluetooth, service, server, device, rx, tx, behavior, document, window, transcript,
    motions, start, timers, reply, expire };
}
