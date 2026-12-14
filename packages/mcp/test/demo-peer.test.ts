import { expect, it, vi } from 'vitest';
import { jsonCommand } from '../src/cli/discovery.js';
import { exampleOutput, runExample } from '../src/tools/example.js';
import { installOutput, runInstallPlan } from '../src/tools/install-plan.js';
import { guideSchema, runIOSExtrasGuide } from '../src/tools/ios-extras-guide.js';
import { runVerifyIntegration } from '../src/tools/verify-integration.js';
import { open, peer } from './support/generated-pages.js';

const serviceUuid = '12345678-1234-4678-9234-56789abcdef0';
const characteristicUuid = '12345678-1234-4678-9234-56789abcdef1';
const other = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

const examples = [
  { profile: 'peripheral-chat', api: 'peripheral', peerTest: {
    peerRole: 'central', serviceUuid, characteristicUuid, subscribe: true,
    writeWithResponse: true, writeToPhoneUtf8: 'ping', offset: 0, expectedOnPhone: 'Peer · ping', notificationFromPhoneUtf8: 'hello',
  } },
  { profile: 'beacon', api: 'beacons', peerTest: {
    peerRole: 'advertiser', serviceUuid, alertTitle: 'Nearby', alertBody: 'A matching beacon was seen.', cooldownSeconds: 60,
  } },
] as const;

it.each(examples)('offers one peer test for the $profile page across all local tools', async ({ profile, api, peerTest }) => {
  const example = runExample({ profile });
  const guide = runIOSExtrasGuide({ api });
  const plan = runInstallPlan({ intent: api });
  expect(exampleOutput.parse(example).peer_test).toEqual(peerTest);
  expect(guideSchema.parse(guide).peer_test).toEqual(peerTest);
  expect(installOutput.parse(plan).peer_test).toEqual(peerTest);
  expect(runInstallPlan({ intent: api, framework: 'react' }).peer_test).toEqual(peerTest);
  expect(await jsonCommand(['guide', api, '--json'], 'test')).toMatchObject({ peer_test: peerTest });
  expect(guide.example).toBe(example.html);
  expect(plan.actions.files_to_edit[0].insert).toBe(example.html);
  for (const instructions of [example.preconditions, guide.prerequisites, plan.steps]) {
    expect(instructions.join(' ')).toMatch(/web (?:examples|recipe) uses? (?:a )?different/);
  }
  expect(example.preconditions.join(' ')).toContain(serviceUuid);
  if (api === 'peripheral') {expect(example.preconditions.join(' ')).toContain(characteristicUuid);}
  const wrong = { ...peerTest, serviceUuid: other };
  expect(exampleOutput.safeParse({ ...example, peer_test: wrong }).success).toBe(false);
  expect(guideSchema.safeParse({ ...guide, peer_test: wrong }).success).toBe(false);
  expect(installOutput.safeParse({ ...plan, peer_test: wrong }).success).toBe(false);
  const reversed = api === 'peripheral' ? { ...peerTest, writeWithResponse: false } : { ...peerTest, peerRole: 'central' };
  expect(exampleOutput.safeParse({ ...example, peer_test: reversed }).success).toBe(false);

  // The test describes the bundled example only. Agents can substitute another service in one place.
  expect(example.html.split(serviceUuid)).toHaveLength(2);
  const source = example.html.replace(serviceUuid, other);
  expect(open(source).fields.peerService.textContent).toBe(other);
  expect(runVerifyIntegration({ source, intent: api }).findings).toEqual([]);
});

