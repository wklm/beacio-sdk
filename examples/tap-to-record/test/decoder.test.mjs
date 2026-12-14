// The audio and the stretches, as voice-decoder.js makes them from device.js's events, on made-up audio.
// No packages to install: `node --test` from the example's folder (Node 22 or later).
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const Device = require('../device.js');
const D = require('../voice-decoder.js');

const C8 = Device.CODINGS[8]; // 128 samples, one byte each, per 16 ms message
const LOUD = 0x80; // mu-law code of +32124
const QUIET = 0xff; // mu-law code of 0
const on = { kind: 'microphone', streaming: true };
const off = { kind: 'microphone', streaming: false };
const audio = (payload, declaredBytes = payload.length) => ({ kind: 'audio', declaredBytes, payload });
const buffer = (code, n = 128) => new Uint8Array(n).fill(code);

// A recorder that keeps what it finishes, in order.
function recorder(coding = C8) {
  const r = new D.Recorder(coding);
  const done = [];
  r.onFinish = (recording) => done.push(recording);
  return { r, done };
}

test('mu-law codes decode to the G.711 values', () => {
  assert.equal(D.MULAW[0x00], -32124);
  assert.equal(D.MULAW[0x80], 32124);
  assert.equal(D.MULAW[0x0f], -16764);
  assert.equal(D.MULAW[0xff], 0);
  assert.equal(D.MULAW[0x7f], 0);
});

test('a live stretch: from "on" to "off", every message in its place', () => {
  const { r, done } = recorder();
  r.push(1000, 5, [on]);
  for (let i = 0; i < 4; i++) r.push(1000 + 16 * i, 5, [audio(buffer(LOUD))]);
  r.push(1070, 5, [off]);
  assert.equal(done.length, 1);
  const [s] = done;
  assert.equal(s.endReason, 'board idle');
  assert.equal(s.delivery, 'live');
  assert.equal(s.seconds, (4 * 128) / 8000);
  const pcm = s.toPcm();
  assert.equal(pcm.sampleRate, 8000);
  assert.equal(pcm.samples.length, 4 * 128);
  assert.ok(pcm.samples.every((v) => v === 32124));
  assert.deepEqual([pcm.cutSamples, pcm.lostSamples, pcm.gaps], [0, 0, 0]);
});

test('a lost message: its place is kept, as silence, from the arrival times', () => {
  const { r, done } = recorder();
  // The board sends 10 messages, 16 ms apart; the fourth never arrives.
  for (let i = 0; i < 10; i++) if (i !== 3) r.push(16 * i, 5, [audio(buffer(LOUD))]);
  r.close(200, 'test');
  const pcm = done[0].toPcm();
  assert.equal(pcm.samples.length, 10 * 128);
  assert.equal(pcm.lostSamples, 128);
  assert.equal(pcm.gaps, 1);
  assert.ok(pcm.samples.subarray(3 * 128, 4 * 128).every((v) => v === 0));
  assert.ok(pcm.samples.subarray(0, 3 * 128).every((v) => v === 32124));
  assert.ok(pcm.samples.subarray(4 * 128).every((v) => v === 32124));
});

test('a late message is a delay, not a loss: nothing is put in', () => {
  const { r, done } = recorder();
  for (let i = 0; i < 10; i++) r.push(16 * i + (i === 3 ? 10 : 0), 5, [audio(buffer(LOUD))]);
  r.close(200, 'test');
  const pcm = done[0].toPcm();
  assert.equal(pcm.samples.length, 10 * 128);
  assert.deepEqual([pcm.lostSamples, pcm.gaps], [0, 0]);
});

test('a message cut short: its missing samples are a straight line to the next message', () => {
  const { r, done } = recorder();
  r.push(0, 5, [audio(buffer(QUIET, 113), 128)]); // 15 of its 128 samples cut on the link
  r.push(16, 5, [audio(buffer(LOUD))]);
  r.close(40, 'test');
  const s = done[0];
  assert.equal(s.bytes, 113 + 128);
  assert.equal(s.declaredSamples, 256);
  const pcm = s.toPcm();
  assert.equal(pcm.samples.length, 256);
  assert.equal(pcm.cutSamples, 15);
  const filledIn = Array.from(pcm.samples.subarray(113, 128));
  assert.deepEqual(filledIn, Array.from({ length: 15 }, (_, k) => Math.round((32124 * (k + 1)) / 16)));
  assert.equal(pcm.samples[112], 0);
  assert.equal(pcm.samples[128], 32124);
});

