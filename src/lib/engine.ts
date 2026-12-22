/**
 * PitchEngine: microphone → AnalyserNode → YIN → smoothing → frames.
 * Own AudioContext, input only (never routed to speakers).
 */
import { PitchSmoother, clamp, describe, freqToMidi, midiToFreq, percentile, yin, type NoteInfo, type SmoothingMode } from './pitch'

const FRAME_MS = 30   // ~33 fps; setInterval keeps running with the screen dimmed
const BUFFER = 2048   // ≈43 ms @48k → periods down to ~47 Hz (below C2)

export interface Frame {
  time: number
  db: number
  waveform: Float32Array
  voiced: boolean
  confidence: number
  freq: number
  midi: number | null
  note: NoteInfo | null
  cents: number
  gateDb: number
  calibrating: boolean
}

type Listener = (f: Frame) => void

export class PitchEngine {
  a4 = 440
  gateDb = -55
  running = false
  private smoother = new PitchSmoother('normal')
  private listeners = new Set<Listener>()
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private analyser: AnalyserNode | null = null
  private buf = new Float32Array(BUFFER)
  private timer: ReturnType<typeof setInterval> | null = null
  private calib: { samples: number[]; end: number; resolve: (r: { noiseDb: number; gateDb: number }) => void; reject: (e: Error) => void } | null = null

  on(fn: Listener) { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  setSmoothing(mode: SmoothingMode) { this.smoother.setMode(mode) }

  async start() {
    if (this.running) return
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot access a microphone. Use a recent browser over https or localhost.')
    }
    // Raw signal: browser voice processing distorts pitch and pumps levels.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    })
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    if (this.ctx.state === 'suspended') await this.ctx.resume()
    const source = this.ctx.createMediaStreamSource(this.stream)
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = BUFFER
    this.analyser.smoothingTimeConstant = 0
    source.connect(this.analyser)
    this.smoother.reset()
    this.running = true
    this.timer = setInterval(() => this.tick(), FRAME_MS)
  }

  stop() {
    if (!this.running) return
    this.running = false
    if (this.timer) clearInterval(this.timer)
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.ctx = null; this.stream = null; this.analyser = null
    if (this.calib) { this.calib.reject(new Error('Microphone stopped during calibration.')); this.calib = null }
  }

  /** Sample `ms` of room noise; gate = 90th-percentile level + 6 dB. */
  calibrate(ms = 1500) {
    if (!this.running) return Promise.reject(new Error('Start the microphone first.'))
    return new Promise<{ noiseDb: number; gateDb: number }>((resolve, reject) => {
      this.calib = { samples: [], end: performance.now() + ms, resolve, reject }
    })
  }

  private tick() {
    const an = this.analyser
    if (!an || !this.ctx) return
    const buf = this.buf
    an.getFloatTimeDomainData(buf)
    let sq = 0
    for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i]
    const rms = Math.sqrt(sq / buf.length)
    const db = rms > 0 ? Math.max(-120, 20 * Math.log10(rms)) : -120
    const now = performance.now()

    if (this.calib) {
      const c = this.calib
      c.samples.push(db)
      if (now >= c.end) {
        this.calib = null
        const noiseDb = percentile(c.samples, 90)
        this.gateDb = clamp(Math.round(noiseDb + 6), -100, -10)
        c.resolve({ noiseDb, gateDb: this.gateDb })
      }
    }

    const frame: Frame = {
      time: now, db, waveform: buf, voiced: false, confidence: 0, freq: -1, midi: null,
      note: null, cents: 0, gateDb: this.gateDb, calibrating: !!this.calib,
    }

    if (db >= this.gateDb && !this.calib) {
      const r = yin(buf, this.ctx.sampleRate, { threshold: 0.15 })
      frame.confidence = r.confidence
      if (r.freq > 0) {
        const smoothed = this.smoother.push(freqToMidi(r.freq, this.a4))
        frame.voiced = true
        frame.midi = smoothed
        frame.freq = midiToFreq(smoothed, this.a4)
        frame.note = describe(smoothed)
        frame.cents = frame.note.cents
      } else this.smoother.reset()
    } else this.smoother.reset()

    this.listeners.forEach((fn) => { try { fn(frame) } catch (e) { console.error(e) } })
  }
}
