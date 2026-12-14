// Recordings from a device's audio messages, as a page receives them: in order, each with the time beacio received
// it (event.timeStamp, on the page's clock) and how late the page was handed it. Knows nothing of the device's wire
// format: it takes the events device.js makes of each notification ({ kind: 'microphone' | 'coding' | 'audio' }) and
// a coding ({ sampleRate, depth: 'mulaw' | 'pcm16', bytesPerSample, bufferMs, label }).
// Plain JavaScript with no dependency. In a page it defines window.VoiceDecoder; in node, module.exports.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VoiceDecoder = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // A stretch ends when the device says idle, or when its audio stops for this long by the events' own times.
  const SPLIT_GAP_MS = 1500;
  // Audio lost on the way is measured over this many following messages (about 2 s): see Recording.toPcm.
  const FLOOR_WINDOW = 128;
  // An event handed to the page later than this was received by beacio while the page's script was paused.
  const KEPT_AFTER_MS = 2000;

  /** For each i, the smallest of values[i .. i + window - 1]. */
  function windowMinimum(values, window) {
    const n = values.length;
    const out = new Float64Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    for (let i = n - 1; i >= 0; i--) {
      while (tail > head && values[queue[tail - 1]] >= values[i]) tail -= 1;
      queue[tail++] = i;
      while (queue[head] >= i + window) head += 1;
      out[i] = values[queue[head]];
    }
    return out;
  }

  // G.711 mu-law (bias 132, all bits inverted).
  const MULAW = new Int16Array(256);
  for (let code = 0; code < 256; code++) {
    const u = ~code & 0xff;
    const exponent = (u >> 4) & 7;
    const magnitude = ((((u & 0x0f) << 3) + 132) << exponent) - 132;
    MULAW[code] = u & 0x80 ? -magnitude : magnitude;
  }

  function decodeSamples(c, payload, out, at) {
    if (c.depth === 'mulaw') {
      for (let i = 0; i < payload.length; i++) out[at + i] = MULAW[payload[i]];
      return payload.length;
    }
    const n = payload.length >> 1;
    for (let i = 0; i < n; i++) {
      const v = payload[2 * i] | (payload[2 * i + 1] << 8);
      out[at + i] = v & 0x8000 ? v - 0x10000 : v;
    }
    return n;
  }

  /**
   * One stretch of audio: the audio messages between a start and an end, as received.
   * Each message keeps its event time (when beacio received it, on the page's clock) and how late the page got it.
   */
  class Recording {
    constructor(c, time) {
      this.coding = c;
      this.startTime = time;
      this.endTime = null;
      this.endReason = null;
      this.chunks = [];
      this.bytes = 0;
      this.declaredSamples = 0;
      this.liveSamples = 0;
      this.keptSamples = 0;
      this.lastAudioTime = null;
    }

    addAudio(time, late, declared, payload) {
      const kept = late > KEPT_AFTER_MS;
      const samples = Math.floor(declared / this.coding.bytesPerSample);
      this.chunks.push({ time, kept, samples, payload: payload.slice() });
      this.bytes += payload.length;
      this.declaredSamples += samples;
      if (kept) this.keptSamples += samples;
      else this.liveSamples += samples;
      this.lastAudioTime = time;
    }

    get open() {
      return this.endTime === null;
    }

    /** Seconds of audio the board sent (whole messages lost on the way not counted). */
    get seconds() {
      return this.declaredSamples / this.coding.sampleRate;
    }

    get keptSeconds() {
      return this.keptSamples / this.coding.sampleRate;
    }

    /** The audio of one microphone buffer: the device sends one message per buffer when the link keeps up. */
    get messageMs() {
      return this.coding.bufferMs;
    }

    /** 'live', 'kept' (all recorded while the page was paused) or 'both'. */
    get delivery() {
      if (this.keptSamples === 0) return 'live';
      if (this.liveSamples === 0) return 'kept';
      return 'both';
    }

    /**
     * The recording as 16-bit PCM at its coding's rate.
     * - Cut messages: the samples a message lost at its end are filled by a straight line to the next message's
     *   first sample, so the timing stays true.
     * - Lost messages: the device sends at a fixed pace, so each message's arrival time minus its place in the audio
     *   (its lead) is the link's delay plus the audio lost before it. A delay passes; a loss raises every later
     *   lead. So the lowest lead over the next FLOOR_WINDOW messages rises by the audio lost, and that much
     *   silence is put in, in whole microphone buffers.
     */
    toPcm() {
      const c = this.coding;
      const n = this.chunks.length;
      const bufferMs = c.bufferMs;
      const bufferSamples = (bufferMs * c.sampleRate) / 1000;
      const lead = new Float64Array(n);
      let at = 0;
      const t0 = n ? this.chunks[0].time : 0;
      for (let i = 0; i < n; i++) {
        lead[i] = this.chunks[i].time - t0 - (at * 1000) / c.sampleRate;
        at += this.chunks[i].samples;
      }
      const floor = windowMinimum(lead, FLOOR_WINDOW);
      // Second pass: where each message starts, in samples, with the lost audio put in.
      const place = new Array(n);
      let lostMs = 0;
      let risen = 0;
      let gaps = 0;
      at = 0;
      for (let i = 0; i < n; i++) {
        if (i > 0) {
          risen = Math.max(risen, floor[i] - floor[0]);
          const buffers = Math.round((risen - lostMs) / bufferMs);
          if (buffers >= 1) {
            lostMs += buffers * bufferMs;
            at += buffers * bufferSamples;
            gaps += 1;
          }
        }
        place[i] = at;
        at += this.chunks[i].samples;
      }
      const lostSamples = (lostMs * c.sampleRate) / 1000;
      const samples = new Int16Array(at);
      let cutSamples = 0;
      const one = new Int16Array(1);
      for (let i = 0; i < this.chunks.length; i++) {
        const chunk = this.chunks[i];
        const got = decodeSamples(c, chunk.payload, samples, place[i]);
        const missing = Math.max(0, chunk.samples - got);
        if (missing === 0) continue;
        cutSamples += missing;
        const from = got > 0 ? samples[place[i] + got - 1] : 0;
        const next = this.chunks[i + 1];
        let to = 0;
        if (next && place[i + 1] === place[i] + chunk.samples && next.payload.length >= c.bytesPerSample) {
          decodeSamples(c, next.payload.subarray(0, c.bytesPerSample), one, 0);
          to = one[0];
        }
        for (let k = 1; k <= missing; k++) samples[place[i] + got + k - 1] = Math.round(from + ((to - from) * k) / (missing + 1));
      }
      return { samples, sampleRate: c.sampleRate, cutSamples, lostSamples, gaps, messages: this.chunks.length };
    }
  }

  /**
   * Turns a device's events, in the order the page gets them, into stretches of audio.
   * Start: a "streaming" status, or audio while no stretch is open (the status can be lost).
   * End: an "idle" status, a gap in the audio's event times of SPLIT_GAP_MS or more, the end of the link, or close().
   */
  class Recorder {
    constructor(initialCoding) {
      this.coding = initialCoding;
      this.current = null;
      this.finished = [];
      this.streaming = false;
      this.onFinish = null;
    }

    setCoding(c) {
      this.coding = c;
    }

    /** Feed the events of one notification, with its event time and how late the page got it. */
    push(time, late, events) {
      for (const e of events) {
        if (e.kind === 'microphone') this.status(e.streaming, time);
        else if (e.kind === 'audio') this.audio(time, late, e.declaredBytes, e.payload);
        else if (e.kind === 'coding') this.coding = e.coding;
      }
    }

    // "Streaming" comes both as a change and as the answer to the page's status question, so it never splits an
    // open stretch; a restart whose "idle" was lost shows as a gap in the audio instead.
    status(streaming, time) {
      this.streaming = streaming;
      if (streaming) {
        if (!this.current) this.current = new Recording(this.coding, time);
      } else if (this.current) {
        this.close(time, 'board idle');
      }
    }

    audio(time, late, declared, payload) {
      if (this.current && this.current.lastAudioTime !== null && time - this.current.lastAudioTime >= SPLIT_GAP_MS) {
        this.close(this.current.lastAudioTime + this.current.messageMs, 'audio stopped');
      }
      if (!this.current) this.current = new Recording(this.coding, time);
      this.streaming = true;
      this.current.addAudio(time, late, declared, payload);
    }

    /** End the open recording, if any. A recording with no audio is dropped. */
    close(time, reason) {
      const r = this.current;
      if (!r) return null;
      this.current = null;
      if (!r.chunks.length) return null;
      r.endTime = Math.max(time, r.lastAudioTime);
      r.endReason = reason;
      this.finished.push(r);
      if (this.onFinish) this.onFinish(r);
      return r;
    }
  }

  /** Stretches of PCM ({ samples, sampleRate }) joined in order into one, at the highest rate among them. */
  function join(stretches) {
    const sampleRate = stretches.reduce((rate, s) => Math.max(rate, s.sampleRate), 8000);
    const parts = stretches.map((s) => (s.sampleRate === sampleRate ? s.samples : resample(s.samples, s.sampleRate, sampleRate)));
    const samples = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      samples.set(p, at);
      at += p.length;
    }
    return { samples, sampleRate };
  }

  /** Straight-line resampling: enough for speech going from 8 kHz up to 16 kHz. */
  function resample(samples, from, to) {
    const out = new Int16Array(Math.round((samples.length * to) / from));
    for (let i = 0; i < out.length; i++) {
      const x = (i * from) / to;
      const k = Math.floor(x);
      const a = samples[Math.min(k, samples.length - 1)];
      const b = samples[Math.min(k + 1, samples.length - 1)];
      out[i] = Math.round(a + (b - a) * (x - k));
    }
    return out;
  }

  /** A WAV file (RIFF, PCM 16-bit mono) of the samples. */
  function wav(samples, sampleRate) {
    const out = new Uint8Array(44 + samples.length * 2);
    const view = new DataView(out.buffer);
    const text = (at, s) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + 2 * i, samples[i], true);
    return out;
  }

  return {
    SPLIT_GAP_MS,
    KEPT_AFTER_MS,
    MULAW,
    Recording,
    Recorder,
    join,
    resample,
    wav,
  };
});
