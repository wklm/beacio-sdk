// The board's wire format, as device.js writes and reads it, byte for byte, on made-up notifications.
// No packages to install: `node --test` from the example's folder (Node 22 or later).
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const Device = createRequire(import.meta.url)('../device.js');

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (text) => Uint8Array.from(text.replaceAll(' ', '').match(/../g) ?? [], (h) => Number.parseInt(h, 16));
const filled = (n, value) => new Uint8Array(n).fill(value);
const concat = (...parts) => Uint8Array.from(parts.flatMap((p) => Array.from(p)));
// A notification as the tap filter sees it: each byte under the mask equals the prefix's.
const matchesTapFilter = (value) =>
  value.length >= Device.tapFilter.dataPrefix.length &&
  Device.tapFilter.dataPrefix.every((b, i) => (value[i] & Device.tapFilter.mask[i]) === (b & Device.tapFilter.mask[i]));

test('the writes, byte for byte', () => {
  assert.equal(hex(Device.writes.tapOn()), '0b0300' + '0d0500');
  assert.equal(hex(Device.writes.coding(Device.CODINGS[8])), '400400' + '00000100');
  assert.equal(hex(Device.writes.coding(Device.CODINGS[16])), '400400' + '00010100');
  assert.equal(hex(Device.writes.coding(Device.coding(16000, 'pcm16'))), '400400' + '00010101');
  assert.equal(
    hex(Device.writes.start([1, 0, 0])),
    '0b0300' + '100500' + '3e0100' + '00' + '4f0500' + '0000010000',
  );
  assert.equal(hex(Device.writes.stop([0, 1, 0])), '3e0100' + '01' + '4f0500' + '0000000100');
  assert.equal(hex(Device.writes.questions()), '3d0000' + '3f0000');
});

test('the tap filter: prefix and mask', () => {
  assert.equal(hex(Device.tapFilter.dataPrefix), '0e0400' + '00000d00');
  assert.equal(hex(Device.tapFilter.mask), 'ffffff' + '0000ffff');
});

test('a tap: parsed as a tap and matched by the filter, whatever its two time bytes', () => {
  for (const time of ['0000', '3412', 'ffff']) {
    const tap = bytes(`0e0400 ${time} 0d00`);
    assert.deepEqual(Device.parse(tap), [{ kind: 'tap' }]);
    assert.ok(matchesTapFilter(tap));
  }
  const otherSensor = bytes('0e0400 3412 1000');
  assert.deepEqual(Device.parse(otherSensor), []);
  assert.ok(!matchesTapFilter(otherSensor));
  assert.ok(!matchesTapFilter(bytes('3d0100 01')));
});

test('the microphone state, on and off', () => {
  assert.deepEqual(Device.parse(bytes('3d0100 01')), [{ kind: 'microphone', streaming: true }]);
  assert.deepEqual(Device.parse(bytes('3d0100 00')), [{ kind: 'microphone', streaming: false }]);
  assert.deepEqual(Device.parse(bytes('3d0000')), []); // the question itself carries no state
});

test('the coding, as an echo of a write and as an answer, and a value the page does not know', () => {
  const [echo] = Device.parse(bytes('400400 00010100'));
  assert.equal(echo.kind, 'coding');
  assert.deepEqual(
    { sampleRate: echo.coding.sampleRate, depth: echo.coding.depth, bytesPerSample: echo.coding.bytesPerSample },
    { sampleRate: 16000, depth: 'mulaw', bytesPerSample: 1 },
  );
  assert.equal(echo.coding.label, '16 kHz, 8-bit mu-law');
  const [answer] = Device.parse(bytes('3f0400 00000101'));
  assert.equal(answer.coding.label, '8 kHz, 16-bit PCM');
  assert.equal(answer.coding.bytesPerSample, 2);
  assert.deepEqual(Device.parse(bytes('400400 00020100')), []);
  assert.deepEqual(Device.parse(bytes('400200 0001')), []);
});

test('the codings the page offers', () => {
  assert.equal(Device.CODINGS[8].label, '8 kHz, 8-bit mu-law');
  assert.equal(Device.CODINGS[16].label, '16 kHz, 8-bit mu-law');
  for (const c of [Device.CODINGS[8], Device.CODINGS[16]]) assert.equal(c.bufferMs, 16);
});

test('audio, and several messages in one notification, in order', () => {
  const audio = filled(128, 0x5a);
  const one = concat(bytes('418000'), audio);
  const [event] = Device.parse(one);
  assert.equal(event.kind, 'audio');
  assert.equal(event.declaredBytes, 128);
  assert.equal(hex(event.payload), hex(audio));

  const several = concat(bytes('3d0100 01'), bytes('400400 00000100'), bytes('410400 01020304'));
  assert.deepEqual(
    Device.parse(several).map((e) => e.kind),
    ['microphone', 'coding', 'audio'],
  );
  assert.deepEqual(
    Device.messages(several).map((m) => [m.type, m.declared, hex(m.payload)]),
    [
      [0x3d, 1, '01'],
      [0x40, 4, '00000100'],
      [0x41, 4, '01020304'],
    ],
  );
});

test('a notification cut short: the last message is read as far as it goes', () => {
  // The board sent 256 audio bytes; the link carried 241 of them.
  const cut = concat(bytes('410001'), filled(241, 0x33));
  const [event] = Device.parse(cut);
  assert.equal(event.kind, 'audio');
  assert.equal(event.declaredBytes, 256);
  assert.equal(event.payload.length, 241);

  // A message before the cut one is whole; a header cut short is not a message.
  const two = concat(bytes('3d0100 00'), bytes('410001'), filled(10, 0x44));
  assert.deepEqual(
    Device.messages(two).map((m) => [m.type, m.declared, m.payload.length]),
    [
      [0x3d, 1, 1],
      [0x41, 256, 10],
    ],
  );
  assert.deepEqual(Device.messages(bytes('3d0100 01 41')), [{ type: 0x3d, declared: 1, payload: bytes('01') }]);
  assert.deepEqual(Device.parse(bytes('4100')), []);
  // A state message whose payload was cut off says nothing.
  assert.deepEqual(Device.parse(bytes('3d0100')), []);
});
