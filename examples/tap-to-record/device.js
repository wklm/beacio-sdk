// The board's Bluetooth layout and messages: everything this example knows about the device's wire format.
// The page and the recorder see only what this file exports, so another device with one notify and one write
// characteristic (or new firmware with that layout) means a new version of this one file. Plain JavaScript; in a
// page it defines window.VoiceDevice, in node module.exports.
//
// The board (a Seeed XIAO nRF52840 Sense board with beacio's demo firmware):
//   - one service with a notify characteristic (board to phone) and a write characteristic (phone to board);
//   - every message is [type u8][length u16 little-endian][payload]; one write or one notification can hold several;
//   - the board packs its notifications for 512 bytes and sends what fits the link (ATT MTU - 3 bytes), so the last
//     message of a notification can arrive cut short: it is read as far as it goes, never joined to the next;
//   - a tap is a sensor report (SENSOR_VALUES) from the tap sensor (TAP), alone in its notification;
//   - the microphone sensor (MIC) sends one AUDIO message per microphone buffer of 16 ms, coded as chosen;
//     its state (MIC_STATE) is [1] on or [0] off, sent on each change and as the answer to an empty MIC_STATE;
//   - the coding is [0, rate, 1, depth] (rate 0 = 8 kHz, 1 = 16 kHz; depth 0 = 8-bit mu-law, 1 = 16-bit PCM),
//     written with CODING_SET, echoed by CODING_SET, read with CODING_GET. The board refuses other values and keeps
//     its setting, which it stores (it survives a restart of the board). While the microphone runs it refuses
//     changes and echoes its own.
//   - audio messages carry no sequence number: audio lost on the way shows only in the arrival times.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VoiceDevice = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SERVICE = '98690000-f97f-49e9-adde-89e8ac6bc74c';
  const NOTIFY = '98691000-f97f-49e9-adde-89e8ac6bc74c';
  const WRITE = '98691001-f97f-49e9-adde-89e8ac6bc74c';

  // Message types.
  const SENSOR_RATE = 11; // [sensor][period ms u16 LE]: the sensor reports at this period
  const SENSOR_VALUES = 14; // [time u16 LE][sensor][value]: one report of a sensor
  const MIC_STATE = 61; // [1] on, [0] off; empty: a question
  const MIC_SWITCH = 62; // [0] on, [1] off
  const CODING_GET = 63; // empty: a question; the answer carries the coding
  const CODING_SET = 64; // the coding, written and echoed
  const AUDIO = 65; // audio samples, coded as chosen
  const LED = 79; // [led 0][0 = colour][red][green][blue], each 0 off or 1 on

  // Sensors.
  const TAP = 13;
  const MIC = 16;
  const PERIOD_MS = 5;

  // The microphone fills a buffer of 256 samples at 16 kHz (16 ms) and sends one message per buffer while the link
  // keeps up (a backlog leaves in messages of up to 320 samples).
  const BUFFER_MS = 16;

  const frame = (type, payload) => Uint8Array.of(type, payload.length & 255, payload.length >> 8, ...payload);
  const join = (...frames) => Uint8Array.from(frames.flatMap((f) => Array.from(f)));
  const sensorPeriod = (sensor, ms) => frame(SENSOR_RATE, [sensor, ms & 255, ms >> 8]);
  const led = ([red, green, blue]) => frame(LED, [0, 0, red ? 1 : 0, green ? 1 : 0, blue ? 1 : 0]);

  /** An audio coding: what the recorder needs to turn the board's audio messages into samples. */
  function coding(sampleRate, depth) {
    return {
      sampleRate,
      depth, // 'mulaw' or 'pcm16'
      bytesPerSample: depth === 'pcm16' ? 2 : 1,
      bufferMs: BUFFER_MS,
      label: `${sampleRate / 1000} kHz, ${depth === 'pcm16' ? '16-bit PCM' : '8-bit mu-law'}`,
    };
  }

  /** The codings a page can offer. 8 kHz messages fit a 247-byte link whole; 16 kHz messages lose 15 of 256 bytes. */
  const CODINGS = { 8: coding(8000, 'mulaw'), 16: coding(16000, 'mulaw') };

  function codingFromConfiguration(payload) {
    let rate = null;
    let depth = null;
    for (let i = 0; i + 1 < payload.length; i += 2) {
      if (payload[i] === 0) rate = payload[i + 1];
      else if (payload[i] === 1) depth = payload[i + 1];
    }
    if ((rate !== 0 && rate !== 1) || (depth !== 0 && depth !== 1)) return null;
    return coding(rate === 1 ? 16000 : 8000, depth === 0 ? 'mulaw' : 'pcm16');
  }

  const writes = {
    /** Turn the tap reports on. The board forgets them when the connection ends. */
    tapOn: () => sensorPeriod(TAP, PERIOD_MS),
    /** Select an audio coding. */
    coding: (c) => frame(CODING_SET, [0, c.sampleRate === 16000 ? 1 : 0, 1, c.depth === 'pcm16' ? 1 : 0]),
    /** Start the microphone and set the LED, in one write. */
    start: (colour) => join(sensorPeriod(MIC, PERIOD_MS), frame(MIC_SWITCH, [0]), led(colour)),
    /** Stop the microphone and set the LED, in one write. */
    stop: (colour) => join(frame(MIC_SWITCH, [1]), led(colour)),
    /** Ask the board for its microphone state and its coding. */
    questions: () => join(frame(MIC_STATE, []), frame(CODING_GET, [])),
  };

  /** A tap notification, as a Web Bluetooth data filter: type 14, length 4, two time bytes (any), sensor 13, 0. */
  const tapFilter = {
    dataPrefix: Uint8Array.of(SENSOR_VALUES, 4, 0, 0, 0, TAP, 0),
    mask: Uint8Array.of(0xff, 0xff, 0xff, 0x00, 0x00, 0xff, 0xff),
  };

  /** Every message in one notification: { type, declared, payload } (payload: what arrived of `declared` bytes). */
  function messages(bytes) {
    const out = [];
    for (let offset = 0; offset + 3 <= bytes.length; ) {
      const type = bytes[offset];
      const declared = bytes[offset + 1] | (bytes[offset + 2] << 8);
      const start = offset + 3;
      out.push({ type, declared, payload: bytes.subarray(start, Math.min(bytes.length, start + declared)) });
      offset = start + declared;
    }
    return out;
  }

  /**
   * One notification as events, in order:
   *   { kind: 'tap' }
   *   { kind: 'microphone', streaming }               the microphone's state, on a change or as an answer
   *   { kind: 'coding', coding }                      the coding, as an answer or an echo
   *   { kind: 'audio', declaredBytes, payload }       the bytes the board sent, and those that arrived
   */
  function parse(bytes) {
    const events = [];
    let c = null;
    for (const m of messages(bytes)) {
      if (m.type === SENSOR_VALUES && m.payload[2] === TAP) {
        events.push({ kind: 'tap' });
      } else if (m.type === MIC_STATE && m.payload.length >= 1) {
        events.push({ kind: 'microphone', streaming: m.payload[0] === 1 });
      } else if ((m.type === CODING_GET || m.type === CODING_SET) && m.payload.length >= 4) {
        c = codingFromConfiguration(m.payload);
        if (c) events.push({ kind: 'coding', coding: c });
      } else if (m.type === AUDIO && m.payload.length > 0) {
        events.push({ kind: 'audio', declaredBytes: m.declared, payload: m.payload });
      }
    }
    return events;
  }

  return { SERVICE, NOTIFY, WRITE, CODINGS, coding, codingFromConfiguration, writes, tapFilter, messages, parse };
});
