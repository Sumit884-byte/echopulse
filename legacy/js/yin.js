/*
 * EchoPulse — pitch core (pure functions, no DOM).
 * YIN pitch detection + note math + smoothing + stability scoring.
 * Works as a browser global (window.EchoPitch) and as a CommonJS module (Node tests).
 */
(function (root) {
  'use strict';

  const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const SPOKEN_NAMES = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'];

  let scratch = new Float32Array(0);
  let rawDiff = new Float32Array(0);

  /**
   * YIN fundamental-frequency estimator (de Cheveigné & Kawahara, 2002).
   * Steps: difference function → cumulative mean normalized difference (CMND)
   * → absolute threshold (first dip below `threshold`, then walk to its local min)
   * → parabolic interpolation for sub-sample period accuracy.
   *
   * @param {Float32Array} buf  time-domain samples
   * @param {number} sampleRate
   * @param {{threshold?:number,minFreq?:number,maxFreq?:number}} [opts]
   * @returns {{freq:number, cmnd:number, confidence:number}} freq = -1 when unpitched
   */
  function yin(buf, sampleRate, opts) {
    const o = opts || {};
    const threshold = o.threshold != null ? o.threshold : 0.15;
    const minFreq = o.minFreq || 55;
    const maxFreq = o.maxFreq || 2100;

    const W = Math.floor(buf.length / 2);
    const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
    const tauMax = Math.min(W - 2, Math.ceil(sampleRate / minFreq));
    if (tauMax <= tauMin) return { freq: -1, cmnd: 1, confidence: 0 };

    if (scratch.length < tauMax + 2) { scratch = new Float32Array(tauMax + 2); rawDiff = new Float32Array(tauMax + 2); }
    const d = scratch;
    const raw = rawDiff;

    // 1) Difference function d(tau) = Σ (x[j] - x[j+tau])²
    d[0] = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      let sum = 0;
      for (let j = 0; j < W; j++) {
        const diff = buf[j] - buf[j + tau];
        sum += diff * diff;
      }
      d[tau] = sum;
      raw[tau] = sum;
    }

    // 2) Cumulative mean normalized difference d'(tau)
    d[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      running += d[tau];
      d[tau] = running > 0 ? (d[tau] * tau) / running : 1;
    }

    // 3) Absolute threshold: first dip under threshold, then descend to its local minimum
    let tau = -1;
    let globalMin = 1;
    let globalTau = tauMin;
    for (let t = tauMin; t <= tauMax; t++) {
      if (d[t] < globalMin) { globalMin = d[t]; globalTau = t; }
      if (d[t] < threshold) {
        while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau === -1) {
      // No confident period: report confidence only (prevents octave/noise jumps).
      return { freq: -1, cmnd: globalMin, confidence: clamp(1 - globalMin, 0, 1), tau: globalTau };
    }

    // 4) Parabolic interpolation around the chosen dip (on the raw difference
    //    function, as in the YIN paper — less biased than on CMND at short periods)
    const x0 = raw[tau - 1], x1 = raw[tau], x2 = raw[tau + 1];
    const denom = x0 + x2 - 2 * x1;
    const shift = denom !== 0 ? (0.5 * (x0 - x2)) / denom : 0;
    const betterTau = tau + (Math.abs(shift) < 1 ? shift : 0);

    return { freq: sampleRate / betterTau, cmnd: d[tau], confidence: clamp(1 - d[tau], 0, 1), tau: betterTau };
  }

  /* ---------------- Note math ---------------- */

  function freqToMidi(freq, a4) { return 69 + 12 * Math.log2(freq / (a4 || 440)); }
  function midiToFreq(midi, a4) { return (a4 || 440) * Math.pow(2, (midi - 69) / 12); }
  function noteName(midi) { const m = Math.round(midi); return NOTE_NAMES[mod(m, 12)] + (Math.floor(m / 12) - 1); }
  function spokenName(midi) { const m = Math.round(midi); return SPOKEN_NAMES[mod(m, 12)] + ' ' + (Math.floor(m / 12) - 1); }

  /** Nearest equal-tempered note + cents offset for a fractional MIDI value. */
  function describe(midiFloat) {
    const nearest = Math.round(midiFloat);
    return {
      midi: nearest,
      cents: (midiFloat - nearest) * 100,
      name: NOTE_NAMES[mod(nearest, 12)],
      octave: Math.floor(nearest / 12) - 1,
      label: noteName(nearest),
      spoken: spokenName(nearest),
    };
  }

  /** Accuracy band per spec: ±5 in tune, ±20 slightly, beyond = sharp/flat. */
  function accuracyBand(cents) {
    const a = Math.abs(cents);
    if (a <= 5) return { key: 'in', text: '✓ IN TUNE', spoken: 'in tune', level: 'good' };
    if (a <= 20) return cents > 0
      ? { key: 'ssharp', text: '↑ SLIGHTLY SHARP', spoken: 'slightly sharp', level: 'warn' }
      : { key: 'sflat', text: '↓ SLIGHTLY FLAT', spoken: 'slightly flat', level: 'warn' };
    return cents > 0
      ? { key: 'sharp', text: '↑ SHARP', spoken: 'sharp', level: 'bad' }
      : { key: 'flat', text: '↓ FLAT', spoken: 'flat', level: 'bad' };
  }

  /** Signed cents from target; with anyOctave, wrapped into ±600. */
  function centsToTarget(midiFloat, targetMidi, anyOctave) {
    let diff = (midiFloat - targetMidi) * 100;
    if (anyOctave) diff = mod(diff + 600, 1200) - 600;
    return diff;
  }

  /* ---------------- Smoothing ---------------- */

  const SMOOTHING = {
    fast: { size: 1, resetCents: Infinity },
    normal: { size: 3, resetCents: Infinity },
    smooth: { size: 8, resetCents: 150 },
  };

  /** Linearly-weighted moving average in the log (MIDI) domain; newest frame weighs most. */
  class PitchSmoother {
    constructor(mode) { this.setMode(mode || 'normal'); }
    setMode(mode) { this.mode = SMOOTHING[mode] ? mode : 'normal'; this.reset(); }
    reset() { this.hist = []; this.last = null; }
    push(midi) {
      const cfg = SMOOTHING[this.mode];
      if (this.last != null && Math.abs(midi - this.last) * 100 > cfg.resetCents) this.hist = [];
      this.hist.push(midi);
      if (this.hist.length > cfg.size) this.hist.shift();
      let sum = 0, wsum = 0;
      for (let i = 0; i < this.hist.length; i++) { const w = i + 1; sum += this.hist[i] * w; wsum += w; }
      this.last = sum / wsum;
      return this.last;
    }
  }

  /* ---------------- Stability ---------------- */

  /** Std-dev (cents) of the readings → 0–100 score. 0¢ sd = 100, ≥50¢ sd = 0. */
  function stabilityScore(midiValues) {
    const n = midiValues.length;
    if (n < 2) return null;
    let mean = 0;
    for (const v of midiValues) mean += v * 100;
    mean /= n;
    let varSum = 0;
    for (const v of midiValues) { const d = v * 100 - mean; varSum += d * d; }
    const sd = Math.sqrt(varSum / n);
    return { sd, score: Math.round(clamp(100 - sd * 2, 0, 100)) };
  }

  function percentile(values, p) {
    if (!values.length) return NaN;
    const s = values.slice().sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
    return s[idx];
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function mod(a, n) { return ((a % n) + n) % n; }

  const api = {
    NOTE_NAMES, SPOKEN_NAMES, yin, freqToMidi, midiToFreq, noteName, spokenName, describe,
    accuracyBand, centsToTarget, PitchSmoother, stabilityScore, percentile, clamp, mod,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EchoPitch = api;
})(typeof window !== 'undefined' ? window : globalThis);
