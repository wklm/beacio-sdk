import { z } from 'zod';

// Only the generated demos use these values. Other recipes have their own protocols.
const serviceUuid = '12345678-1234-4678-9234-56789abcdef0';
const writeToPhoneUtf8 = 'ping';
export const chatPeer = Object.freeze({
  peerRole: 'central', serviceUuid, characteristicUuid: '12345678-1234-4678-9234-56789abcdef1',
  subscribe: true, writeWithResponse: true, writeToPhoneUtf8, offset: 0,
  expectedOnPhone: `Peer · ${writeToPhoneUtf8}`, notificationFromPhoneUtf8: 'hello',
});
export const beaconPeer = Object.freeze({
  peerRole: 'advertiser', serviceUuid, alertTitle: 'Nearby', alertBody: 'A matching beacon was seen.', cooldownSeconds: 60,
});

export const PEER_HINT = 'For this generated demo use the UUIDs in peer_test. The linked web examples use different ones. Adapt both devices to your protocol.';

export const peerSchema = z.discriminatedUnion('peerRole', [
  z.strictObject({
    peerRole: z.literal(chatPeer.peerRole), serviceUuid: z.literal(serviceUuid),
    characteristicUuid: z.literal(chatPeer.characteristicUuid), subscribe: z.literal(chatPeer.subscribe),
    writeWithResponse: z.literal(chatPeer.writeWithResponse), writeToPhoneUtf8: z.literal(writeToPhoneUtf8), offset: z.literal(chatPeer.offset),
    expectedOnPhone: z.literal(chatPeer.expectedOnPhone), notificationFromPhoneUtf8: z.literal(chatPeer.notificationFromPhoneUtf8),
  }),
  z.strictObject({
    peerRole: z.literal(beaconPeer.peerRole), serviceUuid: z.literal(serviceUuid),
    alertTitle: z.literal(beaconPeer.alertTitle), alertBody: z.literal(beaconPeer.alertBody),
    cooldownSeconds: z.literal(beaconPeer.cooldownSeconds),
  }),
]).describe(PEER_HINT);
export type DemoPeer = z.infer<typeof peerSchema>;

export function peerDetails(sample: { html: string | null; peer_test?: DemoPeer }) {
  return sample.peer_test ? { peer_test: sample.peer_test } : {};
}

export function peerSteps(peer: DemoPeer, inPage = false) {
  const ids = [inPage ? 'Demo service<code id="peerService"></code>' : `Demo service ${peer.serviceUuid}.`];
  if (peer.peerRole === 'central') {
    ids.push(inPage ? 'Characteristic<code id="peerCharacteristic"></code>' : `Characteristic ${peer.characteristicUuid}.`);
  }
  const steps = peer.peerRole === 'advertiser'
    ? `After enabling alerts, advertise this service on another device. Allow ${peer.cooldownSeconds} seconds between alerts. Check the phone for “${peer.alertTitle}” with “${peer.alertBody}”`
    : `From a second BLE central, find this service, connect and subscribe to the characteristic. Write “${peer.writeToPhoneUtf8}” as UTF-8 with response at offset ${peer.offset}. Check for “${peer.expectedOnPhone}” and a subscription report separately on the phone. Tap Send hello and verify “${peer.notificationFromPhoneUtf8}” on the central. If it is missing, check the subscription on both devices before retrying.`;
  return inPage ? `<p>${ids.join('')}</p><p>${steps}</p>` : `${ids.join(' ')} ${steps}`;
}
