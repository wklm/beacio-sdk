// record.js against a made-up board, a made-up navigator.bluetooth and a made-up beacio background API: the writes
// the page makes, the rule it asks for, and when it answers a tap itself. Node's module loader runs the script, as
// a page would, against these stand-ins for the page's globals. The tests of the rule's line load app.js too.
// No packages to install: `node --test` from the example's folder (Node 22 or later).
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const Device = require('../device.js');
const Decoder = require('../voice-decoder.js');
const RECORD = require.resolve('../record.js');
const APP = require.resolve('../app.js');

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (text) => Uint8Array.from(text.match(/../g), (h) => Number.parseInt(h, 16));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const TAP = '0e0400' + '0000' + '0d00';
const ON = '3d0100' + '01';
const OFF = '3d0100' + '00';
const TAP_ON = '0b0300' + '0d0500';
const CODING_8 = '400400' + '00000100';
const CODING_16 = '400400' + '00010100';
const QUESTIONS = '3d0000' + '3f0000';
const START = '0b0300' + '100500' + '3e0100' + '00' + '4f0500' + '0000010000'; // microphone on, LED red
const STOP = '3e0100' + '01' + '4f0500' + '0000000100'; // microphone off, LED green

class Target {
  #listeners = new Map();
  addEventListener(type, listener) {
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
    this.#listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.#listeners.get(type)?.delete(listener);
  }
  fire(type, event = {}) {
    for (const listener of [...(this.#listeners.get(type) ?? [])]) listener(event);
  }
}

const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

// One page load. `registrations` is what getRegistrations() lists; `sync: false` is a browser without beacio's rules;
// `app: true` loads app.js after record.js. An error put in `refusals` is how beacio answers the next offer.
function load({ registrations = [], sync = true, app = false } = {}) {
  const writes = [];
  const offers = [];
  const refusals = [];
  const requested = [];
  const notify = Object.assign(new Target(), { startNotifications: async () => {} });
  const write = {
    properties: { writeWithoutResponse: true },
    async writeValueWithoutResponse(value) {
      writes.push(hex(value));
    },
  };
  const service = {
    async getCharacteristic(uuid) {
      if (uuid === Device.NOTIFY) return notify;
      if (uuid === Device.WRITE) return write;
      throw new Error(`no characteristic ${uuid}`);
    },
  };
  const device = Object.assign(new Target(), { id: 'board-1' });
  device.gatt = {
    connected: false,
    async connect() {
      device.gatt.connected = true;
    },
    async getPrimaryService(uuid) {
      assert.equal(uuid, Device.SERVICE);
      return service;
    },
  };
  const rule = Object.assign(new Target(), { state: 'prompt', active: false });
  const backgroundSync = {
    async requestBackgroundConnection(init) {
      offers.push(init);
      if (refusals.length) throw refusals.shift();
      return { id: 'reg-1', createdAt: 1, rule };
    },
    async getRegistrations() {
      return registrations;
    },
  };
  const elements = new Map();
  const page = Object.assign(new Target(), {
    visibilityState: 'visible',
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, Object.assign(new Target(), { id, textContent: '', disabled: false }));
      return elements.get(id);
    },
  });
  const window = Object.assign(new Target(), {
    VoiceDevice: Device,
    VoiceDecoder: Decoder,
    beacioIOS: sync ? { backgroundSync } : undefined,
  });
  const storage = new Map();
  const ticks = [];
  const realInterval = globalThis.setInterval;
  set('window', window);
  set('document', page);
  set('localStorage', { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) });
  set('indexedDB', { open: () => ({}) }); // app.js's store: never opens, so nothing is kept from before
  set('navigator', {
    bluetooth: {
      async requestDevice(options) {
        requested.push(options);
        return device;
      },
    },
  });
  globalThis.setInterval = (f) => ticks.push(f);
  try {
    delete require.cache[RECORD];
    require(RECORD);
    if (app) {
      delete require.cache[APP];
      require(APP);
    }
  } finally {
    globalThis.setInterval = realInterval;
  }
  const link = window.TapToRecord;
  const paints = [];
  const drawn = link.page.paint;
  link.page.paint = () => {
    paints.push(link.board);
    drawn();
  };
  // A notification from the board, received by beacio `age` ms ago.
  const note = (text, age = 0) => {
    const value = bytes(text);
    notify.fire('characteristicvaluechanged', {
      target: { value: new DataView(value.buffer) },
      timeStamp: performance.now() - age,
    });
  };
  const connect = async () => {
    await link.connect();
    await settle();
  };
  // What the page shows as the rule's line, and its log.
  const ruleLine = () => elements.get('rule').textContent;
  const logged = () => elements.get('log').textContent;
  return { link, device, notify, write, rule, writes, offers, refusals, requested, note, connect, paints, elements, storage, ruleLine, logged };
}

