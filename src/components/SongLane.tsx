import { useEffect, useRef } from 'react'
import { song } from '@/lib/songPlayer'
import { melodyRange } from '@/lib/song'
import { noteName } from '@/lib/pitch'
import { trainer } from '@/lib/trainer'

const PAST = 3, FUTURE = 5 // seconds of song shown either side of "now"

/** Scrolling melody lane: melody notes as bars, your pitch as a line, "now" fixed at 35% across.
 *  Decorative (aria-hidden): the same information is in the text readout and the live feedback. */
export function SongLane() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const cv = ref.current!
    const ctx = cv.getContext('2d')!
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const dpr = window.devicePixelRatio || 1
      const w = cv.clientWidth, h = cv.clientHeight
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const st = song.state.get()
      const notes = st.melody?.notes ?? []
      const r = melodyRange(notes)
      if (!r) return
      const tr = st.transpose
      const lo = r.lo + tr - 3, hi = r.hi + tr + 3
      const t = song.time()
      const span = (PAST + FUTURE) * Math.max(0.5, st.rate)
      const nowX = w * (PAST / (PAST + FUTURE))
      const x = (s: number) => nowX + ((s - t) / span) * w
      const row = h / (hi - lo + 1)
      const y = (m: number) => h - (m - lo + 0.5) * row

      // semitone grid, C rows labelled
      ctx.font = '600 11px Geist Variable, system-ui, sans-serif'
      for (let m = Math.ceil(lo); m <= hi; m++) {
        const isC = m % 12 === 0
        ctx.fillStyle = isC ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.035)'
        ctx.fillRect(0, y(m) - 0.5, w, 1)
        if (isC) { ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillText(noteName(m), 6, y(m) - 3) }
      }

      // melody notes
      const marks = song.marks
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i]
        const x0 = x(n.t), x1 = x(n.t + n.d)
        if (x1 < 0 || x0 > w) continue
        const sounding = t >= n.t && t < n.t + n.d
        const m = marks[i]
        ctx.fillStyle = sounding ? '#00e5ff' : m === 'hit' ? 'rgba(61,255,122,0.85)' : m === 'miss' ? 'rgba(255,92,92,0.55)' : 'rgba(255,255,255,0.32)'
        const yy = y(n.midi + tr) - row * 0.38
        ctx.beginPath()
        ctx.roundRect(x0, yy, Math.max(3, x1 - x0 - 2), row * 0.76, Math.min(6, row * 0.38))
        ctx.fill()
        if (sounding || (n.t > t && n.t - t < 2.5)) {
          ctx.fillStyle = sounding ? '#00262b' : 'rgba(255,255,255,0.8)'
          if (x1 - x0 > 28 && row > 11) ctx.fillText(noteName(n.midi + tr), x0 + 5, yy + row * 0.76 - 4)
        }
      }

      // your pitch, folded to the melody's octave when "any octave" is on
      const anyOct = trainer.s.anyOctave
      ctx.strokeStyle = '#ffd60a'
      ctx.lineWidth = 3
      ctx.lineJoin = 'round'
      ctx.beginPath()
      let prev: [number, number] | null = null
      for (const [ts, mRaw] of song.trail) {
        let m = mRaw
        if (anyOct) {
          const ref = notes.find((n) => ts >= n.t - 0.3 && ts < n.t + n.d + 0.3)
          if (ref) m += 12 * Math.round((ref.midi + tr - m) / 12)
        }
        const px = x(ts), py = y(m)
        if (prev && (ts - prev[0] > 0.12 || Math.abs(m - prev[1]) > 2.5)) ctx.moveTo(px, py)
        else if (!prev) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
        prev = [ts, m]
      }
      ctx.stroke()

      // now line
      ctx.fillStyle = 'rgba(255,214,10,0.9)'
      ctx.fillRect(nowX - 1, 0, 2, h)

      if (st.countIn > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)'
        ctx.fillRect(0, 0, w, h)
        ctx.fillStyle = '#ffd60a'
        ctx.font = '800 64px Geist Variable, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(String(st.countIn), w / 2, h / 2 + 22)
        ctx.textAlign = 'start'
      }
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [])

  return <canvas ref={ref} aria-hidden="true" className="h-56 w-full rounded-xl border-2 border-border bg-black/60" />
}
