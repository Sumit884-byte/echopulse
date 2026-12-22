import { useEffect, useRef, useState } from 'react'
import { Vibrate } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardAction } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Progress } from '@/components/ui/progress'
import { BorderBeam } from '@/components/ui/border-beam'
import { Ripple } from '@/components/ui/ripple'
import { Ticker as NumberTicker } from './Ticker'
import { AnimatedCircularProgressBar } from '@/components/ui/animated-circular-progress-bar'
import { trainer, type LiveSnap } from '@/lib/trainer'
import { useStore } from '@/lib/store'
import { clamp } from '@/lib/pitch'
import { cn } from '@/lib/utils'

const LEVEL_BG = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' } as const

/* ---------- Oscilloscope: reads the raw frame directly in its own rAF ---------- */
function Scope() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!
    const ctx = c.getContext('2d')!
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const dpr = window.devicePixelRatio || 1
      const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr)
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
      if (trainer.app.get().held) return
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = '#2c3646'; ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke()
      const f = trainer.frame
      if (!f) return
      const buf = f.waveform, n = 1024
      let start = 0 // trigger on rising zero crossing so periodic waves stand still
      for (let i = 1; i < buf.length - n; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { start = i; break }
      let peak = 0.02
      for (let i = start; i < start + n; i++) peak = Math.max(peak, Math.abs(buf[i]))
      const gain = (h * 0.42) / peak
      ctx.strokeStyle = f.voiced ? '#ffd60a' : '#6b7686'
      ctx.lineWidth = Math.max(2, w / 400)
      ctx.beginPath()
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w, y = h / 2 - buf[start + i] * gain
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y)
      }
      ctx.stroke()
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} aria-hidden="true" className="block h-44 w-full rounded-xl border-2 border-border bg-black" />
}

/* ---------- Flash indicators mirroring vibration + beat ---------- */
function useFlash(seq: number, ms: number) {
  const [on, setOn] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setOn(true)
    const t = setTimeout(() => setOn(false), ms)
    return () => clearTimeout(t)
  }, [seq, ms])
  return on
}

function Indicators({ live }: { live: LiveSnap }) {
  const strong = live.haptic.kind === 'hold'
  const haptic = useFlash(live.haptic.seq, strong ? 500 : 110)
  const beat = useFlash(live.beat.seq, 110)
  return (
    <>
      <div aria-hidden="true" className={cn('absolute top-3 left-3 size-4 rounded-full border-2 border-border bg-black',
        beat && (live.beat.accent ? 'border-bad bg-bad' : 'border-warn bg-warn'))} />
      <div aria-hidden="true" className={cn('absolute top-2 right-2 flex items-center gap-1 rounded-full border-2 bg-black px-2 py-0.5 text-xs font-bold transition-opacity',
        haptic ? (strong ? 'border-good text-good opacity-100' : 'border-hit text-hit opacity-100') : 'border-border opacity-40')}>
        <Vibrate className="size-3.5" /> {haptic && strong ? 'HELD ✓' : live.haptic.kind === 'beat' && haptic ? 'beat' : 'pulse'}
      </div>
    </>
  )
}

function Meter({ label, value, text, className, marker }: { label: string; value: number; text: string; className: string; marker?: number }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-3" aria-hidden="true">
      <span className="font-semibold text-muted-foreground">{label}</span>
      <div className="relative">
        <Progress value={value} className={cn('h-3 border-2 border-border bg-black', className)} />
        {marker != null && <div className="absolute -top-1 -bottom-1 w-[3px] bg-white shadow-[0_0_0_1px_#000]" style={{ left: `${marker}%` }} title="Noise gate" />}
      </div>
      <span className="text-right text-sm font-bold tabular-nums">{text}</span>
    </div>
  )
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border-2 border-border bg-black px-3 py-2">
      <dt className="text-sm font-semibold text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-extrabold tabular-nums">{children}</dd>
    </div>
  )
}