test('Connect: the chooser asks for the board\'s service, then the set-up writes and the questions', async () => {
  const p = load();
  await p.connect();
  assert.deepEqual(p.requested, [{ filters: [{ services: [Device.SERVICE] }] }]);
  assert.deepEqual(p.writes, [TAP_ON, CODING_8, QUESTIONS]);
  assert.equal(p.link.device, p.device);
  assert.equal(p.link.linked(), true);
  assert.equal(p.elements.get('coding').disabled, true);
});

test('the getters follow the board, and paint() reaches the page', async () => {
  const p = load();
  await p.connect();
  assert.equal(p.link.board, null);
  p.note(ON);
  assert.equal(p.link.board, true);
  p.note(OFF);
  assert.equal(p.link.board, false);
  assert.deepEqual(p.paints.slice(-2), [true, false]);
});

test('the coding chosen through the setter is the one written, at Connect and in the rule', async () => {
  const p = load();
  p.link.chosen = Device.CODINGS[16];
  assert.equal(p.link.chosen, Device.CODINGS[16]);
  await p.connect();
  assert.deepEqual(p.writes, [TAP_ON, CODING_16, QUESTIONS]);
  await p.link.offerRule();
  assert.deepEqual(
    p.offers[0].rule.setup.map((w) => hex(w.value)),
    [TAP_ON, CODING_16],
  );
});

test('the rule the page asks for: a tap on the notify characteristic, start then stop, the set-up writes', async () => {
  const p = load();
  await p.connect();
  p.note(OFF);
  await p.link.offerRule();
  assert.equal(p.offers.length, 1);
  const [{ deviceId, rule }] = p.offers;
  assert.equal(deviceId, 'board-1');
  assert.deepEqual(Object.keys(rule).sort(), ['name', 'send', 'setup', 'when']);
  assert.equal(rule.name, 'Tap to record');
  assert.equal(rule.when.characteristic, p.notify);
  assert.equal(hex(rule.when.dataPrefix), '0e040000000d00');
  assert.equal(hex(rule.when.mask), 'ffffff0000ffff');
  assert.equal(rule.send.characteristic, p.write);
  assert.deepEqual(rule.send.values.map(hex), [START, STOP]);
  assert.ok(rule.setup.every((w) => w.characteristic === p.write));
  assert.deepEqual(rule.setup.map((w) => hex(w.value)), [TAP_ON, CODING_8]);
  assert.equal(p.link.rule, p.rule);
  assert.equal(p.link.ruleFrom, 'offered by this page');
  assert.equal(p.storage.get('voice-registration'), 'reg-1 1');
});

test('start lights the LED red and stop lights it green', async () => {
  const p = load();
  await p.connect();
  await p.link.offerRule();
  const colour = (value) => {
    const led = Device.messages(value).find((m) => m.type === 0x4f);
    return Array.from(led.payload.subarray(2));
  };
  const [start, stop] = p.offers[0].rule.send.values;
  assert.deepEqual(colour(start), [1, 0, 0]);
  assert.deepEqual(colour(stop), [0, 1, 0]);
  assert.equal(Device.messages(start).find((m) => m.type === 0x3e).payload[0], 0); // microphone on
  assert.equal(Device.messages(stop).find((m) => m.type === 0x3e).payload[0], 1); // microphone off
});

test('with no active rule the page answers a fresh tap with start or stop, from the board\'s state', async () => {
  const p = load();
  await p.connect();
  p.note(OFF);
  p.writes.length = 0;
  p.note(TAP);
  await settle();
  assert.deepEqual(p.writes, [START]);
  p.note(ON);
  p.note(TAP);
  await settle();
  assert.deepEqual(p.writes, [START, STOP]);
});

test('a tap handed over more than 2 s late, with no active rule, is not answered', async () => {
  const p = load();
  await p.connect();
  p.note(OFF);
  p.writes.length = 0;
  p.note(TAP, Decoder.KEPT_AFTER_MS + 1000);
  await settle();
  assert.deepEqual(p.writes, []);
});

test('while the rule is active the page answers no tap; once it is not, the page answers again', async () => {
  const p = load();
  await p.connect();
  p.note(OFF);
  await p.link.offerRule();
  p.rule.state = 'granted';
  p.rule.active = true;
  p.rule.fire('change');
  assert.equal(p.link.ruleActive(), true);
  p.writes.length = 0;
  p.note(TAP);
  await settle();
  assert.deepEqual(p.writes, []);
  p.rule.active = false;
  p.rule.fire('change');
  p.note(TAP);
  await settle();
  assert.deepEqual(p.writes, [START]);
});

