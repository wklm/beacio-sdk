import { fileURLToPath } from 'node:url';

// Runs in the page before app.js and blink.js. sessionStorage survives a reload, like a real registration.
function installDouble() {
  const saved = (key) => sessionStorage.getItem(key) === '1';
  const ble = (window.__ble = { writes: [], order: [], programs: [], overlaps: 0, busy: false, failNext: false,
    lookups: [], failService: false, disconnects: 0, inTap: null, requestOptions: null,
    get registered() { return saved('registered'); },
    set registered(on) { on ? sessionStorage.setItem('registered', '1') : sessionStorage.removeItem('registered'); } });
  if (saved('noBluetooth')) return Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: undefined });
  const later = (value, ms = 0) => new Promise((done) => { setTimeout(done, ms, value); }); // a real IPC round trip

  // One GATT operation at a time, as in Web Bluetooth: a second one while one is pending is rejected.
  // A write takes longer than the page's 2 s tick, so the page must skip a tick while one is pending.
  async function gatt(operation) {
    if (ble.busy) {
      ble.overlaps += 1;
      throw new DOMException('GATT operation already in progress.', 'NetworkError');
    }
    ble.busy = true;
    try { return await operation(); } finally { ble.busy = false; }
  }

  let connected = false;
  // The LED keeps its last value across visits; a new one starts at BE AC, like the emulator.
  const last = JSON.parse(sessionStorage.getItem('led') ?? '[190, 172]');
  const characteristic = Object.assign(new EventTarget(), {
    id: 'led-instance-id', uuid: '0000fff1-0000-1000-8000-00805f9b34fb', notifying: false,
    value: new DataView(Uint8Array.from(last).buffer),
    readValue: () => gatt(() => later(characteristic.value)),
    writeValue: (data) => gatt(async () => {
      const bytes = Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      ble.order.push(`write:${bytes}`);
      await later(undefined, 2100);
      if (ble.failNext) {
        ble.failNext = false;
        throw new DOMException('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError');
      }
      ble.writes.push(bytes);
      sessionStorage.setItem('led', JSON.stringify(bytes));
      characteristic.value = new DataView(Uint8Array.from(bytes).buffer);
      // Echo, like the emulator. While beacio runs a value can arrive twice, so send it twice.
      for (let i = 0; i < 2; i += 1) {
        if (characteristic.notifying) characteristic.dispatchEvent(new Event('characteristicvaluechanged'));
      }
    }),
    async startNotifications() { characteristic.notifying = true; return characteristic; },
  });
  const service = { uuid: '0000fff0-0000-1000-8000-00805f9b34fb', getCharacteristic: async () => characteristic };
  const device = Object.assign(new EventTarget(), { id: 'led-device', name: 'EmulatedPeripheral' });
  device.gatt = {
    device, get connected() { return connected; },
    async connect() { connected = true; return device.gatt; },
    // As in Web Bluetooth: no-op when not connected; the event comes on a later task.
    disconnect() {
      if (!connected) return;
      connected = false;
      later().then(() => { ble.disconnects += 1; device.dispatchEvent(new Event('gattserverdisconnected')); });
    },
    async getPrimaryService() {
      if (!ble.failService) return service;
      ble.failService = false; // for example a 'Make it yours' service this LED does not have
      throw new DOMException('No Services matching UUID found in Device.', 'NotFoundError');
    },
  };

  // unregister completes on a later macrotask, so Stop must await it before writing off.
  const registration = { id: 'r1', type: 'connection', createdAt: 1_800_000_000_000,
    unregister: () => later().then(() => { ble.order.push('unregister'); ble.registered = false; }) };
  const backgroundSync = {
    async requestBackgroundConnection(options) {
      ble.programs.push(structuredClone(options));
      ble.order.push('register');
      ble.registered = true;
      return registration;
    },
    async getRegistrations() {
      if (saved('holdListings')) return new Promise(resolve => ble.lookups.push(resolve));
      if (saved('dormant')) {
        const error = new DOMException('User has not enabled Web Bluetooth for this origin.', 'NotFoundError');
        error[Symbol.for('beacio.conditionCode')] = 'EXTENSION_NOT_ENABLED';
        ble.dormant = true;
        throw error;
      }
      if (saved('failListing')) {
        sessionStorage.removeItem('failListing');
        throw new Error('Try again');
      }
      return later(ble.registered ? [registration, { id: 'p1', type: 'characteristic-notification' }] : []);
    },
  };
  const bluetooth = {
    async requestDevice(options) {
      ble.requestOptions = options;
      ble.inTap = window.event?.type === 'click'; // called during the tap itself, before any await
      return device;
    },
  };
  Object.assign(ble, { device, characteristic, registration, backgroundSync });
  if (!saved('noPrograms')) bluetooth.backgroundSync = backgroundSync;
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: bluetooth });
}

export async function serveDemo(page) {
  const served = [];
  await page.route('**', route => {
    const url = new URL(route.request().url());
    const file = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/(?:alternate\/)?/, '');
    if (url.origin !== 'https://led.test' || !['index.html', 'app.js', 'blink.js'].includes(file)) return route.abort();
    served.push(file);
    return route.fulfill({ path: fileURLToPath(new URL('../' + file, import.meta.url)) });
  });
  await page.addInitScript(installDouble);
  return served;
}