export function LivePanel() {
  const live = useStore(trainer.live)
  const app = useStore(trainer.app)
  const hasTarget = useStore(trainer.settings).target != null
  const [pop, setPop] = useState(0)
  useEffect(() => { if (live.hitSeq) setPop((p) => p + 1) }, [live.hitSeq])

  const isHit = live.target.kind === 'hit'
  const pill = app.calibrating ? 'Calibrating…' : app.held ? 'Display held' : app.running ? 'Listening' : 'Mic off'
  const stab = live.stability
  const stabColor = stab == null ? '#6b7686' : stab >= 80 ? '#3dff7a' : stab >= 50 ? '#ffd60a' : '#ff5c5c'

  return (
    <Card role="region" className="relative overflow-hidden border-2 bg-card/95" aria-labelledby="live-heading">
      {app.running && !app.held && (
        <BorderBeam size={120} duration={isHit ? 3 : 8} borderWidth={isHit ? 3 : 2}
          colorFrom={isHit ? '#00e5ff' : '#ffd60a'} colorTo={isHit ? '#3dff7a' : '#ff5cf0'} />
      )}
      <CardHeader>
        <CardTitle><h2 id="live-heading" tabIndex={-1} className="text-xl font-bold">Live pitch</h2></CardTitle>
        <CardAction>
          <Badge variant="outline" className={cn('h-8 border-2 px-3 text-sm font-bold',
            app.calibrating ? 'border-hit text-hit' : app.held ? 'border-warn text-warn' : app.running ? 'border-bad text-bad' : '')}>
            {pill}
          </Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        {/* ---- Readout ---- */}
        <div>
          <div className="relative flex flex-wrap items-end gap-5">
            {isHit && <div className="pointer-events-none absolute -top-16 -left-24 size-80" aria-hidden="true"><Ripple mainCircleSize={110} numCircles={5} /></div>}
            <div aria-hidden="true" className={cn('relative min-w-[2.2ch] text-[clamp(5rem,13vw,9.5rem)] leading-[.9] font-black tracking-tighter tabular-nums',
              live.stale && 'opacity-35', app.held && 'text-warn')}>
              {live.noteLabel}
            </div>
            <div aria-hidden="true" className="relative flex flex-col pb-2 text-2xl font-bold text-muted-foreground tabular-nums">
              <span>{live.freq != null ? `${live.freq.toFixed(1)} Hz` : '— Hz'}</span>
              <span>{live.cents != null ? `${live.cents >= 0 ? '+' : '−'}${Math.abs(live.cents).toFixed(0)} ¢` : '±0 ¢'}</span>
            </div>
          </div>

          <div aria-hidden="true" className={cn('mt-4 mb-3 inline-block rounded-xl border-[3px] px-4 py-2 text-[clamp(1.3rem,2.6vw,1.8rem)] font-black tracking-wide',
            live.band ? `${LEVEL_BG[live.band.level]} border-transparent text-black` : 'border-border text-muted-foreground')}>
            {live.band ? live.band.text : app.calibrating ? 'Calibrating… stay quiet' : app.running ? 'Listening…' : 'Sing a note'}
          </div>

          {/* Text equivalent of the visual readout, readable on demand (not live) */}
          <p className="sr-only">{live.readout}</p>

          {/* Cents meter */}
          <div aria-hidden="true" className="my-3">
            <div className="relative h-14 overflow-hidden rounded-xl border-2 border-border bg-black">
              <div className="absolute inset-y-0 left-[40%] w-[20%] border-x-2 border-good bg-good/25" />
              {[0, 25, 50, 75, 100].map((p) => <div key={p} className={cn('absolute inset-y-0 w-px', p === 50 ? 'w-0.5 bg-good' : 'bg-border')} style={{ left: `${p}%` }} />)}
              <div className={cn('absolute inset-y-1 -ml-1 w-2 rounded shadow-[0_0_0_2px_#000,0_0_16px_rgba(255,255,255,.6)] transition-[left] duration-75 ease-linear',
                live.needle.on ? LEVEL_BG[live.needle.level] : 'bg-white opacity-25')}
                style={{ left: `${clamp(live.needle.cents, -50, 50) + 50}%` }} />
            </div>
            <div className="mt-1 flex justify-between text-sm text-muted-foreground">
              <span>−50 ¢ flat</span><span>±10 ¢ {hasTarget ? 'of target' : 'of nearest note'}</span><span>+50 ¢ sharp</span>
            </div>
          </div>

          {/* Target status */}
          <div key={pop} aria-hidden="true" className={cn('flex min-h-20 flex-col justify-center rounded-xl border-[3px] px-4 py-3',
            isHit ? 'animate-pop border-hit bg-hit/15' : 'border-dashed border-border')}>
            <span className={cn('text-2xl font-extrabold', isHit && 'text-3xl text-hit', live.target.kind === 'near' && 'text-warn', live.target.kind === 'far' && 'text-bad')}>
              {live.target.main}
            </span>
            <span className="text-muted-foreground">{live.target.sub}</span>
          </div>
        </div>

        {/* ---- Side ---- */}
        <div className="flex flex-col gap-4">
          <div className="relative">
            <Scope />
            <Indicators live={live} />
          </div>

          <div className="grid gap-2">
            <Meter label="Level" value={live.db == null ? 0 : clamp((live.db + 90) / 90, 0, 1) * 100}
              text={live.db == null ? '— dB' : `${Math.round(live.db)} dB`}
              className="[&_[data-slot=progress-indicator]]:bg-linear-to-r [&_[data-slot=progress-indicator]]:from-good [&_[data-slot=progress-indicator]]:via-warn [&_[data-slot=progress-indicator]]:to-bad"
              marker={clamp((live.gateDb + 90) / 90, 0, 1) * 100} />
            <Meter label="Confidence" value={(live.confidence ?? 0) * 100}
              text={live.confidence == null ? '—' : `${Math.round(live.confidence * 100)}%`}
              className="[&_[data-slot=progress-indicator]]:bg-hit" />
            <Meter label="Energy" value={live.energy * 100} text={live.energyLabel}
              className="[&_[data-slot=progress-indicator]]:bg-linear-to-r [&_[data-slot=progress-indicator]]:from-blue-500 [&_[data-slot=progress-indicator]]:via-fuchsia-500 [&_[data-slot=progress-indicator]]:to-red-500" />
          </div>

          <div className="flex items-center gap-4">
            <div className="flex flex-col items-center" aria-hidden="true">
              <AnimatedCircularProgressBar value={stab ?? 0} gaugePrimaryColor={stabColor} gaugeSecondaryColor="rgba(255,255,255,.12)" className="size-28 text-2xl font-black" />
              <span className="mt-1 text-sm font-semibold text-muted-foreground">Stability</span>
            </div>
            <dl className="grid flex-1 grid-cols-3 gap-2">
              <div className="sr-only"><dt>Stability</dt><dd>{stab == null ? 'not enough data' : `${stab} out of 100`}</dd></div>
              <Stat label="Hits"><NumberTicker value={live.hits} className="text-foreground" /></Stat>
              <Stat label="Streak"><NumberTicker value={live.streak} className="text-foreground" /></Stat>
              <Stat label="Hold">{(live.holdMs / 1000).toFixed(1)}<span className="text-base"> s</span></Stat>
            </dl>
          </div>

          <Button variant="outline" size="touch-sm" className="self-start border-2" aria-keyshortcuts="S" onClick={trainer.speakReading}>
            Speak current reading <Kbd aria-hidden="true">S</Kbd>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
