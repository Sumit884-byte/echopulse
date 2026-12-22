/**
 * ToneOutput: reference tones, guidance cues and metronome clicks.
 * A SEPARATE AudioContext from the microphone engine.
 */
export type CueKind = 'up' | 'down' | 'ok'

export class ToneOutput {
  volume = 0.6
  cueVolume = 0.35
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private drone: { osc: OscillatorNode; g: GainNode; freq: number } | null = null

  /** Call from a user gesture the first time (autoplay policy). */
  ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.master = this.ctx.createGain()
      this.master.gain.value = this.volume
      this.master.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  setVolume(v: number) {
    this.volume = v
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02)
  }

  private voice(type: OscillatorType, freq: number, start: number, dur: number, peak: number, freqEnd?: number) {
    const ctx = this.ctx!
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, start)
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, start + dur)
    g.gain.setValueAtTime(0.0001, start)
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), start + Math.min(0.012, dur / 4))
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    osc.connect(g).connect(this.master!)
    osc.start(start)
    osc.stop(start + dur + 0.02)
  }

  /** Pure sine reference note. */
  playNote(freq: number, dur = 1.0) {
    const ctx = this.ensure()
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02)
    g.gain.setValueAtTime(0.5, t + dur - 0.15)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g).connect(this.master!)
    osc.start(t)
    osc.stop(t + dur + 0.05)
  }

  startDrone(freq: number) {
    const ctx = this.ensure()
    if (this.drone) { this.setDroneFreq(freq); return }
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.08)
    osc.connect(g).connect(this.master!)
    osc.start(t)
    this.drone = { osc, g, freq }
  }

  setDroneFreq(freq: number) {
    if (!this.drone || !this.ctx || Math.abs(this.drone.freq - freq) < 0.01) return
    this.drone.osc.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.04)
    this.drone.freq = freq
  }

  stopDrone() {
    if (!this.drone || !this.ctx) return
    const { osc, g } = this.drone
    const t = this.ctx.currentTime
    g.gain.cancelScheduledValues(t)
    g.gain.setValueAtTime(Math.max(g.gain.value, 0.0001), t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12)
    osc.stop(t + 0.15)
    this.drone = null
  }

  get droneOn() { return !!this.drone }

  /** 'up' rising chirp (go higher) · 'down' falling chirp (go lower) · 'ok' steady ding. */
  cue(kind: CueKind) {
    const t = this.ensure().currentTime
    const v = this.cueVolume
    if (kind === 'up') this.voice('triangle', 520, t, 0.07, v, 820)
    else if (kind === 'down') this.voice('triangle', 820, t, 0.07, v, 520)
    else this.voice('sine', 1320, t, 0.09, v * 0.9)
  }

  success() {
    const t = this.ensure().currentTime
    ;[1046.5, 1318.5, 1568].forEach((f, i) => this.voice('sine', f, t + i * 0.07, 0.16, this.cueVolume))
  }

  click(accent: boolean) {
    this.voice('square', accent ? 1800 : 1200, this.ensure().currentTime, 0.03, this.cueVolume * 0.5)
  }
}
