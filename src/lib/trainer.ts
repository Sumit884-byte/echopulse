/**
 * Trainer — the single controller behind the UI.
 * ONE PitchEngine emits frames; three modalities consume the same frames:
 *   • Ear:   guidance beeps + reference tone + ARIA live announcements
 *   • Eye:   note / badge / cents meter / oscilloscope / piano / mood / word cues
 *   • Touch: navigator.vibrate pulses (mirrored by an on-screen pulse indicator)
 */
import { PitchEngine, type Frame } from './engine'
import {
  accuracyBand, centsToTarget, clamp, midiToFreq, noteName, spokenName, stabilityScore,
  type Band, type Level, type SmoothingMode,
} from './pitch'
import { Store } from './store'
import { ToneOutput } from './tone'

export const LOW = 36   // C2
export const HIGH = 95  // B6
const HIT_CENTS = 10
const HIT_COUNT_MS = 200
const HOLD_SIGNAL_MS = 1000
const STREAK_BREAK_MS = 700
const STABILITY_WINDOW = 30
const STORAGE_KEY = 'echopulse.v2'

export type Modality = 'ear' | 'eye' | 'combined'
export type AnnounceMode = 'off' | 'changes' | 'periodic'

export interface Settings {
  modality: Modality
  beeps: boolean
  announce: AnnounceMode
  haptics: boolean
  click: boolean
  mood: boolean
  effects: boolean
  large: boolean
  anyOctave: boolean
  clickTarget: boolean
  refSource: 'target' | 'detected'
  a4: number
  smoothing: SmoothingMode
  gate: number
  volume: number
  cueVolume: number
  bpm: number
  lyrics: string
  lyricsMode: 'beat' | 'onset'
  announceWords: boolean
  target: number | null
}

export const PRESETS: Record<Modality, Partial<Settings>> = {
  ear: { beeps: true, announce: 'changes', haptics: false, click: true, large: true },
  eye: { beeps: false, announce: 'off', haptics: true, click: false, large: false },
  combined: { beeps: true, announce: 'off', haptics: true, click: true, large: false },
}
const PRESET_LABEL: Record<Modality, string> = {
  ear: 'Ear mode. Sound cues and spoken pitch announcements on. Vibration off.',
  eye: 'Eye and touch mode. Visual feedback and vibration on. Sound cues off.',
  combined: 'Ear and eye mode. Sound cues, visuals and vibration on.',
}

export interface Summary {
  peak: number | null
  durationMs: number
  hits: number
  bestStreak: number
  bestHoldMs: number
  bestStability: number | null
}

export interface AppState {
  running: boolean
  held: boolean
  calibrating: boolean
  toneOn: boolean
  cuesRunning: boolean
  summary: Summary | null
  error: string | null
}

export type TargetKind = 'none' | 'idle' | 'hit' | 'near' | 'far'
export type HapticKind = 'pulse' | 'hold' | 'beat'

export interface LiveSnap {
  voiced: boolean
  stale: boolean
  noteLabel: string
  freq: number | null
  cents: number | null
  band: Band | null
  needle: { cents: number; level: Level; on: boolean }
  target: { kind: TargetKind; main: string; sub: string }
  db: number | null
  gateDb: number
  confidence: number | null
  energy: number
  energyLabel: string
  stability: number | null
  hits: number
  streak: number
  holdMs: number
  detectedMidi: number | null
  readout: string
  hitSeq: number
  holdSeq: number
  haptic: { seq: number; kind: HapticKind }
  beat: { seq: number; accent: boolean; index: number }
  lyrics: { prev: string; cur: string; next: string; progress: number; seq: number }
}

interface Session {
  runStart: number | null
  activeMs: number
  hits: number
  streak: number
  bestStreak: number
  bestHold: number
  bestStability: number | null
  peak: number | null
  peakCand: number | null
  peakCount: number
  inZoneSince: number | null
  counted: boolean
  holdSignaled: boolean
  lastHoldPulse: number
  offSince: number | null
  holdMs: number
}

