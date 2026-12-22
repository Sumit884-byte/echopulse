/**
 * Sing-along player. While a song plays, the trainer's target follows the melody note sounding now,
 * so every existing feedback channel (beeps, speech, vibration, badges, piano, hits and streaks) guides
 * the singer note by note. It also scores each melody note from the live pitch frames.
 */
import { Store } from './store'
import { trainer } from './trainer'
import type { Frame } from './engine'
import { centsToTarget, midiToFreq, spokenName } from './pitch'
import {
  DEMO, guessMelodyTrack, melodyFromAudioFile, monophonic, nextNote, noteAt, indexAt, parseMidi,
  type Melody, type MidiTrack, type SongNote,
} from './song'

export interface SongResult { hit: number; total: number; pct: number; avgCents: number | null }
export type NoteMark = 'hit' | 'miss' | null

export interface SongState {
  melody: Melody | null
  tracks: { index: number; name: string; count: number }[]
  trackIndex: number
  loading: string | null
  progress: number
  error: string | null
  playing: boolean
  countIn: number
  time: number
  rate: number
  transpose: number
  guide: boolean
  speakNotes: boolean
  songVolume: number
  hit: number
  judged: number
  avgCents: number | null
  result: SongResult | null
}

const LAG = 0.1          // s: singers land a little after the note starts
const TOLERANCE = 50     // cents: within a quarter-tone counts as on the note
const COUNT_IN = 4
const BEAT = 0.6

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

class SongPlayer {
  readonly state = new Store<SongState>({
    melody: null, tracks: [], trackIndex: 0, loading: null, progress: 0, error: null,
    playing: false, countIn: 0, time: 0, rate: 1, transpose: 0, guide: true, speakNotes: false, songVolume: 80,
    hit: 0, judged: 0, avgCents: null, result: null,
  })
  /** Recent sung pitch for the lane: [songTime, midi]. */
  trail: [number, number][] = []
  /** Per-note outcome, aligned with melody.notes. */
  marks: NoteMark[] = []

  private audio: HTMLAudioElement | null = null
  private audioUrl: string | null = null
  private midiTracks: MidiTrack[] = []
  private stats: { frames: number; good: number }[] = []
  private judgedUpTo = 0
  private centsSum = 0
  private centsN = 0
  private clock = { songT: 0, perf: 0 }
  private lastIdx = -2
  private lastTarget: number | null | undefined = undefined
  private prevTarget: number | null = null
  private countTimer: ReturnType<typeof setTimeout> | null = null
  private abort: AbortController | null = null
  private lastPublish = 0

