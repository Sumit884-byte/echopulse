/*
 * EchoPulse — PitchEngine: microphone capture → YIN → smoothing → frames.
 * Runs in its own AudioContext (input only; never routed to speakers).
 * Every listener (audio cues, screen reader, visuals, haptics) consumes the same frames.
 */
(function (root) {
  'use strict';
  const P = root.EchoPitch;

  const FRAME_MS = 30;     // analysis cadence (~33 fps); setInterval so it keeps going with the screen dimmed
  const BUFFER = 2048;     // ≈43 ms @48k → periods down to ~47 Hz (below C2)

  class PitchEngine {
    constructor() {
      this.a4 = 440;
      this.gateDb = -55;
      this.smoother = new P.PitchSmoother('normal');
      this.listeners = new Set();
      this.running = false;
      this._calib = null;
    }

    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    setSmoothing(mode) { this.smoother.setMode(mode); }

    async start() {
      if (this.running) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('This browser cannot access a microphone. Try a recent Chrome, Edge, Firefox or Safari over https or localhost.');
      }
      // Raw signal: browser voice processing distorts pitch and pumps levels.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      const Ctx = root.AudioContext || root.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = BUFFER;
      this.analyser.smoothingTimeConstant = 0;
      this.source.connect(this.analyser);
      this.buf = new Float32Array(BUFFER);
      this.smoother.reset();
      this.running = true;
      this.timer = setInterval(() => this._tick(), FRAME_MS);
    }

    stop() {
      if (!this.running) return;
      this.running = false;
      clearInterval(this.timer);
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      if (this.ctx) this.ctx.close();
      this.ctx = this.stream = this.source = this.analyser = null;
      if (this._calib) { this._calib.reject(new Error('Microphone stopped during calibration.')); this._calib = null; }
    }

    /** Sample `ms` of room noise; gate = 90th-percentile level + 6 dB. */
    calibrate(ms) {
      const duration = ms || 1500;
      if (!this.running) return Promise.reject(new Error('Start the microphone first.'));
      return new Promise((resolve, reject) => {
        this._calib = {
          samples: [], resolve, reject,
          end: performance.now() + duration,
        };
      });
    }

    _tick() {
      const an = this.analyser;
      if (!an) return;
      an.getFloatTimeDomainData(this.buf);
      const buf = this.buf;

      let sq = 0;
      for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
      const rms = Math.sqrt(sq / buf.length);
      const db = rms > 0 ? Math.max(-120, 20 * Math.log10(rms)) : -120;
      const now = performance.now();

      if (this._calib) {
        const c = this._calib;
        c.samples.push(db);
        if (now >= c.end) {
          this._calib = null;
          const noiseDb = P.percentile(c.samples, 90);
          this.gateDb = P.clamp(Math.round(noiseDb + 6), -100, -10);
          c.resolve({ noiseDb, gateDb: this.gateDb });
        }
      }

      const frame = {
        time: now, db, rms, waveform: buf, sampleRate: this.ctx.sampleRate,
        voiced: false, confidence: 0, freq: -1, midi: null, rawMidi: null,
        note: null, cents: 0, gateDb: this.gateDb, calibrating: !!this._calib,
      };

      if (db >= this.gateDb && !this._calib) {
        const r = P.yin(buf, this.ctx.sampleRate, { threshold: 0.15 });
        frame.confidence = r.confidence;
        if (r.freq > 0) {
          const raw = P.freqToMidi(r.freq, this.a4);
          const smoothed = this.smoother.push(raw);
          const info = P.describe(smoothed);
          frame.voiced = true;
          frame.rawMidi = raw;
          frame.midi = smoothed;
          frame.freq = P.midiToFreq(smoothed, this.a4);
          frame.note = info;
          frame.cents = info.cents;
        } else {
          this.smoother.reset();
        }
      } else {
        this.smoother.reset();
      }

      this.listeners.forEach((fn) => {
        try { fn(frame); } catch (e) { console.error(e); }
      });
    }
  }

  root.PitchEngine = PitchEngine;
})(window);