const HAPTIC = {
  approach: [18],
  hit: [40],
  hold: [70, 50, 70, 50, 220], // distinct triple buzz: "you hit it and held it"
  holding: [35],
  beat: [30],
  downbeat: [65],
}

const DEFAULTS: Settings = {
  modality: 'combined', beeps: true, announce: 'off', haptics: true, click: true, mood: true, effects: true,
  large: false, anyOctave: true, clickTarget: true, refSource: 'target', a4: 440, smoothing: 'normal',
  gate: -55, volume: 60, cueVolume: 35, bpm: 80, lyrics: 'Do re mi fa sol la ti do', lyricsMode: 'beat',
  announceWords: false, target: 60,
}

export const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

function loadSettings(): Settings {
  let saved: Partial<Settings> = {}
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') } catch { /* ignore */ }
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  return { ...DEFAULTS, effects: !reduced, ...saved }
}

export class Trainer {
  readonly engine = new PitchEngine()
  readonly tone = new ToneOutput()
  readonly settings = new Store<Settings>(loadSettings())
  readonly app = new Store<AppState>({ running: false, held: false, calibrating: false, toneOn: false, cuesRunning: false, summary: null, error: null })
  readonly live: Store<LiveSnap>

  /** Latest raw frame (the oscilloscope reads it directly in its own rAF). */
  frame: Frame | null = null

  private liveRegions: { status?: HTMLElement | null; pitch?: HTMLElement | null; alert?: HTMLElement | null } = {}
  private sess: Session
  private history: number[] = []
  private stability: number | null = null
  private energy = 0
  private lastVoicedAt = 0
  private prevVoiced = false
  private lastOnsetAt = 0
  private lastMidi: number | null = null
  private lastStableMidi: number | null = null
  private ann = { candKey: null as string | null, candSince: 0, lastKey: null as string | null, lastAt: 0 }
  private guideTimer: ReturnType<typeof setTimeout> | null = null
  private guideTick = 0
  private seq = { hit: 0, hold: 0, haptic: 0, hapticKind: 'pulse' as HapticKind, beat: 0, beatAccent: false, beatIndex: -1, lyric: 0 }
  private lyr = { words: [] as string[], idx: -1, countIn: 0, beat: 0, nextAt: 0, timer: null as ReturnType<typeof setTimeout> | null }
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private lastReadoutAt = 0
  private readout = 'No pitch yet.'
  private dirty = true