  constructor() {
    trainer.engine.on((f) => this.onFrame(f))
    const loop = () => { this.tick(); requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
  }

  get s() { return this.state.get() }
  get notes(): SongNote[] { return this.s.melody?.notes ?? [] }

  /** Current song position in seconds (negative during a count-in). */
  time() {
    const s = this.s
    if (!s.playing || s.countIn > 0) return this.clock.songT
    if (this.audio && s.melody?.source === 'audio') return this.audio.currentTime
    return this.clock.songT + ((performance.now() - this.clock.perf) / 1000) * s.rate
  }

  /* ---------------------------------------------------------------- loading */

  async loadFile(file: File) {
    this.stop(true)
    this.abort?.abort()
    const isMidi = /\.midi?$/i.test(file.name) || file.type === 'audio/midi' || file.type === 'audio/x-midi'
    this.state.patch({ loading: isMidi ? 'Reading MIDI file…' : 'Finding the melody…', progress: 0, error: null, result: null })
    trainer.announce(isMidi ? 'Reading MIDI file.' : 'Finding the melody. This can take a few seconds.')
    try {
      if (isMidi) {
        const tracks = parseMidi(await file.arrayBuffer()).filter((t) => t.notes.length >= 4)
        if (!tracks.length) throw new Error('No melody notes found in this MIDI file.')
        this.midiTracks = tracks
        const best = guessMelodyTrack(tracks)
        this.state.patch({ tracks: tracks.map((t) => ({ index: t.index, name: t.name, count: t.notes.length })) })
        this.useTrack(best, file.name.replace(/\.[^.]+$/, ''), true)
        this.state.patch({ loading: null })
      } else {
        this.abort = new AbortController()
        const { notes, duration } = await melodyFromAudioFile(file, {
          onProgress: (p) => this.state.patch({ progress: p }), signal: this.abort.signal,
        })
        if (notes.length < 4) throw new Error('No clear melody found. A solo vocal or single-instrument track, or a MIDI file, works best.')
        if (this.audioUrl) URL.revokeObjectURL(this.audioUrl)
        this.audioUrl = URL.createObjectURL(file)
        this.audio = new Audio(this.audioUrl)
        this.audio.preservesPitch = true
        this.audio.volume = this.s.songVolume / 100
        this.audio.onended = () => this.finish()
        this.midiTracks = []
        this.setMelody({ name: file.name.replace(/\.[^.]+$/, ''), source: 'audio', notes, duration }, [])
        this.state.patch({ loading: null })
      }
    } catch (e) {
      const err = e as Error
      if (err.name === 'AbortError') return
      const msg = err.name === 'EncodingError' || /decode/i.test(err.message)
        ? "Couldn't read that file. Try MP3, WAV, OGG, M4A or a MIDI file."
        : err.message
      this.state.patch({ loading: null, error: msg })
      trainer.announce(msg)
    }
  }

  loadDemo() {
    this.stop(true)
    this.dropAudio()
    this.midiTracks = []
    this.setMelody(DEMO, [])
  }

  useTrack(i: number, name = this.s.melody?.name ?? 'MIDI song', quiet = false) {
    const tr = this.midiTracks[i]
    if (!tr) return
    this.stop(true)
    this.dropAudio()
    const notes = monophonic(tr.notes)
    const duration = notes.length ? notes[notes.length - 1].t + notes[notes.length - 1].d + 0.5 : 0
    this.setMelody({ name, source: 'midi', notes, duration }, this.s.tracks, i, quiet)
    if (!quiet) trainer.announce(`Using ${tr.name}, ${notes.length} notes.`)
  }

  private setMelody(m: Melody, tracks: SongState['tracks'], trackIndex = 0, quiet = false) {
    this.state.patch({ melody: m, tracks, trackIndex, time: 0, result: null, error: null })
    this.clock = { songT: 0, perf: 0 }
    this.resetScore()
    if (!quiet || m.source !== 'midi') trainer.announce(`${m.name} loaded: ${m.notes.length} notes, ${fmt(m.duration)}. Press G to sing along.`)
  }

  private dropAudio() {
    if (this.audio) { this.audio.pause(); this.audio = null }
    if (this.audioUrl) { URL.revokeObjectURL(this.audioUrl); this.audioUrl = null }
  }

  private resetScore() {
    this.marks = this.notes.map(() => null)
    this.stats = this.notes.map(() => ({ frames: 0, good: 0 }))
    this.judgedUpTo = 0; this.centsSum = 0; this.centsN = 0
    this.trail = []
    this.lastIdx = -2
    this.state.patch({ hit: 0, judged: 0, avgCents: null })
  }

  /* ---------------------------------------------------------------- transport */

  async play() {
    const s = this.s
    if (!s.melody || s.playing) return
    trainer.tone.ensure()
    if (!trainer.app.get().running) { await trainer.startMic(); if (!trainer.app.get().running) return }
    if (this.time() >= s.melody.duration - 0.05) this.restart(true)
    if (this.lastTarget === undefined) this.prevTarget = trainer.target
    this.state.patch({ playing: true, countIn: COUNT_IN, result: null })
    trainer.announce('Get ready.')
    const beat = (n: number) => {
      trainer.tone.click(n === COUNT_IN)
      trainer.notePulse()
      this.state.patch({ countIn: n })
      this.countTimer = setTimeout(() => (n > 1 ? beat(n - 1) : this.startClock()), (BEAT / this.s.rate) * 1000)
    }
    beat(COUNT_IN)
  }

  private startClock() {
    this.countTimer = null
    this.clock.perf = performance.now()
    if (this.audio && this.s.melody?.source === 'audio') {
      this.audio.currentTime = this.clock.songT
      this.audio.playbackRate = this.s.rate
      void this.audio.play()
    }
    this.state.patch({ countIn: 0 })
  }

  pause(quiet = false) {
    const s = this.s
    if (!s.playing) return
    const t = this.time()
    if (this.countTimer) { clearTimeout(this.countTimer); this.countTimer = null }
    this.audio?.pause()
    this.clock.songT = Math.max(0, t)
    this.state.patch({ playing: false, countIn: 0, time: this.clock.songT })
    if (!quiet) trainer.announce(`Paused at ${fmt(this.clock.songT)}. Press G to continue.`)
  }

  toggle = () => (this.s.playing ? this.pause() : void this.play())

  restart(quiet = false) {
    const wasPlaying = this.s.playing
    this.pause(true)
    this.clock.songT = 0
    if (this.audio) this.audio.currentTime = 0
    this.resetScore()
    this.state.patch({ time: 0, result: null })
    if (!quiet) trainer.announce('Back to the start.')
    if (wasPlaying && !quiet) void this.play()
  }

  /** Stop and give the trainer back the target it had before the song. */
  stop(quiet = false) {
    this.pause(true)
    if (this.lastTarget !== undefined) {
      trainer.setTarget(this.prevTarget, true)
      this.lastTarget = undefined
    }
    if (!quiet) trainer.announce('Song stopped.')
  }

  setRate(r: number) {
    const t = this.time()
    this.clock = { songT: t, perf: performance.now() }
    if (this.audio) this.audio.playbackRate = r
    this.state.patch({ rate: r })
  }
  setTranspose(n: number) {
    this.state.patch({ transpose: Math.max(-12, Math.min(12, n)) })
    this.lastIdx = -2 // re-apply the target
  }
  setSongVolume(v: number) {
    if (this.audio) this.audio.volume = v / 100
    this.state.patch({ songVolume: v })
  }
  setGuide(v: boolean) { this.state.patch({ guide: v }) }
  setSpeakNotes(v: boolean) { this.state.patch({ speakNotes: v }) }

  private finish() {
    if (!this.s.melody) return
    this.judge(Infinity)
    this.pause(true)
    this.clock.songT = this.s.melody.duration
    const { hit, judged } = this.s
    const pct = judged ? Math.round((hit / judged) * 100) : 0
    const avgCents = this.centsN ? Math.round(this.centsSum / this.centsN) : null
    this.state.patch({ result: { hit, total: judged, pct, avgCents }, time: this.clock.songT })
    this.stop(true)
    trainer.announce(`Song finished. You matched ${hit} of ${judged} notes, ${pct} percent.` +
      (avgCents == null ? '' : ` Average distance from the melody ${avgCents} cents.`))
  }

  /* ---------------------------------------------------------------- per frame */

  private tick() {
    const s = this.s
    if (!s.playing || !s.melody) return
    const now = performance.now()
    if (s.countIn > 0) return
    const t = this.time()
    if (t >= s.melody.duration) { this.finish(); return }

    // Target follows the melody
    const notes = s.melody.notes
    const i = indexAt(notes, t)
    const cur = noteAt(notes, t)
    const idx = cur ? i : -1
    if (idx !== this.lastIdx) {
      this.lastIdx = idx
      const tgt = cur ? cur.midi + s.transpose : null
      if (tgt !== this.lastTarget) { trainer.setTarget(tgt, true); this.lastTarget = tgt }
      if (cur) {
        if (s.guide) trainer.tone.playNote(midiToFreq(cur.midi + s.transpose, trainer.s.a4), Math.min(1.6, Math.max(0.15, cur.d / s.rate)))
        trainer.notePulse()
        if (s.speakNotes) trainer.announce(spokenName(cur.midi + s.transpose))
      }
    }
    this.judge(t - LAG)
    if (now - this.lastPublish > 100) { this.lastPublish = now; this.state.patch({ time: t }) }
  }

  private judge(upTo: number) {
    const notes = this.notes
    let changed = false
    while (this.judgedUpTo < notes.length && notes[this.judgedUpTo].t + notes[this.judgedUpTo].d < upTo) {
      const st = this.stats[this.judgedUpTo]
      this.marks[this.judgedUpTo] = st.frames >= 2 && st.good / st.frames >= 0.5 ? 'hit' : 'miss'
      this.judgedUpTo++
      changed = true
    }
    if (changed) {
      const judged = this.judgedUpTo
      const hit = this.marks.slice(0, judged).filter((m) => m === 'hit').length
      this.state.patch({ hit, judged, avgCents: this.centsN ? Math.round(this.centsSum / this.centsN) : null })
    }
  }

  private onFrame(f: Frame) {
    const s = this.s
    if (!s.playing || s.countIn > 0 || !s.melody) return
    const t = this.time()
    const notes = s.melody.notes
    const primary = noteAt(notes, t - LAG)
    if (f.voiced && f.midi != null) {
      this.trail.push([t, f.midi])
      while (this.trail.length && this.trail[0][0] < t - 8) this.trail.shift()
    }
    if (!primary) return
    const pi = notes.indexOf(primary)
    const st = this.stats[pi]
    st.frames++
    if (!f.voiced || f.midi == null) return
    // Accept the note sounding now or within the reaction window (early or late entries)
    let best = Infinity
    for (let k = Math.max(0, indexAt(notes, t - 0.3)); k < notes.length && notes[k].t <= t + 0.05; k++) {
      const n = notes[k]
      if (n.t + n.d < t - 0.3) continue
      best = Math.min(best, Math.abs(centsToTarget(f.midi, n.midi + s.transpose, trainer.s.anyOctave)))
    }
    if (best <= TOLERANCE) st.good++
    if (Number.isFinite(best)) { this.centsSum += best; this.centsN++ }
  }

  /** Text for the "now / next" readout. */
  describeNow(t = this.time()) {
    const s = this.s
    const cur = noteAt(this.notes, t), nxt = nextNote(this.notes, t)
    const name = (n: SongNote | null) => (n ? spokenName(n.midi + s.transpose) : null)
    return { now: name(cur), next: name(nxt), nextIn: nxt ? Math.max(0, (nxt.t - t) / s.rate) : null }
  }
}

export const song = new SongPlayer()
export { fmt as formatTime }