test('a rule the site already has is followed at load, and its taps are left to beacio', async () => {
  const rule = Object.assign(new Target(), { state: 'granted', active: true });
  const p = load({ registrations: [{ id: 'reg-0', createdAt: 0, type: 'connection', rule }] });
  await settle();
  assert.equal(p.link.rule, rule);
  assert.equal(p.link.ruleFrom, 'offered earlier on this site, maybe by another page');
  await p.connect();
  p.note(OFF);
  p.writes.length = 0;
  p.note(TAP);
  await settle();
  assert.deepEqual(p.writes, []);
});

test('in a browser without beacio\'s rules, nothing is offered and the page answers taps', async () => {
  const p = load({ sync: false });
  await p.connect();
  await p.link.offerRule();
  assert.deepEqual(p.offers, []);
  p.note(OFF);
  p.writes.length = 0;
  p.note(TAP);
  await settle();
  assert.deepEqual(p.writes, [START]);
});

// What beacio rejects the offer with when another website's rule or program is registered for the board.
const ANOTHER_SITE = "rule: another site's background work runs on this device";
const refusal = (message, name) => new DOMException(message, name);

test('an offer beacio refuses with InvalidStateError: the rule\'s line gives beacio\'s answer and what to do', async () => {
  const p = load({ app: true });
  await p.connect();
  assert.equal(p.ruleLine(), 'Rule: not offered yet. This page answers the taps while it is open.');
  p.refusals.push(refusal(ANOTHER_SITE, 'InvalidStateError'));
  await p.link.offerRule();
  assert.equal(
    p.ruleLine(),
    'Rule: not added. beacio answered: "another site\'s background work runs on this device". If another website has a rule for this board, remove it in beacio\'s Settings, then tap the button again.',
  );
  assert.match(p.logged(), /the rule was not offered: InvalidStateError rule: another site's background work runs on this device\n/);
  assert.equal(p.link.rule, null);
});

test('an offer refused for another reason: the rule\'s line gives beacio\'s answer only', async () => {
  const p = load({ app: true });
  await p.connect();
  p.refusals.push(refusal('rule: a made-up refusal', 'NotSupportedError'));
  await p.link.offerRule();
  assert.equal(p.ruleLine(), 'Rule: not added. beacio answered: "a made-up refusal".');
  p.refusals.push(refusal('a made-up refusal, with no label', 'NotSupportedError'));
  await p.link.offerRule();
  assert.equal(p.ruleLine(), 'Rule: not added. beacio answered: "a made-up refusal, with no label".');
});

test('SecurityError (the tap was too long ago) leaves the rule\'s line as it was, and ends an earlier refusal', async () => {
  const p = load({ app: true });
  await p.connect();
  p.refusals.push(refusal('a made-up stale tap', 'SecurityError'));
  await p.link.offerRule();
  assert.equal(p.ruleLine(), 'Rule: not offered yet. This page answers the taps while it is open.');
  assert.match(p.logged(), /the offer needs a fresh tap: tap the button again\n/);
  p.refusals.push(refusal(ANOTHER_SITE, 'InvalidStateError'), refusal('a made-up stale tap', 'SecurityError'));
  await p.link.offerRule();
  assert.match(p.ruleLine(), /^Rule: not added\./);
  await p.link.offerRule();
  assert.equal(p.ruleLine(), 'Rule: not offered yet. This page answers the taps while it is open.');
  assert.equal(p.link.refused, null);
});

test('a later offer that beacio accepts ends the refusal', async () => {
  const p = load({ app: true });
  await p.connect();
  p.refusals.push(refusal(ANOTHER_SITE, 'InvalidStateError'));
  await p.link.offerRule();
  assert.match(p.ruleLine(), /^Rule: not added\./);
  await p.link.offerRule();
  assert.equal(p.ruleLine(), 'Rule: waiting for your answer in beacio ("Add a Rule?").');
  assert.equal(p.link.refused, null);
});

test('a rule\'s state that arrives after a refusal replaces it on the rule\'s line', async () => {
  const rule = Object.assign(new Target(), { state: 'prompt', active: false });
  const p = load({ app: true, registrations: [{ id: 'reg-0', createdAt: 0, type: 'connection', rule }] });
  await settle();
  await p.connect();
  assert.equal(p.ruleLine(), 'Rule: waiting for your answer in beacio ("Add a Rule?").');
  p.refusals.push(refusal(ANOTHER_SITE, 'InvalidStateError'));
  await p.link.offerRule();
  assert.match(p.ruleLine(), /^Rule: not added\./);
  rule.state = 'granted';
  rule.active = true;
  rule.fire('change');
  assert.equal(
    p.ruleLine(),
    'Rule: active (offered earlier on this site, maybe by another page). beacio answers the taps, also with Safari closed and your iPhone locked.',
  );
  assert.equal(p.link.refused, null);
});
