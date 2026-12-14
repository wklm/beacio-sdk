import { vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { runExample } from '../../src/tools/example.js';

type Handler = (event: unknown) => void;
export function events() {
  const handlers = new Map<string, Handler>();
  return {
    addEventListener: (key: string, handler: Handler) => handlers.set(key, handler),
    removeEventListener: (key: string) => handlers.delete(key),
    emit: (key: string, event: unknown = {}) => handlers.get(key)?.(event),
  };
}
type Button = { textContent: string; hidden: boolean; disabled: boolean; value: string; onclick(): Promise<void> };
export function open(html: string, bluetooth?: object, beacioIOS?: object, storage = new Map<string, string>(), pathname = '/app/') {
  const fields: Record<string, Button> = {};
  for (const [tag, id] of html.matchAll(/<[^>]*\sid="([^"]+)"[^>]*>/g)) {
    fields[id] = { textContent: '', hidden: tag.includes('hidden'), disabled: tag.includes('disabled'), value: '', onclick: async () => {} };
  }
  const document = { ...events(), visibilityState: 'visible', getElementById: (id: string) => fields[id] };
  const window = { ...events(), beacioIOS, isSecureContext: true, top: {} };
  window.top = window;
  const navigator = { bluetooth, standalone: false };
  const confirm = vi.fn(() => true);
  const localStorage = {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  };
  const code = /<script type="module">([\s\S]+)<\/script>/.exec(html)?.[1];
  if (!code) {throw new Error('Missing generated module');}
  runInNewContext(code, { window, navigator, document, confirm, location: { pathname }, TextDecoder, TextEncoder, localStorage, performance: { now: () => 10_000 } });
  return { fields, document, window, navigator, confirm, localStorage };
}
export function central() {
  const measurement = {
    ...events(),
    properties: { notify: true },
    readValue: vi.fn(async () => new DataView(Uint8Array.of(81).buffer)),
    startNotifications: vi.fn(async () => {}),
  };
  const service = { getCharacteristic: vi.fn(async () => measurement), getCharacteristics: vi.fn(async () => [{ uuid: '<b>peer</b>' }]) };
  const server = { connected: true, getPrimaryService: vi.fn(async () => service) };
  const device = {
    ...events(), id: 'local',
    gatt: { connected: true, connect: vi.fn(async () => server), disconnect: vi.fn() },
  };
  const bluetooth = { requestDevice: vi.fn(async () => device), getAvailability: vi.fn() };
  const notify = (...bytes: Array<number>) => measurement.emit('characteristicvaluechanged', {
    target: { value: new DataView(Uint8Array.from(bytes).buffer) }, timeStamp: 3000,
  });
  return { bluetooth, device, server, service, measurement, notify };
}

export function peer() {
  const serviceUuid = '12345678-1234-4678-9234-56789abcdef0';
  const characteristicUuid = '12345678-1234-4678-9234-56789abcdef1';
  const peripheral = {
    advertising: false,
    addService: vi.fn(async () => {}),
    advertise: vi.fn(async () => { peripheral.advertising = true; }),
    stopAdvertising: vi.fn(async () => { peripheral.advertising = false; }),
    send: vi.fn(async () => ({ accepted: true, sent: false, queued: false, subscriberCount: 0 })),
    onwriterequest: null as Handler | null,
    onsubscriptionchange: null as Handler | null,
    onadvertisingstatechange: null as Handler | null,
  };
  const { fields } = open(runExample({ profile: 'peripheral-chat' }).html, undefined, { peripheral });
  const data = new DataView(new TextEncoder().encode('hello').buffer);
  return { fields, peripheral, serviceUuid, characteristicUuid, data };
}
