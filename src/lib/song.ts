/**
 * Song melodies for sing-along mode.
 * - extractMelody(): melody line from audio samples, using the same YIN detector as the live engine,
 *   then median filtering, octave-jump repair, semitone quantisation with hysteresis and note segmentation.
 * - parseMidi(): notes per track from a Standard MIDI File (format 0/1, tempo map honoured).
 * - monophonic(): reduce overlapping notes to one line (highest note wins).
 * - DEMO: Ode to Joy (Beethoven, public domain), so the mode can be tried without a file.
 */
import { yin, freqToMidi, noteName, percentile } from './pitch'

export interface SongNote { t: number; d: number; midi: number }
export interface Melody {
  name: string
  source: 'audio' | 'midi' | 'demo'
  notes: SongNote[]
  duration: number
}
export interface MidiTrack { index: number; name: string; notes: SongNote[]; channel: number }

/* ------------------------------------------------------------------ lookup */

/** Index of the last note starting at or before t (binary search), or -1. */
export function indexAt(notes: SongNote[], t: number) {
  let lo = 0, hi = notes.length - 1, ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (notes[mid].t <= t) { ans = mid; lo = mid + 1 } else hi = mid - 1
  }
  return ans
}

/** The note sounding at time t, or null during a rest. */
export function noteAt(notes: SongNote[], t: number): SongNote | null {
  const i = indexAt(notes, t)
  return i >= 0 && t < notes[i].t + notes[i].d ? notes[i] : null
}

/** The first note starting after t. */
export function nextNote(notes: SongNote[], t: number): SongNote | null {
  return notes[indexAt(notes, t) + 1] ?? null
}

export function melodyRange(notes: SongNote[]) {
  if (!notes.length) return null
  let lo = Infinity, hi = -Infinity
  for (const n of notes) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi) }
  return { lo, hi, label: `${noteName(lo)}–${noteName(hi)}` }
}

/* ------------------------------------------------------------------ audio → melody */

export interface ExtractOptions {
  hop?: number          // samples between analysis frames
  win?: number          // analysis window (YIN uses half of it)
  minFreq?: number
  maxFreq?: number
  minNote?: number      // seconds; shorter notes are dropped
  onProgress?: (p: number) => void
  signal?: AbortSignal
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }

