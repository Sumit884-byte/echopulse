/*
 * EchoPulse — ToneOutput: reference tones, guidance cues and metronome clicks.
 * Uses a SEPARATE AudioContext from the microphone engine so playback scheduling
 * and the detector never share a graph.
 */
(function (root) {
  'use strict';

  class ToneOutput {
    constructor() {
      this.ctx = null;
      this.volume = 0.6;      // master
      this.cueVolume = 0.35;  // guidance beeps relative to master
      this.drone = null;
    }

    /** Must be called from a user gesture the first time (autoplay policy). */
    ensure() {
      if (!this.ctx) {
        const Ctx = root.AudioContext || root.webkitAudioContext;
        this.ctx = new Ctx({ latencyHint: 'interactive' });
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }

    setVolume(v) {
      this.volume = v;
      if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }

    _voice(type, freq, start, dur, peak, freqEnd) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, start + dur);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(peak, start + Math.min(0.012, dur / 4));
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(g).connect(this.master);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }

    /** Pure sine reference note (piano keys, "play target"). */
    playNote(freq, dur) {
      this.ensure();
      const d = dur || 1.0;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
      g.gain.setValueAtTime(0.5, t + d - 0.15);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + d + 0.05);
    }

    /** Sustained sine reference tone ("T"). */
    startDrone(freq) {
      this.ensure();
      if (this.drone) { this.setDroneFreq(freq); return; }
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.08);
      osc.connect(g).connect(this.master);
      osc.start(t);
      this.drone = { osc, g, freq };
    }

    setDroneFreq(freq) {
      if (!this.drone || Math.abs(this.drone.freq - freq) < 0.01) return;
      this.drone.osc.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.04);
      this.drone.freq = freq;
    }

    stopDrone() {
      if (!this.drone) return;
      const { osc, g } = this.drone;
      const t = this.ctx.currentTime;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      osc.stop(t + 0.15);
      this.drone = null;
    }

    get droneOn() { return !!this.drone; }

    /**
     * Guidance cue. Direction is encoded as pitch motion so it's intuitive by ear:
     *  'up'   → rising chirp  (you are flat, go higher)
     *  'down' → falling chirp (you are sharp, go lower)
     *  'ok'   → steady bright ding (on target)
     */
    cue(kind) {
      this.ensure();
      const t = this.ctx.currentTime;
      const v = this.cueVolume;
      if (kind === 'up') this._voice('triangle', 520, t, 0.07, v, 820);
      else if (kind === 'down') this._voice('triangle', 820, t, 0.07, v, 520);
      else this._voice('sine', 1320, t, 0.09, v * 0.9);
    }

    /** Short success arpeggio when a target is hit and held. */
    success() {
      this.ensure();
      const t = this.ctx.currentTime;
      [1046.5, 1318.5, 1568].forEach((f, i) => this._voice('sine', f, t + i * 0.07, 0.16, this.cueVolume));
    }

    click(accent) {
      this.ensure();
      this._voice('square', accent ? 1800 : 1200, this.ctx.currentTime, 0.03, this.cueVolume * 0.5);
    }
  }

  root.ToneOutput = ToneOutput;
})(window);