  constructor() {
    this.sess = this.newSession()
    this.live = new Store<LiveSnap>(this.buildSnap())
    this.engine.on((f) => this.onFrame(f))
    this.applySettingsSideEffects(this.settings.get())
    this.lyr.words = this.parseWords()
    const loop = () => { this.publish(); requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
  }

  attachLiveRegions(r: { status?: HTMLElement | null; pitch?: HTMLElement | null; alert?: HTMLElement | null }) {
    this.liveRegions = r
  }

  /* ======================= Settings ======================= */

  get s() { return this.settings.get() }
  get target() { return this.s.target }

  update(p: Partial<Settings>) {
    const next = { ...this.s, ...p }
    this.settings.set(next)
    this.applySettingsSideEffects(next, p)
    this.dirty = true
    this.save()
  }

  private applySettingsSideEffects(s: Settings, changed?: Partial<Settings>) {
    this.engine.a4 = s.a4
    this.engine.gateDb = s.gate
    if (!changed || 'smoothing' in changed) this.engine.setSmoothing(s.smoothing)
    this.tone.setVolume(s.volume / 100)
    this.tone.cueVolume = s.cueVolume / 100
    document.documentElement.classList.toggle('large', s.large)
    document.documentElement.classList.toggle('no-mood', !s.mood)
    if (changed && ('a4' in changed || 'refSource' in changed) && this.tone.droneOn) this.tone.setDroneFreq(this.refFreq())
    if (changed && 'announce' in changed) this.ann.lastKey = null
    if (changed && 'lyrics' in changed && !this.app.get().cuesRunning) { this.lyr.words = this.parseWords(); this.lyr.idx = -1 }
    if (changed && 'haptics' in changed && s.haptics) this.haptic(HAPTIC.hit, 'pulse')
  }

  private save() {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.s)) } catch { /* private mode */ }
    }, 250)
  }

  setModality(mode: Modality, quiet = false) {
    this.update({ modality: mode, ...PRESETS[mode] })
    this.ann.lastKey = null
    if (!quiet) this.announce(PRESET_LABEL[mode])
  }

  /* ======================= Screen reader ======================= */

  private say(region: 'status' | 'pitch' | 'alert', text: string) {
    const el = this.liveRegions[region]
    if (!el) return
    el.textContent = ''
    // Re-insert on next tick so identical consecutive messages are still announced.
    setTimeout(() => { el.textContent = text }, 40)
  }
  announce(text: string) { this.say('status', text) }

  /* ======================= Haptics ======================= */

  private haptic(pattern: number[], kind: HapticKind) {
    if (!this.s.haptics) return
    if (canVibrate) { try { navigator.vibrate(pattern) } catch { /* ignore */ } }
    this.seq.haptic++
    this.seq.hapticKind = kind
    this.dirty = true
  }

  /** A short pulse at each new melody note in sing-along mode (felt rhythm for deaf singers). */
  notePulse() { this.haptic(HAPTIC.beat, 'beat') }

  /* ======================= Target ======================= */

  setTarget(m: number | null, quiet = false) {
    const t = m == null ? null : clamp(m, LOW, HIGH)
    Object.assign(this.sess, { inZoneSince: null, counted: false, holdSignaled: false, offSince: null, holdMs: 0 })
    this.ann.lastKey = null
    this.update({ target: t })
    if (this.tone.droneOn && this.s.refSource === 'target' && t != null) this.tone.setDroneFreq(midiToFreq(t, this.s.a4))
    if (!quiet) this.announce(t == null ? 'Target cleared. Free singing.' : `Target ${spokenName(t)}. Press P to hear it.`)
  }
  nudgeTarget(step: number) { this.setTarget((this.target ?? 60) + step) }

  playKey(m: number) { this.tone.playNote(midiToFreq(m, this.s.a4), 0.9) }
  playTarget() {
    if (this.target == null) { this.announce('No target selected.'); return }
    this.playKey(this.target)
  }
  targetFromVoice() {
    if (this.lastStableMidi == null) { this.announce('Sing a note first, then press N.'); return }
    this.setTarget(this.lastStableMidi)
  }

  /* ======================= Transport ======================= */

  private newSession(): Session {
    return {
      runStart: this.app?.get().running ? performance.now() : null, activeMs: 0,
      hits: 0, streak: 0, bestStreak: 0, bestHold: 0, bestStability: null,
      peak: null, peakCand: null, peakCount: 0,
      inZoneSince: null, counted: false, holdSignaled: false, lastHoldPulse: 0, offSince: null, holdMs: 0,
    }
  }

  async startMic() {
    if (this.app.get().running) return
    this.tone.ensure() // unlock output audio inside the user gesture
    try {
      await this.engine.start()
    } catch (err) {
      const e = err as DOMException
      const msg = e?.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow it from the address bar, then try again.'
        : e?.name === 'NotFoundError' ? 'No microphone was found.' : e?.message || 'Could not start the microphone.'
      this.app.patch({ error: msg })
      this.say('alert', msg)
      return
    }
    this.app.patch({ running: true, summary: null, error: null })
    this.sess = this.newSession()
    this.history = []; this.stability = null
    this.startGuidance()
    this.dirty = true
    this.announce('Microphone on. Sing when ready.')
  }

  stopMic() {
    if (!this.app.get().running) return
    this.engine.stop()
    const sess = this.sess
    if (sess.runStart != null) { sess.activeMs += performance.now() - sess.runStart; sess.runStart = null }
    if (this.tone.droneOn && this.s.refSource === 'detected') this.stopTone(true)
    this.stopGuidance()
    sess.holdMs = 0
    this.frame = null
    this.energy = 0
    const summary: Summary = {
      peak: sess.peak, durationMs: sess.activeMs, hits: sess.hits, bestStreak: sess.bestStreak,
      bestHoldMs: sess.bestHold, bestStability: sess.bestStability,
    }
    this.app.patch({ running: false, held: false, calibrating: false, summary })
    this.dirty = true
    const secs = Math.round(summary.durationMs / 1000)
    this.announce(`Microphone off. Session summary: ${secs} seconds. ` +
      (summary.peak == null ? 'No notes detected. ' : `Highest note ${spokenName(summary.peak)}. `) +
      `${summary.hits} target hit${summary.hits === 1 ? '' : 's'}, best streak ${summary.bestStreak}, longest hold ${(summary.bestHoldMs / 1000).toFixed(1)} seconds. ` +
      (summary.bestStability == null ? '' : `Best stability ${summary.bestStability} out of 100.`))
  }

  toggleMic = () => (this.app.get().running ? this.stopMic() : this.startMic())

  toggleHold = (quiet = false) => {
    const a = this.app.get()
    if (!a.running && !a.held) { this.announce('Start the microphone first.'); return }
    this.app.patch({ held: !a.held })
    this.dirty = true
    if (!quiet) this.announce(!a.held ? 'Display held. Your session keeps recording. Press H to resume.' : 'Display resumed.')
  }

  restart = () => {
    this.sess = this.newSession()
    this.history = []; this.stability = null; this.lastStableMidi = null
    this.ann = { candKey: null, candSince: 0, lastKey: null, lastAt: 0 }
    this.app.patch({ summary: null, held: false })
    this.dirty = true
    this.announce(this.app.get().running ? 'Session restarted. Keep singing.' : 'Session reset.')
  }

  dismissSummary = () => this.app.patch({ summary: null })

  calibrate = async () => {
    if (this.app.get().calibrating) return
    if (!this.app.get().running) { await this.startMic(); if (!this.app.get().running) return }
    this.app.patch({ calibrating: true })
    const droneWasOn = this.tone.droneOn
    if (droneWasOn) this.tone.stopDrone()
    this.announce('Calibrating. Stay quiet for a moment.')
    await new Promise((r) => setTimeout(r, 900)) // let the spoken prompt finish before sampling
    try {
      const r = await this.engine.calibrate(1500)
      this.update({ gate: r.gateDb })
      this.announce(`Calibration done. Room noise about ${Math.round(r.noiseDb)} decibels. Sensitivity gate set to ${r.gateDb} decibels.`)
    } catch (e) {
      this.announce((e as Error).message)
    }
    this.app.patch({ calibrating: false })
    if (droneWasOn) this.startTone(true)
  }

  /* ---------- Reference tone ---------- */

  private refFreq() {
    const s = this.s
    if (s.refSource === 'target' && s.target != null) return midiToFreq(s.target, s.a4)
    return midiToFreq(this.lastStableMidi ?? s.target ?? 69, s.a4)
  }
  startTone(quiet = false) {
    this.tone.startDrone(this.refFreq())
    this.app.patch({ toneOn: true })
    if (!quiet) {
      this.announce(this.s.refSource === 'target' && this.target != null
        ? `Reference tone on: ${spokenName(this.target)}.`
        : 'Reference tone on. It follows the note you sing.')
    }
  }
  stopTone(quiet = false) {
    this.tone.stopDrone()
    this.app.patch({ toneOn: false })
    if (!quiet) this.announce('Reference tone off.')
  }
  toggleTone = () => (this.tone.droneOn ? this.stopTone() : this.startTone())

  /* ======================= Frame processing ======================= */

  private onFrame(f: Frame) {
    this.frame = f
    this.dirty = true
    const now = f.time
    const sess = this.sess
    const s = this.s

    const e = f.db > f.gateDb ? clamp((f.db - f.gateDb) / 35, 0, 1) : 0
    this.energy += (e - this.energy) * (e > this.energy ? 0.15 : 0.05)

    if (f.voiced && f.midi != null) {
      const m = f.midi
      const leap = this.lastMidi != null && Math.abs(m - this.lastMidi) * 100 > 150
      const gap = now - this.lastVoicedAt > 300

      if ((!this.prevVoiced && now - this.lastVoicedAt > 120) || leap) {
        if (now - this.lastOnsetAt > 220) { this.lastOnsetAt = now; this.onVoiceOnset() }
      }

      // Stability over the last 30 readings of the current sustained note
      if (leap || gap) this.history = []
      this.history.push(m)
      if (this.history.length > STABILITY_WINDOW) this.history.shift()
      if (this.history.length >= 10) {
        const st = stabilityScore(this.history)!
        this.stability = st.score
        if (this.history.length === STABILITY_WINDOW && (sess.bestStability == null || st.score > sess.bestStability)) sess.bestStability = st.score
      }

      // Peak note (must persist 4 frames to ignore glitches)
      const cand = Math.round(m)
      if (cand === sess.peakCand) sess.peakCount++
      else { sess.peakCand = cand; sess.peakCount = 1 }
      if (sess.peakCount >= 4) {
        this.lastStableMidi = cand
        if (sess.peak == null || cand > sess.peak) sess.peak = cand
        if (this.tone.droneOn && s.refSource === 'detected') this.tone.setDroneFreq(midiToFreq(cand, s.a4))
      }
      this.lastVoicedAt = now
      this.lastMidi = m
    }
    this.prevVoiced = f.voiced

    this.practiceLogic(f, now)
    const a = this.app.get()
    if (!a.held && !a.calibrating) this.announcePitch(f, now)
  }

  private practiceLogic(f: Frame, now: number) {
    const sess = this.sess
    const s = this.s
    if (s.target == null) return
    if (f.voiced && f.midi != null) {
      const d = centsToTarget(f.midi, s.target, s.anyOctave)
      if (Math.abs(d) <= HIT_CENTS) {
        sess.offSince = null
        if (sess.inZoneSince == null) { sess.inZoneSince = now; sess.counted = false; sess.holdSignaled = false }
        sess.holdMs = now - sess.inZoneSince
        if (sess.holdMs > sess.bestHold) sess.bestHold = sess.holdMs
        if (!sess.counted && sess.holdMs >= HIT_COUNT_MS) {
          sess.counted = true
          sess.hits++; sess.streak++
          if (sess.streak > sess.bestStreak) sess.bestStreak = sess.streak
          this.seq.hit++
          this.haptic(HAPTIC.hit, 'pulse')
          if (s.announce !== 'off' && !this.app.get().held) {
            this.say('pitch', `Hit! ${spokenName(f.midi)}. Streak ${sess.streak}.`)
            this.ann.lastAt = now; this.ann.lastKey = Math.round(f.midi) + '|hit'
          }
        }
        if (!sess.holdSignaled && sess.holdMs >= HOLD_SIGNAL_MS) {
          sess.holdSignaled = true; sess.lastHoldPulse = now
          this.seq.hold++
          this.haptic(HAPTIC.hold, 'hold')
          if (s.beeps) this.tone.success()
        } else if (sess.holdSignaled && now - sess.lastHoldPulse > 1500) {
          sess.lastHoldPulse = now
          this.haptic(HAPTIC.holding, 'hold')
        }
      } else {
        sess.inZoneSince = null; sess.holdMs = 0
        if (sess.offSince == null) sess.offSince = now
        if (sess.streak && now - sess.offSince > STREAK_BREAK_MS) sess.streak = 0
      }
    } else {
      // Breathing between attempts doesn't break a streak.
      sess.inZoneSince = null; sess.offSince = null; sess.holdMs = 0
    }
  }

  /* ---------- Spoken pitch ---------- */

  private pitchPhrase(f: Frame) {
    const n = f.note!
    const s = this.s
    if (s.target != null) {
      const d = centsToTarget(f.midi!, s.target, s.anyOctave)
      const a = Math.abs(d), dir = d < 0 ? 'higher' : 'lower'
      if (a <= HIT_CENTS) return { key: n.midi + '|hit', text: `${n.spoken}, on target` }
      if (a < 50) return { key: n.midi + '|near' + dir, text: `${n.spoken}, a little ${dir}` }
      const st = Math.round(a / 100)
      return { key: n.midi + '|' + st + dir, text: `${n.spoken}, ${st} semitone${st > 1 ? 's' : ''} ${dir}` }
    }
    const b = accuracyBand(f.cents)
    return {
      key: n.midi + '|' + b.key,
      text: b.key === 'in' ? `${n.spoken}, in tune` : `${n.spoken}, ${b.spoken}, ${Math.round(Math.abs(f.cents))} cents`,
    }
  }

  private announcePitch(f: Frame, now: number) {
    const mode = this.s.announce
    if (mode === 'off' || !f.voiced) return
    const a = this.ann
    const p = this.pitchPhrase(f)
    if (p.key !== a.candKey) { a.candKey = p.key; a.candSince = now; return }
    if (now - a.candSince < 350 || now - a.lastAt < 1100) return // debounce flicker, rate-limit speech
    const changed = p.key !== a.lastKey
    const repeat = mode === 'periodic' && now - a.lastAt > 2000
    if (!changed && !repeat) return
    this.say('pitch', p.text)
    a.lastKey = p.key; a.lastAt = now
  }

  speakReading = () => {
    const f = this.frame
    const parts: string[] = []
    if (!this.app.get().running) parts.push('Microphone is off.')
    else if (f?.voiced) parts.push(this.pitchPhrase(f).text + '.', `${Math.round(f.freq)} hertz.`)
    else parts.push(this.lastStableMidi != null ? `Silent. Last note ${spokenName(this.lastStableMidi)}.` : 'No pitch detected yet.')
    if (this.target != null) parts.push(`Target ${spokenName(this.target)}.`)
    if (this.stability != null) parts.push(`Stability ${this.stability}.`)
    parts.push(`${this.sess.hits} target hit${this.sess.hits === 1 ? '' : 's'}, streak ${this.sess.streak}.`)
    this.announce(parts.join(' '))
  }

  /* ======================= Guidance loop ======================= */

  private startGuidance() { this.stopGuidance(); this.guideLoop() }
  private stopGuidance() { if (this.guideTimer) clearTimeout(this.guideTimer); this.guideTimer = null }

  /** Cue interval shrinks from 1000 ms (far) to ~130 ms (close): the "Geiger counter". */
  private guideLoop = () => {
    let next = 250
    const f = this.frame
    const a = this.app.get()
    const s = this.s
    if (a.running && f?.voiced && f.midi != null && !a.held && !a.calibrating) {
      const hasTarget = s.target != null
      const d = hasTarget ? centsToTarget(f.midi, s.target!, s.anyOctave) : f.cents
      const abs = Math.abs(d)
      const inZone = abs <= (hasTarget ? HIT_CENTS : 5)
      next = inZone ? 140 : 130 + Math.sqrt(Math.min(abs, 600) / 600) * 870
      if (s.beeps) this.tone.cue(inZone ? 'ok' : d < 0 ? 'up' : 'down')
      if (!inZone && ++this.guideTick % 2 === 0) this.haptic(HAPTIC.approach, 'pulse')
    }
    this.guideTimer = setTimeout(this.guideLoop, next)
  }

  /* ======================= Metronome + word cues ======================= */

  private parseWords() { return this.s.lyrics.trim().split(/\s+/).filter(Boolean) }

  private advanceWord() {
    const l = this.lyr
    if (!l.words.length) return
    l.idx++
    this.seq.lyric++
    this.dirty = true
    if (l.idx >= l.words.length) {
      this.stopCues(true)
      this.announce('End of lyrics. Press L to go again.')
      return
    }
    if (this.s.announceWords) this.say('pitch', l.words[l.idx])
  }

  private onBeat() {
    const l = this.lyr
    const accent = l.beat % 4 === 0
    this.seq.beat++
    this.seq.beatAccent = accent
    this.seq.beatIndex = l.beat % 4
    if (this.s.click) this.tone.click(accent)
    this.haptic(accent ? HAPTIC.downbeat : HAPTIC.beat, 'beat')
    if (this.s.lyricsMode === 'beat') {
      if (l.countIn > 0) l.countIn--
      else if (this.app.get().cuesRunning) this.advanceWord()
    }
    l.beat++
    this.dirty = true
  }

  private scheduleBeat = () => {
    if (!this.app.get().cuesRunning) return
    const l = this.lyr
    const now = performance.now()
    const period = 60000 / clamp(this.s.bpm, 40, 200)
    if (now >= l.nextAt - 2) {
      this.onBeat()
      l.nextAt += period
      if (l.nextAt < now) l.nextAt = now + period // recover after a throttled tab
    }
    if (this.app.get().cuesRunning) l.timer = setTimeout(this.scheduleBeat, Math.max(1, l.nextAt - performance.now() - 1))
  }

  startCues() {
    this.tone.ensure()
    const l = this.lyr
    l.words = this.parseWords()
    l.idx = -1
    l.beat = 0
    l.countIn = this.s.lyricsMode === 'beat' ? 4 : 0
    l.nextAt = performance.now() + 50
    this.app.patch({ cuesRunning: true })
    this.dirty = true
    this.scheduleBeat()
    if (this.s.lyricsMode === 'beat') this.announce(`Cues started at ${this.s.bpm} beats per minute. Four-beat count-in, then one word per beat.`)
    else this.announce(this.app.get().running ? 'Cues started. Each new sung note moves to the next word.' : 'Cues started. Start the microphone so your singing can move through the words.')
  }

  stopCues(quiet = false) {
    if (this.lyr.timer) clearTimeout(this.lyr.timer)
    this.seq.beatIndex = -1
    this.app.patch({ cuesRunning: false })
    this.dirty = true
    if (!quiet) this.announce('Cues stopped.')
  }
  toggleCues = () => (this.app.get().cuesRunning ? this.stopCues() : this.startCues())

  resetCues = () => {
    this.lyr.words = this.parseWords(); this.lyr.idx = -1; this.lyr.countIn = 0
    this.dirty = true
    this.announce('Back to the first word.')
  }

  private onVoiceOnset() {
    if (this.app.get().cuesRunning && this.s.lyricsMode === 'onset') this.advanceWord()
  }

  /* ======================= Snapshot for React ======================= */

  private publish() {
    const a = this.app.get()
    if (a.held || !this.dirty) return
    this.dirty = false
    this.live.set(this.buildSnap())
    if (this.s.mood) {
      const root = document.documentElement.style
      root.setProperty('--mood-h', String(Math.round(220 + 140 * this.energy))) // blue → violet → red
      root.setProperty('--mood-e', this.energy.toFixed(2))
    }
  }

  private buildSnap(): LiveSnap {
    const f = this.frame
    const s = this.s
    const running = this.app?.get().running ?? false
    const now = performance.now()
    const prev = this.live?.get()
    const voiced = !!(running && f?.voiced && f.midi != null)
    const stale = !voiced && now - this.lastVoicedAt > 400

    let target: LiveSnap['target']
    if (s.target == null) target = { kind: 'none', main: 'No target selected', sub: 'Pick a note on the piano below, or sing freely' }
    else if (!voiced) target = { kind: 'idle', main: `🎯 Target ${noteName(s.target)}`, sub: running ? "Sing when you're ready. P plays the note." : 'Press Space to start the microphone' }
    else {
      const d = centsToTarget(f!.midi!, s.target, s.anyOctave), abs = Math.abs(d), up = d < 0
      const tName = noteName(s.target)
      if (abs <= HIT_CENTS) target = { kind: 'hit', main: '🎯 HIT!', sub: `${tName} · holding ${(this.sess.holdMs / 1000).toFixed(1)} s` }
      else {
        const st = Math.round(abs / 100)
        target = {
          kind: abs < 50 ? 'near' : 'far',
          main: (up ? '↑ ' : '↓ ') + (abs < 50 ? `A little ${up ? 'higher' : 'lower'}` : `Sing ${up ? 'higher' : 'lower'}`),
          sub: abs < 50 ? `${Math.round(abs)} ¢ ${up ? 'below' : 'above'} ${tName}` : `About ${st} semitone${st > 1 ? 's' : ''} ${up ? 'below' : 'above'} ${tName}`,
        }
      }
    }

    let needle = prev?.needle ?? { cents: 0, level: 'good' as Level, on: false }
    if (voiced) {
      const c = s.target != null ? centsToTarget(f!.midi!, s.target, s.anyOctave) : f!.cents
      needle = { cents: c, level: Math.abs(c) <= HIT_CENTS ? 'good' : Math.abs(c) <= 20 ? 'warn' : 'bad', on: true }
    } else if (stale || !running) needle = { ...needle, on: false }

    if (now - this.lastReadoutAt > 500) {
      this.lastReadoutAt = now
      this.readout = !running ? 'Microphone off.' : voiced ? this.pitchPhrase(f!).text : 'Silent.'
    }

    const l = this.lyr
    const cuesRunning = this.app?.get().cuesRunning ?? false
    let lyrics: LiveSnap['lyrics']
    if (l.idx < 0) {
      lyrics = {
        prev: '',
        cur: cuesRunning && s.lyricsMode === 'beat' && l.countIn < 4 ? String(l.countIn + 1) : l.words.length ? 'Ready' : 'Add some words',
        next: l.words[0] ?? '', progress: 0, seq: this.seq.lyric,
      }
    } else {
      lyrics = {
        prev: l.words[l.idx - 1] ?? '', cur: l.words[l.idx] ?? '✓ Done', next: l.words.slice(l.idx + 1, l.idx + 4).join('  '),
        progress: l.words.length ? Math.min(1, (l.idx + 1) / l.words.length) : 0, seq: this.seq.lyric,
      }
    }

    const keepNote = !running ? false : !stale
    return {
      voiced,
      stale: !running || stale,
      noteLabel: voiced ? f!.note!.label : keepNote && prev ? prev.noteLabel : (running && this.lastStableMidi != null ? noteName(this.lastStableMidi) : '—'),
      freq: voiced ? f!.freq : keepNote ? prev?.freq ?? null : null,
      cents: voiced ? f!.cents : keepNote ? prev?.cents ?? null : null,
      band: voiced ? accuracyBand(f!.cents) : keepNote ? prev?.band ?? null : null,
      needle,
      target,
      db: running && f ? f.db : null,
      gateDb: s.gate,
      confidence: running && f && f.db >= f.gateDb ? f.confidence : null,
      energy: running ? this.energy : 0,
      energyLabel: !running ? '—' : this.energy < 0.05 ? 'Quiet' : this.energy < 0.4 ? 'Mellow' : this.energy < 0.75 ? 'Warm' : 'High',
      stability: this.stability,
      hits: this.sess.hits,
      streak: this.sess.streak,
      holdMs: this.sess.holdMs,
      detectedMidi: voiced ? f!.note!.midi : null,
      readout: this.readout,
      hitSeq: this.seq.hit,
      holdSeq: this.seq.hold,
      haptic: { seq: this.seq.haptic, kind: this.seq.hapticKind },
      beat: { seq: this.seq.beat, accent: this.seq.beatAccent, index: cuesRunning ? this.seq.beatIndex : -1 },
      lyrics,
    }
  }
}

export const trainer = new Trainer()