/** Melody line from mono samples. Async so long files don't freeze the page. */
export async function extractMelody(samples: Float32Array, sr: number, o: ExtractOptions = {}): Promise<SongNote[]> {
  const hop = o.hop ?? Math.round(sr * 0.016)
  const win = o.win ?? 1024
  const minFreq = o.minFreq ?? 70, maxFreq = o.maxFreq ?? 1100
  const nFrames = Math.max(0, Math.floor((samples.length - win) / hop) + 1)
  const pitch = new Float64Array(nFrames).fill(NaN)
  const rms = new Float64Array(nFrames)
  const buf = new Float32Array(win)

  for (let i = 0; i < nFrames; i++) {
    const off = i * hop
    let e = 0
    for (let j = 0; j < win; j++) { const v = samples[off + j]; buf[j] = v; e += v * v }
    rms[i] = Math.sqrt(e / win)
    if (rms[i] > 1e-4) {
      const r = yin(buf, sr, { threshold: 0.15, minFreq, maxFreq })
      if (r.freq > 0 && r.cmnd < 0.2) pitch[i] = freqToMidi(r.freq)
    }
    if (i % 300 === 299) {
      o.onProgress?.(i / nFrames)
      await new Promise((r) => setTimeout(r, 0))
      if (o.signal?.aborted) throw new DOMException('Analysis cancelled', 'AbortError')
    }
  }
  o.onProgress?.(1)

  // 1) Loudness gate relative to the song (quiet tails, breaths, reverb)
  const loud = percentile(Array.from(rms), 95)
  for (let i = 0; i < nFrames; i++) if (rms[i] < loud * 0.06) pitch[i] = NaN

  // 2) Median filter (5 frames); unvoiced unless most neighbours are voiced
  const med = new Float64Array(nFrames).fill(NaN)
  for (let i = 0; i < nFrames; i++) {
    const w: number[] = []
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < nFrames && !Number.isNaN(pitch[k])) w.push(pitch[k])
    if (w.length >= 3 && !Number.isNaN(pitch[i])) med[i] = median(w)
  }

  // 3) Octave-jump repair against the recent voiced context
  const ctx: number[] = []
  for (let i = 0; i < nFrames; i++) {
    let m = med[i]
    if (Number.isNaN(m)) continue
    if (ctx.length >= 5) {
      const ref = median(ctx)
      for (const k of [12, -12]) if (Math.abs(m - k - ref) < 1 && Math.abs(m - ref) > 10) m -= k
    }
    med[i] = m
    ctx.push(m); if (ctx.length > 25) ctx.shift()
  }

  // Re-articulation: loudness dips then recovers (repeated notes of the same pitch, like "C C")
  const onset = new Uint8Array(nFrames)
  for (let i = 4; i < nFrames - 3; i++) {
    const dip = Math.min(rms[i - 4], rms[i - 3], rms[i - 2], rms[i - 1])
    const after = Math.max(rms[i + 1], rms[i + 2], rms[i + 3])
    if (dip < after * 0.35 && rms[i] > dip * 1.5 && rms[i - 1] <= rms[i]) onset[i] = 1
  }

  // 4) Quantise with hysteresis, 5) segment into notes (short unvoiced blips inside a note are bridged)
  const frameT = (i: number) => (i * hop + win / 2) / sr
  const notes: (SongNote & { split?: boolean })[] = []
  let cur: number | null = null, start = 0, lastVoiced = -10, split = false
  const close = (endFrame: number) => { if (cur != null) notes.push({ t: frameT(start), d: frameT(endFrame) - frameT(start), midi: cur, split }) }
  for (let i = 0; i < nFrames; i++) {
    const m = med[i]
    if (Number.isNaN(m)) {
      if (cur != null && i - lastVoiced > 2) { close(lastVoiced + 1); cur = null }
      continue
    }
    if (cur == null) { cur = Math.round(m); start = i; split = onset[i] === 1 || onset[i - 1] === 1 }
    else if (Math.abs(m - cur) > 0.65) { close(i); cur = Math.round(m); start = i; split = false }
    else if (onset[i] && i - start > 4) { close(i); start = i; split = true }
    lastVoiced = i
  }
  if (cur != null) close(lastVoiced + 1)

  // 6) Drop blips, merge same-pitch fragments separated by tiny gaps (unless re-articulated)
  const minNote = o.minNote ?? 0.09
  const out: SongNote[] = []
  for (const n of notes.filter((n) => n.d >= minNote)) {
    const p = out[out.length - 1]
    if (p && p.midi === n.midi && !n.split && n.t - (p.t + p.d) < 0.08) p.d = n.t + n.d - p.t
    else out.push({ t: n.t, d: n.d, midi: n.midi })
  }
  return out
}

/** Decode a file, mix to mono, band-limit to the vocal range and resample to 16 kHz, then extract. */
export async function melodyFromAudioFile(file: File, o: ExtractOptions = {}): Promise<{ notes: SongNote[]; duration: number }> {
  const bytes = await file.arrayBuffer()
  const probe = new OfflineAudioContext(1, 1, 44100)
  const decoded = await probe.decodeAudioData(bytes)
  const SR = 16000
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * SR), SR)
  const src = off.createBufferSource()
  src.buffer = decoded
  const hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90
  const lp = off.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400
  src.connect(hp).connect(lp).connect(off.destination) // channels are down-mixed to mono by the 1-channel context
  src.start()
  const rendered = await off.startRendering()
  const notes = await extractMelody(rendered.getChannelData(0), SR, o)
  return { notes, duration: decoded.duration }
}

/* ------------------------------------------------------------------ MIDI */

