/**
 * EchoPulse pitch core — pure functions, no DOM.
 * YIN pitch detection + note math + smoothing + stability scoring.
 */

export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const
export const SPOKEN_NAMES = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'] as const

export interface YinResult { freq: number; cmnd: number; confidence: number; tau?: number }
export interface YinOptions { threshold?: number; minFreq?: number; maxFreq?: number }

let scratch = new Float32Array(0)
let rawDiff = new Float32Array(0)

/**
 * YIN (de Cheveigné & Kawahara, 2002): difference function → cumulative mean normalized
 * difference (CMND) → absolute threshold (first dip below `threshold`, walked to its local
 * minimum) → parabolic interpolation on the raw difference function. freq = -1 when unpitched.
 */
export function yin(buf: Float32Array, sampleRate: number, opts: YinOptions = {}): YinResult {
  const threshold = opts.threshold ?? 0.15
  const minFreq = opts.minFreq ?? 55
  const maxFreq = opts.maxFreq ?? 2100

  const W = Math.floor(buf.length / 2)
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq))
  const tauMax = Math.min(W - 2, Math.ceil(sampleRate / minFreq))
  if (tauMax <= tauMin) return { freq: -1, cmnd: 1, confidence: 0 }

  if (scratch.length < tauMax + 2) {
    scratch = new Float32Array(tauMax + 2)
    rawDiff = new Float32Array(tauMax + 2)
  }
  const d = scratch
  const raw = rawDiff

  // 1) Difference function
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let sum = 0
    for (let j = 0; j < W; j++) {
      const diff = buf[j] - buf[j + tau]
      sum += diff * diff
    }
    d[tau] = sum
    raw[tau] = sum
  }

  // 2) CMND
  d[0] = 1
  let running = 0
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    running += d[tau]
    d[tau] = running > 0 ? (d[tau] * tau) / running : 1
  }

  // 3) Absolute threshold
  let tau = -1
  let globalMin = 1
  let globalTau = tauMin
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < globalMin) { globalMin = d[t]; globalTau = t }
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++
      tau = t
      break
    }
  }
  if (tau === -1) return { freq: -1, cmnd: globalMin, confidence: clamp(1 - globalMin, 0, 1), tau: globalTau }

  // 4) Parabolic interpolation
  const x0 = raw[tau - 1], x1 = raw[tau], x2 = raw[tau + 1]
  const denom = x0 + x2 - 2 * x1
  const shift = denom !== 0 ? (0.5 * (x0 - x2)) / denom : 0
  const betterTau = tau + (Math.abs(shift) < 1 ? shift : 0)
  return { freq: sampleRate / betterTau, cmnd: d[tau], confidence: clamp(1 - d[tau], 0, 1), tau: betterTau }
}

/* ---------------- Note math ---------------- */

export const freqToMidi = (freq: number, a4 = 440) => 69 + 12 * Math.log2(freq / a4)
export const midiToFreq = (midi: number, a4 = 440) => a4 * Math.pow(2, (midi - 69) / 12)
export const noteName = (midi: number) => { const m = Math.round(midi); return NOTE_NAMES[mod(m, 12)] + (Math.floor(m / 12) - 1) }
export const spokenName = (midi: number) => { const m = Math.round(midi); return SPOKEN_NAMES[mod(m, 12)] + ' ' + (Math.floor(m / 12) - 1) }

export interface NoteInfo { midi: number; cents: number; name: string; octave: number; label: string; spoken: string }

export function describe(midiFloat: number): NoteInfo {
  const nearest = Math.round(midiFloat)
  return {
    midi: nearest,
    cents: (midiFloat - nearest) * 100,
    name: NOTE_NAMES[mod(nearest, 12)],
    octave: Math.floor(nearest / 12) - 1,
    label: noteName(nearest),
    spoken: spokenName(nearest),
  }
}

export type Level = 'good' | 'warn' | 'bad'
export interface Band { key: 'in' | 'ssharp' | 'sflat' | 'sharp' | 'flat'; text: string; spoken: string; level: Level }

/** ±5 in tune, ±20 slightly, beyond = sharp/flat. */
export function accuracyBand(cents: number): Band {
  const a = Math.abs(cents)
  if (a <= 5) return { key: 'in', text: '✓ IN TUNE', spoken: 'in tune', level: 'good' }
  if (a <= 20) return cents > 0
    ? { key: 'ssharp', text: '↑ SLIGHTLY SHARP', spoken: 'slightly sharp', level: 'warn' }
    : { key: 'sflat', text: '↓ SLIGHTLY FLAT', spoken: 'slightly flat', level: 'warn' }
  return cents > 0
    ? { key: 'sharp', text: '↑ SHARP', spoken: 'sharp', level: 'bad' }
    : { key: 'flat', text: '↓ FLAT', spoken: 'flat', level: 'bad' }
}

/** Signed cents from target; with anyOctave, wrapped into ±600. */
export function centsToTarget(midiFloat: number, targetMidi: number, anyOctave: boolean) {
  let diff = (midiFloat - targetMidi) * 100
  if (anyOctave) diff = mod(diff + 600, 1200) - 600
  return diff
}

/* ---------------- Smoothing ---------------- */

export type SmoothingMode = 'fast' | 'normal' | 'smooth'
const SMOOTHING: Record<SmoothingMode, { size: number; resetCents: number }> = {
  fast: { size: 1, resetCents: Infinity },
  normal: { size: 3, resetCents: Infinity },
  smooth: { size: 8, resetCents: 150 },
}

/** Linearly-weighted moving average in the log (MIDI) domain; newest frame weighs most. */
export class PitchSmoother {
  mode: SmoothingMode = 'normal'
  private hist: number[] = []
  private last: number | null = null
  constructor(mode: SmoothingMode = 'normal') { this.setMode(mode) }
  setMode(mode: SmoothingMode) { this.mode = SMOOTHING[mode] ? mode : 'normal'; this.reset() }
  reset() { this.hist = []; this.last = null }
  push(midi: number) {
    const cfg = SMOOTHING[this.mode]
    if (this.last != null && Math.abs(midi - this.last) * 100 > cfg.resetCents) this.hist = []
    this.hist.push(midi)
    if (this.hist.length > cfg.size) this.hist.shift()
    let sum = 0, wsum = 0
    this.hist.forEach((v, i) => { sum += v * (i + 1); wsum += i + 1 })
    this.last = sum / wsum
    return this.last
  }
}

/* ---------------- Stability ---------------- */

/** Std-dev (cents) of readings → 0–100 score. 0¢ sd = 100, ≥50¢ sd = 0. */
export function stabilityScore(midiValues: number[]) {
  const n = midiValues.length
  if (n < 2) return null
  let mean = 0
  for (const v of midiValues) mean += v * 100
  mean /= n
  let varSum = 0
  for (const v of midiValues) { const d = v * 100 - mean; varSum += d * d }
  const sd = Math.sqrt(varSum / n)
  return { sd, score: Math.round(clamp(100 - sd * 2, 0, 100)) }
}

export function percentile(values: number[], p: number) {
  if (!values.length) return NaN
  const s = values.slice().sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const mod = (a: number, n: number) => ((a % n) + n) % n
