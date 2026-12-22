import { describe, expect, it } from 'vitest'
import { DEMO, extractMelody, guessMelodyTrack, indexAt, monophonic, nextNote, noteAt, parseMidi, type SongNote } from '../src/lib/song'
import { midiToFreq } from '../src/lib/pitch'

/** Synthetic "singer": harmonics, 5 Hz vibrato, breath noise, and rests between notes. */
function sing(seq: { midi: number | null; dur: number }[], sr = 16000) {
  const total = seq.reduce((a, s) => a + s.dur, 0)
  const out = new Float32Array(Math.ceil(total * sr))
  let i = 0, phase = 0, seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5)
  for (const s of seq) {
    const n = Math.round(s.dur * sr)
    for (let k = 0; k < n; k++, i++) {
      if (s.midi == null) { out[i] = rnd() * 0.002; continue }
      const f = midiToFreq(s.midi) * Math.pow(2, (25 * Math.sin((2 * Math.PI * 5 * i) / sr)) / 1200)
      phase += (2 * Math.PI * f) / sr
      const env = Math.min(1, k / (0.03 * sr), (n - k) / (0.03 * sr))
      out[i] = env * 0.3 * (Math.sin(phase) + 0.5 * Math.sin(2 * phase + 1) + 0.25 * Math.sin(3 * phase + 2)) + rnd() * 0.004
    }
  }
  return out
}

describe('melody extraction from audio', () => {
  it('recovers the notes and their timing from a sung phrase', async () => {
    const seq = [
      { midi: null, dur: 0.3 }, { midi: 60, dur: 0.5 }, { midi: 64, dur: 0.5 }, { midi: 67, dur: 0.7 },
      { midi: null, dur: 0.3 }, { midi: 65, dur: 0.4 }, { midi: 62, dur: 0.6 }, { midi: null, dur: 0.3 },
    ]
    const notes = await extractMelody(sing(seq), 16000)
    expect(notes.map((n) => n.midi)).toEqual([60, 64, 67, 65, 62])
    const starts = [0.3, 0.8, 1.3, 2.3, 2.7]
    notes.forEach((n, k) => expect(Math.abs(n.t - starts[k])).toBeLessThan(0.06))
  })

  it('splits repeated notes of the same pitch', async () => {
    const seq = [{ midi: null, dur: 0.3 }, { midi: 60, dur: 0.45 }, { midi: null, dur: 0.04 }, { midi: 60, dur: 0.45 },
      { midi: null, dur: 0.04 }, { midi: 67, dur: 0.45 }, { midi: null, dur: 0.04 }, { midi: 67, dur: 0.45 }, { midi: null, dur: 0.3 }]
    expect((await extractMelody(sing(seq), 16000)).map((n) => n.midi)).toEqual([60, 60, 67, 67])
  })

  it('keeps a long held note as one note', async () => {
    const notes = await extractMelody(sing([{ midi: null, dur: 0.2 }, { midi: 64, dur: 2.0 }, { midi: null, dur: 0.2 }]), 16000)
    expect(notes.map((n) => n.midi)).toEqual([64])
  })

  it('finds no melody in noise', async () => {
    const noise = new Float32Array(16000 * 2).map(() => Math.random() - 0.5)
    expect((await extractMelody(noise, 16000)).length).toBeLessThan(2)
  })
})

/* -------- minimal Standard MIDI File writer for the tests -------- */
const vlq = (n: number) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b }
function track(events: number[][]) {
  const body = [...events.flat(), 0, 0xff, 0x2f, 0]
  return [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255, ...body]
}
function smf(tracks: number[][], division = 480) {
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, division >> 8, division & 255, ...tracks.flat()]).buffer
}
const name = (s: string) => [0, 0xff, 0x03, s.length, ...[...s].map((c) => c.charCodeAt(0))]

describe('MIDI', () => {
  it('parses notes with a tempo change, names tracks and skips drums', () => {
    const tempo = track([
      [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20],          // 500000 µs/quarter = 120 bpm
      [...vlq(960), 0xff, 0x51, 3, 0x0f, 0x42, 0x40], // after 2 quarters: 1000000 = 60 bpm
    ])
    const melody = track([
      name('Voice'),
      [0, 0x90, 60, 100], [...vlq(480), 0x80, 60, 0],  // C4: 0 – 0.5 s
      [0, 0x90, 62, 100], [...vlq(480), 62, 0],        // D4 (running status, vel 0 = off): 0.5 – 1.0 s
      [0, 0x90, 64, 100], [...vlq(480), 0x80, 64, 0],  // E4 at 60 bpm: 1.0 – 2.0 s
    ])
    const drums = track([name('Drums'), [0, 0x99, 36, 100], [...vlq(240), 0x89, 36, 0], [0, 0x99, 38, 100], [...vlq(240), 0x89, 38, 0], [0, 0x99, 36, 100], [...vlq(240), 0x89, 36, 0], [0, 0x99, 38, 100], [...vlq(240), 0x89, 38, 0]])
    const tracks = parseMidi(smf([tempo, melody, drums]))
    expect(tracks.map((t) => t.name)).toEqual(['Voice'])
    const n = tracks[0].notes
    expect(n.map((x) => x.midi)).toEqual([60, 62, 64])
    expect(n[0].t).toBeCloseTo(0, 5); expect(n[0].d).toBeCloseTo(0.5, 5)
    expect(n[1].t).toBeCloseTo(0.5, 5)
    expect(n[2].t).toBeCloseTo(1.0, 5); expect(n[2].d).toBeCloseTo(1.0, 5)
  })

  it('rejects files that are not MIDI', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]).buffer)).toThrow(/Not a MIDI/)
  })
})

describe('melody helpers', () => {
  it('keeps the top note of chords and trims overlaps', () => {
    const chordy: SongNote[] = [
      { t: 0, d: 1, midi: 60 }, { t: 0, d: 1, midi: 64 }, { t: 0, d: 1, midi: 67 },
      { t: 0.8, d: 0.5, midi: 69 },
    ]
    expect(monophonic(chordy)).toEqual([{ t: 0, d: 0.8, midi: 67 }, { t: 0.8, d: 0.5, midi: 69 }])
  })

  it('guesses the melody track over a chord track and a bass track', () => {
    const line = Array.from({ length: 16 }, (_, i) => ({ t: i * 0.5, d: 0.45, midi: 64 + (i % 5) }))
    const chords = Array.from({ length: 8 }, (_, i) => [0, 4, 7].map((k) => ({ t: i, d: 1, midi: 60 + k }))).flat()
    const bass = Array.from({ length: 16 }, (_, i) => ({ t: i * 0.5, d: 0.45, midi: 36 + (i % 3) }))
    const tracks = [chords, bass, line].map((notes, index) => ({ index, name: String(index), notes, channel: index }))
    expect(guessMelodyTrack(tracks)).toBe(2)
  })

  it('finds the sounding note, rests and the next note', () => {
    const n = DEMO.notes
    expect(noteAt(n, 0.1)?.midi).toBe(64)
    expect(noteAt(n, n[0].d + 0.01)).toBeNull()          // short gap between notes
    expect(nextNote(n, 0.1)).toBe(n[1])
    expect(indexAt(n, -1)).toBe(-1)
    expect(n.length).toBe(30)
  })
})