export function parseMidi(data: ArrayBuffer): MidiTrack[] {
  const v = new DataView(data)
  let p = 0
  const str = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(v.getUint8(p + i)); return s }
  const vlq = () => { let n = 0, b: number; do { b = v.getUint8(p++); n = (n << 7) | (b & 0x7f) } while (b & 0x80); return n }
  if (str(4) !== 'MThd') throw new Error('Not a MIDI file.')
  p += 8
  const nTracks = v.getUint16(p + 2), division = v.getUint16(p + 4)
  p += 6
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported.')

  interface Raw { tick: number; kind: 'on' | 'off'; key: number; ch: number }
  const tempos: { tick: number; uspq: number }[] = [{ tick: 0, uspq: 500000 }]
  const tracks: { name: string; ev: Raw[] }[] = []
  for (let t = 0; t < nTracks && p < v.byteLength; t++) {
    const id = str(4); const len = v.getUint32(p + 4); p += 8
    const end = p + len
    if (id !== 'MTrk') { p = end; continue }
    let tick = 0, status = 0, name = ''
    const ev: Raw[] = []
    while (p < end) {
      tick += vlq()
      let b = v.getUint8(p)
      if (b & 0x80) { status = b; p++ } else b = status // running status
      const type = status & 0xf0, ch = status & 0x0f
      if (status === 0xff) {
        const meta = v.getUint8(p++); const l = vlq()
        if (meta === 0x51 && l === 3) tempos.push({ tick, uspq: (v.getUint8(p) << 16) | (v.getUint8(p + 1) << 8) | v.getUint8(p + 2) })
        if (meta === 0x03 && !name) name = str(l)
        p += l
      } else if (status === 0xf0 || status === 0xf7) {
        p += vlq()
      } else if (type === 0x90 || type === 0x80) {
        const key = v.getUint8(p), vel = v.getUint8(p + 1); p += 2
        ev.push({ tick, kind: type === 0x90 && vel > 0 ? 'on' : 'off', key, ch })
      } else if (type === 0xc0 || type === 0xd0) p += 1
      else p += 2
    }
    p = end
    tracks.push({ name, ev })
  }

  tempos.sort((a, b) => a.tick - b.tick)
  const toSec = (tick: number) => { // tempo-map aware tick → seconds
    let s = 0, last = 0, uspq = 500000
    for (const tp of tempos) {
      if (tp.tick >= tick) break
      s += ((tp.tick - last) * uspq) / division / 1e6
      last = tp.tick; uspq = tp.uspq
    }
    return s + ((tick - last) * uspq) / division / 1e6
  }

  const out: MidiTrack[] = []
  tracks.forEach((tr, ti) => {
    const open = new Map<string, number>()
    const byCh = new Map<number, SongNote[]>()
    for (const e of tr.ev) {
      const k = e.ch + ':' + e.key
      if (e.kind === 'on') { if (!open.has(k)) open.set(k, e.tick) } else if (open.has(k)) {
        const t0 = toSec(open.get(k)!), t1 = toSec(e.tick)
        open.delete(k)
        if (t1 > t0) { const arr = byCh.get(e.ch) ?? []; arr.push({ t: t0, d: t1 - t0, midi: e.key }); byCh.set(e.ch, arr) }
      }
    }
    for (const [ch, notes] of byCh) {
      if (ch === 9) continue // General MIDI drums
      notes.sort((a, b) => a.t - b.t || b.midi - a.midi)
      out.push({ index: out.length, name: (tr.name || `Track ${ti + 1}`) + (byCh.size > 1 ? ` (channel ${ch + 1})` : ''), notes, channel: ch })
    }
  })
  return out
}

/** One note at a time: at each onset the highest note wins; overlapping notes are cut short. */
export function monophonic(notes: SongNote[]): SongNote[] {
  const sorted = [...notes].sort((a, b) => a.t - b.t || b.midi - a.midi)
  const out: SongNote[] = []
  for (const n of sorted) {
    const p = out[out.length - 1]
    if (p && Math.abs(p.t - n.t) < 0.02) continue // chord: keep the top note
    if (p && p.t + p.d > n.t) p.d = n.t - p.t
    out.push({ ...n })
  }
  return out.filter((n) => n.d > 0.03)
}

/** Best guess at the melody track: many notes, mostly in singing range, little polyphony. */
export function guessMelodyTrack(tracks: MidiTrack[]) {
  let best = 0, bestScore = -Infinity
  tracks.forEach((tr, i) => {
    const mono = monophonic(tr.notes)
    const inRange = mono.filter((n) => n.midi >= 50 && n.midi <= 84).length
    const poly = tr.notes.length / Math.max(1, mono.length)
    const score = inRange - (poly - 1) * mono.length * 0.8
    if (score > bestScore) { bestScore = score; best = i }
  })
  return best
}

/* ------------------------------------------------------------------ demo */

/** Ode to Joy (Beethoven, 1824; public domain), two phrases in C major, 100 bpm. */
export const DEMO: Melody = (() => {
  const q = 0.6
  const E = 64, F = 65, G = 67, D = 62, C = 60
  const phrase = (end: [number, number, number]) => [
    [E, 1], [E, 1], [F, 1], [G, 1], [G, 1], [F, 1], [E, 1], [D, 1], [C, 1], [C, 1], [D, 1], [E, 1],
    [end[0], 1.5], [end[1], 0.5], [end[2], 2],
  ] as [number, number][]
  const seq = [...phrase([E, D, D]), ...phrase([D, C, C])]
  const notes: SongNote[] = []
  let t = 0
  for (const [m, beats] of seq) { notes.push({ t, d: beats * q * 0.92, midi: m }); t += beats * q }
  return { name: 'Ode to Joy (Beethoven, public domain)', source: 'demo', notes, duration: t + 0.6 }
})()