it('matches both peer directions to the service actually advertised by the phone', async () => {
  const { fields, peripheral } = peer();
  const test = examples[0].peerTest;
  expect(fields.peerService.textContent).toBe(test.serviceUuid);
  expect(fields.peerCharacteristic.textContent).toBe(test.characteristicUuid);
  await fields.start.onclick();
  expect(peripheral.addService).toHaveBeenCalledWith({
    uuid: test.serviceUuid, characteristics: [{ uuid: test.characteristicUuid, properties: ['write', 'notify'] }],
  });
  expect(peripheral.advertise).toHaveBeenCalledWith({ serviceUUIDs: [test.serviceUuid], connectable: true });
  const detail = {
    serviceUuid, characteristicUuid, offset: test.offset,
    value: new DataView(new TextEncoder().encode(test.writeToPhoneUtf8).buffer),
  };
  peripheral.onwriterequest?.({ detail: { ...detail, characteristicUuid: other } });
  expect(fields.status.textContent).toContain('Advertising.');
  expect(fields.incoming.textContent).toBe('');
  peripheral.onwriterequest?.({ detail });
  expect(fields.incoming.textContent).toBe(test.expectedOnPhone);
  await fields.send.onclick();
  expect(fields.status.textContent).toMatch(/No subscriber reported.*resubscribe.*Send hello/);
  expect(fields.incoming.textContent).toBe(test.expectedOnPhone);
  peripheral.send.mockResolvedValueOnce({ accepted: true, sent: true, queued: false, subscriberCount: 1 });
  await fields.send.onclick();
  expect(peripheral.send).toHaveBeenCalledWith({
    serviceUuid, characteristicUuid, value: new TextEncoder().encode(test.notificationFromPhoneUtf8),
  });
  expect(fields.status.textContent).toMatch(/Submitted.*central/);
  expect(fields.incoming.textContent).toBe(test.expectedOnPhone);
});

it('observes matching subscriptions during start, ignores stale events and exposes no central identity', async () => {
  const { fields, peripheral } = peer();
  const detail = {
    serviceUuid: serviceUuid.toUpperCase(), characteristicUuid: characteristicUuid.toUpperCase(),
    subscribed: true, subscriberCount: 1, centralUUID: 'private',
  };
  peripheral.advertise.mockImplementationOnce(async () => {
    peripheral.onsubscriptionchange?.({ detail });
    peripheral.advertising = true;
  });
  await fields.start.onclick();
  expect(fields.subscription.textContent).toBe('Subscribers reported · 1');
  for (const mismatch of [{ serviceUuid: other }, { characteristicUuid: other }, { serviceUuid: undefined },
    { subscriberCount: -1 }, { subscriberCount: 'private' }]) {
    peripheral.onsubscriptionchange?.({ detail: { ...detail, subscribed: false, subscriberCount: 0, ...mismatch } });
    expect(fields.subscription.textContent).toBe('Subscribers reported · 1');
  }
  peripheral.onsubscriptionchange?.({ detail: { ...detail, subscribed: false, subscriberCount: 0 } });
  expect(fields.subscription.textContent).toBe('Subscribers reported · 0');
  const previous = peripheral.onsubscriptionchange;
  peripheral.stopAdvertising.mockRejectedValueOnce(new Error('Busy'));
  await fields.stop.onclick();
  expect(peripheral.onsubscriptionchange).toBeNull();
  previous?.({ detail });
  expect(fields.subscription.textContent).toBe('');
  await fields.stop.onclick();
  await fields.start.onclick();
  previous?.({ detail });
  expect(fields.subscription.textContent).toContain('Waiting');
  peripheral.onsubscriptionchange?.({ detail: { serviceUuid, characteristicUuid, subscribed: true } });
  expect(fields.subscription.textContent).toBe('Subscription reported.');
  expect(peripheral.send).not.toHaveBeenCalled();
});

it.each([
  { accepted: false, sent: false, queued: true, subscriberCount: 1, message: 'Not accepted.' },
  { accepted: false, sent: false, queued: false, subscriberCount: 0, message: 'Not accepted.' },
  { accepted: true, sent: true, queued: true, subscriberCount: 1, message: 'Submitted.' },
  { accepted: true, sent: true, queued: false, subscriberCount: 0, message: 'Submitted.' },
  { accepted: true, sent: false, queued: true, subscriberCount: 0, message: 'No subscriber reported.' },
  { accepted: true, sent: false, queued: true, subscriberCount: 1.5, message: 'Submission unconfirmed.' },
  { accepted: true, sent: false, queued: false, subscriberCount: 1, message: 'Submission unconfirmed.' },
])('separates this send from other pending messages for $message', async ({ message, ...reply }) => {
  const { fields, peripheral } = peer();
  await fields.start.onclick();
  peripheral.onsubscriptionchange?.({ detail: { serviceUuid, characteristicUuid, subscribed: true, subscriberCount: 1 } });
  peripheral.send.mockResolvedValueOnce(reply);
  await fields.send.onclick();
  expect(fields.status.textContent.startsWith(message)).toBe(true);
  expect(fields.status.textContent).not.toMatch(/delivered|received/i);
  expect(fields.subscription.textContent).toBe('Subscribers reported · 1');
  expect(peripheral.send).toHaveBeenCalledOnce();
});

