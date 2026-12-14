import { describe, expect, it, vi } from 'vitest';
import { BeacioDevice } from '../src/device';
import { deferred, flushPromises } from './__testsupport__/device-fixture';
import { track } from './__testsupport__/pending-connect-rig';

// Row D8b: row D8 on a raw whose gatt.connect() resolves with a server object that is not `gatt` and has its
// own connected flag (createConnectedDevice's shape; Web Bluetooth resolves with `gatt` itself). disconnect()'s
// raw call for a connect in flight goes to `gatt`, and here it does not reach that server. So when disconnect()
// runs after the raw connect has resolved and before connect() has adopted the server, the server closes only
// if the interrupted connect closes it itself: mutations X3 and X7 leave it connected.
describe('D8b: disconnect() k microtasks after the raw connect resolves, on a raw whose server is not its gatt', () => {
  it.each(Array.from({ length: 13 }, (_, k) => k))('k = %i', async (k) => {
    const server = { connected: false, disconnect: vi.fn(() => { server.connected = false; }) };
    const pending = deferred<typeof server>();
    const gatt = { connect: vi.fn(() => pending.promise), disconnect: vi.fn() };
    const raw = Object.assign(new EventTarget(), { id: 'split', name: 'split', gatt });
    const device = new BeacioDevice(raw as unknown as BluetoothDevice);
    const log: Array<string> = [];
    device.on('reconnected', () => { log.push('reconnected'); });
    const connect = track(device.connect());
    server.connected = true;
    pending.resolve(server);
    for (let turn = 0; turn < k; turn += 1) {await Promise.resolve();}
    log.push('disconnect');
    device.disconnect();
    await flushPromises(20);
    expect({ wrapperConnected: device.connected, serverConnected: server.connected, outcome: connect.state() })
      .toEqual({ wrapperConnected: false, serverConnected: false, outcome: log[0] === 'reconnected' ? 'resolved' : 'AbortError' });
  });
});
