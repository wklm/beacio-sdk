// @vitest-environment node
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { BeacioError } from '../../src/errors';
import { MockBleDevice } from '../../src/testing';
import {
  SWITCHBOT_GATT,
  createWriteSession,
  deviceProfiles,
  encodeCurtainPosition,
  encodeCurtainQuery,
  encodeSwitchBotCommand,
} from '../../src/devices';
import type { DeviceProfileId } from '../../src/devices';

const plug = 'switchbot-plug-mini';
const bulb = 'switchbot-color-bulb';
const curtain = 'switchbot-curtain';
const off = encodeSwitchBotCommand({ model: 'switchbot-plug-mini-jp', action: 'power', on: false });
const on = encodeSwitchBotCommand({ model: 'switchbot-plug-mini-us', action: 'power', on: true });
const refused = { name: 'BeacioError', code: 'CONSENT_REQUIRED', isRetriable: false };

async function connected() {
  const mock = new MockBleDevice({
    id: 'test-device',
    services: [
      {
        uuid: SWITCHBOT_GATT.service,
        characteristics: [{ uuid: SWITCHBOT_GATT.write, properties: { write: true } }],
      },
    ],
  });
  const device = mock.asBluetoothDevice();
  if (!device.gatt) {
    throw new Error('Missing mock server');
  }
  const server = await device.gatt.connect();
  const service = await server.getPrimaryService(SWITCHBOT_GATT.service);
  const tx = await service.getCharacteristic(SWITCHBOT_GATT.write);
  const write = vi.spyOn(tx, 'writeValueWithResponse');
  return { mock, device, server, tx, write };
}