test('what was recorded while the page was in the background is told apart by how late it came', () => {
  const kept = recorder();
  kept.r.push(0, 60_000, [audio(buffer(LOUD))]);
  kept.r.close(20, 'test');
  assert.equal(kept.done[0].delivery, 'kept');

  const both = recorder();
  both.r.push(0, 5, [audio(buffer(LOUD))]);
  both.r.push(16, D.KEPT_AFTER_MS + 1, [audio(buffer(LOUD))]);
  both.r.close(40, 'test');
  assert.equal(both.done[0].delivery, 'both');
  assert.equal(both.done[0].keptSeconds, 128 / 8000);
});

test('a stretch ends when the audio stops for 1.5 s, at the link end, and never with no audio', () => {
  const { r, done } = recorder();
  r.push(0, 5, [on, off]); // on and off with no audio in between: nothing to keep
  assert.equal(done.length, 0);

  r.push(100, 5, [audio(buffer(LOUD))]);
  r.push(116, 5, [audio(buffer(LOUD))]);
  r.push(116 + D.SPLIT_GAP_MS, 5, [audio(buffer(QUIET))]);
  assert.equal(done.length, 1);
  assert.equal(done[0].endReason, 'audio stopped');
  assert.equal(done[0].endTime, 132);
  r.close(2000, 'link ended');
  assert.deepEqual(
    done.map((s) => [s.endReason, s.chunks.length]),
    [
      ['audio stopped', 2],
      ['link ended', 1],
    ],
  );
  assert.equal(r.close(3000, 'again'), null);
});

test('the coding the board reports is used for the next stretch', () => {
  const { r, done } = recorder();
  r.push(0, 5, [{ kind: 'coding', coding: Device.CODINGS[16] }, on]);
  r.push(10, 5, [audio(buffer(LOUD, 256))]);
  r.push(30, 5, [off]);
  assert.equal(done[0].coding.sampleRate, 16000);
  assert.equal(done[0].toPcm().samples.length, 256);
});

test('stretches are added at the end, in order, from the board\'s notifications', () => {
  const { r, done } = recorder();
  const note = (text, payload = []) =>
    Uint8Array.from([...text.match(/../g).map((h) => Number.parseInt(h, 16)), ...payload]);
  const notifications = [
    note('0e04000000' + '0d00'), // a tap
    note('3d010001'),
    note('418000', buffer(LOUD)),
    note('418000', buffer(LOUD)),
    note('3d010000'),
    note('0e04000100' + '0d00'), // the next tap
    note('3d010001'),
    note('418000', buffer(QUIET)),
    note('3d010000'),
  ];
  notifications.forEach((n, i) => r.push(1000 + 16 * i, 5, Device.parse(n)));
  assert.equal(done.length, 2);
  const parts = done.map((s) => {
    const pcm = s.toPcm();
    return { samples: pcm.samples, sampleRate: pcm.sampleRate };
  });
  const all = D.join(parts);
  assert.equal(all.sampleRate, 8000);
  assert.equal(all.samples.length, 3 * 128);
  assert.ok(all.samples.subarray(0, 256).every((v) => v === 32124));
  assert.ok(all.samples.subarray(256).every((v) => v === 0));
});

test('stretches at two rates are joined at the higher one', () => {
  const all = D.join([
    { samples: Int16Array.of(0, 100), sampleRate: 8000 },
    { samples: Int16Array.of(7, 8, 9), sampleRate: 16000 },
  ]);
  assert.equal(all.sampleRate, 16000);
  assert.deepEqual(Array.from(all.samples), [0, 50, 100, 100, 7, 8, 9]);
  assert.deepEqual(Array.from(D.join([]).samples), []);
});

test('the WAV file: a 44-byte header, then the samples, 16-bit little-endian', () => {
  const file = D.wav(Int16Array.of(1, -2, 300), 8000);
  const view = new DataView(file.buffer);
  const text = (at, n) => String.fromCharCode(...file.subarray(at, at + n));
  assert.equal(file.length, 44 + 6);
  assert.deepEqual([text(0, 4), text(8, 4), text(12, 4), text(36, 4)], ['RIFF', 'WAVE', 'fmt ', 'data']);
  assert.equal(view.getUint32(4, true), 36 + 6);
  assert.deepEqual(
    [view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(28, true)],
    [1, 1, 8000, 16000],
  );
  assert.deepEqual([view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)], [2, 16, 6]);
  assert.deepEqual([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)], [1, -2, 300]);
});