it.each([null, undefined, false, 0, ''])('recovers when a service fails without details (%j)', async problem => {
  const { fields, peripheral } = peer();
  peripheral.addService.mockRejectedValueOnce(problem);
  await fields.start.onclick();
  expect(fields.status.textContent).toMatch(/Service setup failed.*Start advertising/);
  expect(fields.start.disabled).toBe(false);
  expect(peripheral.advertise).not.toHaveBeenCalled();
});

it('allows Stop but clears traffic if advertising starts despite a rejected call', async () => {
  const { fields, peripheral, data } = peer();
  peripheral.advertise.mockImplementationOnce(async () => {
    peripheral.advertising = true;
    peripheral.onsubscriptionchange?.({ detail: { serviceUuid, characteristicUuid, subscriberCount: 1 } });
    peripheral.onwriterequest?.({ detail: { serviceUuid, characteristicUuid, value: data } });
    throw new Error('Busy');
  });
  await fields.start.onclick();
  expect(fields.status.textContent).toContain('Tap Stop advertising');
  expect(fields.send.disabled).toBe(true);
  expect(fields.stop.disabled).toBe(false);
  expect(peripheral.onsubscriptionchange).toBeNull();
  expect(fields.subscription.textContent).toBe('');
  expect(peripheral.onwriterequest).toBeNull();
  expect(fields.incoming.textContent).toBe('');
  await fields.stop.onclick();
  expect(peripheral.stopAdvertising).toHaveBeenCalledOnce();
  expect(fields.start.disabled).toBe(false);
});

it('names the failed operation and a deliberate recovery without exposing native messages', async () => {
  const { fields, peripheral } = peer();
  peripheral.addService.mockRejectedValueOnce(new Error('private'));
  await fields.start.onclick();
  expect(fields.status.textContent).toMatch(/Service setup failed.*Open beacio.*Start advertising/);
  expect(fields.status.textContent).not.toContain('private');
  expect(peripheral.onsubscriptionchange).toBeNull();
  expect(peripheral.advertise).not.toHaveBeenCalled();
  peripheral.addService.mockRejectedValueOnce(new Error('Service private is already registered'));
  await fields.start.onclick();
  expect(fields.status.textContent).toMatch(/already registered.*new Safari tab/);
  expect(fields.status.textContent).not.toContain('private');
  expect(peripheral.advertise).not.toHaveBeenCalled();
  peripheral.advertise.mockRejectedValueOnce(new Error('private'));
  await fields.start.onclick();
  expect(fields.status.textContent).toMatch(/Advertising failed.*Open beacio.*Start advertising/);
  expect(fields.status.textContent).not.toContain('private');
  expect(peripheral.advertise).toHaveBeenCalledOnce();
  await fields.start.onclick();
  expect(peripheral.addService).toHaveBeenCalledTimes(3);
  expect(peripheral.advertise).toHaveBeenCalledTimes(2);
  expect(fields.status.textContent).toContain('Advertising.');
});

it('shows the same service as the actual background advertisement filter and alert', async () => {
  const test = examples[1].peerTest;
  const backgroundSync = {
    getRegistrations: vi.fn(async () => []),
    requestPermission: vi.fn(async () => 'granted'),
    registerBeaconScanning: vi.fn(async () => ({ id: 'local' })),
  };
  const { fields } = open(runExample({ profile: 'beacon' }).html, undefined, { backgroundSync });
  expect(fields.peerService.textContent).toBe(test.serviceUuid);
  await fields.enable.onclick();
  expect(backgroundSync.registerBeaconScanning).toHaveBeenCalledWith({
    filters: [{ services: [test.serviceUuid] }],
    template: { title: test.alertTitle, body: test.alertBody }, cooldownSeconds: test.cooldownSeconds,
  });
});

it('keeps test traffic out of unrelated examples, guides and plans', () => {
  expect(runExample({ profile: 'custom' })).not.toHaveProperty('peer_test');
  expect(runInstallPlan({ intent: 'nearby', include_ios_extras: true })).not.toHaveProperty('peer_test');
  expect(runIOSExtrasGuide({ api: 'notifications' })).not.toHaveProperty('peer_test');
});
