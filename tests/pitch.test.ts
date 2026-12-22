import { describe as suite, expect, it } from 'vitest'
import { PitchSmoother, centsToTarget, describe, freqToMidi, midiToFreq, noteName, percentile, stabilityScore, yin, accuracyBand } from '../src/lib/pitch'

function synth(f: number, sr: number, n: number, harmonics: number[]) {
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    harmonics.forEach((a, h) => { s += a * Math.sin((2 * Math.PI * f * (h + 1) * i) / sr + h) })
    b[i] = s * 0.3 + (Math.random() - 0.5) * 0.01
  }
  return b
}

const VOICES = { sine: [1], breathy: [0.4, 1.0, 0.5, 0.25], bright: [1, 0.8, 0.6, 0.5, 0.4, 0.3] }

suite('YIN accuracy, C2–B6', () => {
  for (const sr of [44100, 48000]) {
    for (const [name, h] of Object.entries(VOICES)) {
      it(`${name} voice @${sr} Hz stays within ±2 cents with no octave errors`, () => {
        let worst = 0
        for (let midi = 36; midi <= 95; midi++) {
          const f = midiToFreq(midi + 0.13)
          const r = yin(synth(f, sr, 2048, h), sr)
          const err = r.freq > 0 ? 1200 * Math.log2(r.freq / f) : Infinity
          worst = Math.max(worst, Math.abs(err))
          expect(Math.abs(err), `${noteName(midi)} got ${r.freq.toFixed(2)} Hz`).toBeLessThanOrEqual(2)
        }
        expect(worst).toBeLessThan(2)
      })
    }
  }
  it('rejects white noise as unpitched', () => {
    const noise = new Float32Array(2048).map(() => Math.random() - 0.5)
    expect(yin(noise, 48000).freq).toBe(-1)
  })
})

suite('note math', () => {
  it('maps A4 and respects custom tuning', () => {
    expect(describe(freqToMidi(440, 440)).label).toBe('A4')
    expect(Math.abs(describe(freqToMidi(432, 432)).cents)).toBeLessThan(1e-9)
  })
  it('wraps target distance across octaves', () => {
    expect(Math.round(centsToTarget(72.1, 60, true))).toBe(10)
    expect(Math.round(centsToTarget(72.1, 60, false))).toBe(1210)
  })
  it('classifies accuracy bands', () => {
    expect(accuracyBand(4).key).toBe('in')
    expect(accuracyBand(-12).key).toBe('sflat')
    expect(accuracyBand(30).key).toBe('sharp')
  })
})

suite('smoothing, stability, calibration math', () => {
  it('normal mode weights the last 3 frames 1:2:3', () => {
    const s = new PitchSmoother('normal'); s.push(60); s.push(60)
    expect(s.push(61)).toBeCloseTo((60 + 120 + 183) / 6)
  })
  it('smooth mode resets on leaps over 150 cents', () => {
    const s = new PitchSmoother('smooth')
    for (let i = 0; i < 8; i++) s.push(60)
    expect(s.push(62)).toBe(62)
  })
  it('stability: steady = 100, wobbly = low', () => {
    expect(stabilityScore(Array(30).fill(60))!.score).toBe(100)
    expect(stabilityScore(Array.from({ length: 30 }, (_, i) => 60 + (i % 2 ? 0.4 : -0.4)))!.score).toBe(20)
  })
  it('90th percentile', () => { expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9) })
})