describe('write sessions for confirmed, documented devices', () => {
  it('uses the same BluetoothDevice all the way through the public mock', async () => {
    const { device, server, tx } = await connected();
    expect(server.device).toBe(device);
    expect(tx.service.device).toBe(device);
    const [service] = await server.getPrimaryServices();
    const [characteristic] = await service.getCharacteristics();
    expect(characteristic.service.device).toBe(device);
  });

  it('requires fresh confirmation to turn off or on, consumed before the write settles', async () => {
    const { device, tx, write } = await connected();
    const session = createWriteSession({ device, profile: plug });
    await expect(session.send('power', off, tx)).rejects.toBeInstanceOf(BeacioError);
    await expect(session.send('power', off, tx)).rejects.toMatchObject({
      ...refused,
      suggestion: expect.stringMatching(/confirm/i),
      docsUrl: expect.stringMatching(/^https:.*#write-consent$/),
    });
    expect(write).not.toHaveBeenCalled();
    session.grant(['power', 'power']);
    const first = session.send('power', off, tx);
    await expect(session.send('power', off, tx)).rejects.toMatchObject(refused);
    await first;
    await expect(session.send('power', on, tx)).rejects.toMatchObject(refused);
    expect(write).toHaveBeenCalledExactlyOnceWith(off);
    session.grant(['power']);
    await session.send('power', on, tx);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('never restores a one-shot approval when transport fails or a packet is malformed', async () => {
    const { device, tx, write } = await connected();
    const session = createWriteSession({ device, profile: plug });
    session.grant(['power']);
    write.mockRejectedValueOnce(new Error('Transmission interrupted'));
    await expect(session.send('power', on, tx)).rejects.toThrow('Transmission interrupted');
    await expect(session.send('power', on, tx)).rejects.toMatchObject(refused);
    session.grant(['power']);
    await expect(session.send('power', off.subarray(1), tx)).rejects.toThrow();
    await expect(session.send('power', off, tx)).rejects.toMatchObject(refused);
    expect(write).toHaveBeenCalledOnce();
  });

  it('keeps queries read-only even though GATT uses a write, and copies just the approved view', async () => {
    const { device, tx, write } = await connected();
    const session = createWriteSession({ device, profile: plug });
    await expect(session.send('status', off, tx)).rejects.toThrow();
    const query = encodeSwitchBotCommand({ model: 'switchbot-plug-mini-jp', action: 'status' });
    const data = Uint8Array.of(255, ...query, 255);
    const sending = session.send('status', new DataView(data.buffer, 1, query.length), tx);
    data.fill(255);
    await sending;
    expect(write).toHaveBeenCalledExactlyOnceWith(query);
  });

  it('keeps ordinary approval local to one operation and connection until revoked', async () => {
    const { device, tx, write } = await connected();
    const session = createWriteSession({ device, profile: bulb });
    const power = encodeSwitchBotCommand({ model: bulb, action: 'power', on: true });
    const rgb = encodeSwitchBotCommand({
      model: bulb,
      action: 'rgb',
      brightness: 99,
      red: 5,
      green: 8,
      blue: 55,
    });
    session.grant(['power']);
    await session.send('power', power, tx);
    await session.send('power', power, tx);
    await expect(session.send('rgb', rgb, tx)).rejects.toMatchObject(refused);
    const fresh = createWriteSession({ device, profile: bulb });
    await expect(fresh.send('power', power, tx)).rejects.toMatchObject(refused);
    session.revoke();
    await expect(session.send('power', power, tx)).rejects.toMatchObject(refused);
    session.grant(['rgb']);
    await session.send('rgb', rgb, tx);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('retires the session on a disconnect even if the same device reconnects', async () => {
    const { device, mock, tx, write } = await connected();
    const session = createWriteSession({ device, profile: curtain });
    session.grant(['position']);
    mock.simulateDisconnect();
    await device.gatt?.connect();
    await expect(
      session.send('position', encodeCurtainPosition(curtain, 20), tx),
    ).rejects.toMatchObject(refused);
    expect(() => session.grant(['position'])).toThrow(expect.objectContaining(refused));
    expect(write).not.toHaveBeenCalled();
  });

  it('retires the session when the app explicitly disconnects and reconnects', async () => {
    const { device, server, tx, write } = await connected();
    const session = createWriteSession({ device, profile: plug });
    session.grant(['power']);
    server.disconnect();
    await device.gatt?.connect();
    await expect(session.send('power', on, tx)).rejects.toMatchObject(refused);
    expect(write).not.toHaveBeenCalled();
  });

  it('drops approvals even when the browser restores the page from memory', async () => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { device, tx, write } = await connected();
    const session = createWriteSession({ device, profile: plug });
    session.grant(['power']);
    page.dispatchEvent(new Event('pagehide'));
    await expect(session.send('power', on, tx)).rejects.toMatchObject(refused);
    expect(write).not.toHaveBeenCalled();
  });

  it('rejects unknown profiles, detached devices and unsupported command protocols', async () => {
    const { device, mock } = await connected();
    // @ts-expect-error A custom protocol cannot accept grants for a catalog profile.
    expect(() => createWriteSession({ device, profile: 'unknown' })).toThrow(
      expect.objectContaining(refused),
    );
    const unsupported: Array<DeviceProfileId> = ['nordic-uart', 'heart-rate'];
    for (const profile of unsupported) {
      expect(() => createWriteSession({ device, profile })).toThrow(
        expect.objectContaining(refused),
      );
    }
    mock.simulateDisconnect();
    expect(() => createWriteSession({ device, profile: plug })).toThrow(
      expect.objectContaining(refused),
    );
    expect(() => createWriteSession({ device: {} as BluetoothDevice, profile: plug })).toThrow(
      expect.objectContaining(refused),
    );
  });

  it('clears grants after a changed target, even with a matching ID and UUID', async () => {
    const { device, tx, write } = await connected();
    const other = await connected();
    for (const target of [
      other.tx,
      { ...tx, uuid: SWITCHBOT_GATT.notify },
      { ...tx, service: { ...tx.service, uuid: 'wrong-service' } },
      { ...tx, properties: { ...tx.properties, write: false } },
    ]) {
      const session = createWriteSession({ device, profile: plug });
      session.grant(['power']);
      await expect(session.send('power', off, target)).rejects.toMatchObject(refused);
      await expect(session.send('power', off, tx)).rejects.toMatchObject(refused);
    }
    expect(write).not.toHaveBeenCalled();
    expect(other.write).not.toHaveBeenCalled();
  });

  it('refuses other profiles, unexpected requests and invalid ranges on the shared service', async () => {
    const { device, tx, write } = await connected();
    const session = createWriteSession({ device, profile: curtain });
    // @ts-expect-error Queries never take an actuator grant.
    expect(() => session.grant(['info'])).toThrow(expect.objectContaining(refused));
    expect(() => session.grant(['position', 'power'])).toThrow(expect.objectContaining(refused));
    const valid = encodeCurtainPosition(curtain, 50);
    await expect(session.send('position', valid, tx)).rejects.toMatchObject(refused);
    for (const packet of [
      off,
      encodeCurtainPosition('switchbot-curtain-3', 10),
      Uint8Array.of(...valid.subarray(0, 6), 101),
      Uint8Array.of(...valid, 0),
      encodeCurtainQuery('info'),
    ]) {
      session.grant(['position']);
      await expect(session.send('position', packet, tx)).rejects.toThrow();
    }
    expect(write).not.toHaveBeenCalled();
  });

  it('accepts each documented transaction with exactly its declared approval', async () => {
    for (const profile of deviceProfiles) {
      for (const operation of profile.operations) {
        if (operation.requestHex === undefined) {
          continue;
        }
        const { device, tx, write } = await connected();
        const session = createWriteSession({ device, profile: profile.id });
        const packet = Buffer.from(operation.requestHex, 'hex');
        if (operation.effect !== 'read') {
          await expect(session.send(operation.id, packet, tx)).rejects.toMatchObject(refused);
          session.grant([operation.id]);
        }
        await session.send(operation.id, packet, tx);
        expect(write).toHaveBeenCalledOnce();
        expect(Array.from(write.mock.calls[0][0] as Uint8Array)).toEqual([...packet]);
      }
    }
  });
});
