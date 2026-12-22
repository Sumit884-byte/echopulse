import { useLayoutEffect, useRef } from 'react'
import { Gauge, Mic, MicOff, Pause, Play, RotateCcw, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { ShimmerButton } from '@/components/ui/shimmer-button'
import { PulsatingButton } from '@/components/ui/pulsating-button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { trainer } from '@/lib/trainer'
import { useStore } from '@/lib/store'

function MicButton({ running }: { running: boolean }) {
  // Two different Magic UI buttons swap in and out; keep keyboard focus on whichever is shown.
  const ref = useRef<HTMLButtonElement>(null)
  const hadFocus = useRef(false)
  useLayoutEffect(() => { if (hadFocus.current) { ref.current?.focus(); hadFocus.current = false } }, [running])
  const onClick = () => { hadFocus.current = document.activeElement === ref.current; void trainer.toggleMic() }
  const common = { ref, onClick, 'aria-keyshortcuts': 'Space M', className: 'h-12 gap-2 px-6 text-base font-extrabold' } as const

  return running ? (
    <PulsatingButton {...common} pulseColor="#ff5c5c" className={common.className + ' rounded-xl bg-bad text-black'}>
      <MicOff aria-hidden="true" className="size-5" /> Stop microphone <Kbd aria-hidden="true" className="bg-black/20 text-black">Space</Kbd>
    </PulsatingButton>
  ) : (
    <ShimmerButton {...common} shimmerColor="#ffd60a" background="rgb(14,18,25)" borderRadius="14px" className={common.className + ' border-2 border-warn'}>
      <Mic aria-hidden="true" className="size-5 text-warn" /> Start microphone <Kbd aria-hidden="true" className="ml-1">Space</Kbd>
    </ShimmerButton>
  )
}

function Tool({ k, tip, children, ...props }: React.ComponentProps<typeof Button> & { k: string; tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="secondary" size="touch" aria-keyshortcuts={k} className="border-2 aria-pressed:border-hit aria-pressed:bg-hit/15" {...props}>
          {children} <Kbd aria-hidden="true">{k}</Kbd>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}

export function Transport() {
  const app = useStore(trainer.app)
  return (
    <div className="px-4 sm:px-8">
      <div role="toolbar" aria-label="Session controls" className="flex flex-wrap items-center gap-3">
        <MicButton running={app.running} />
        <Tool k="H" tip="Freeze the readout; the session keeps recording" aria-pressed={app.held} disabled={!app.running} onClick={() => trainer.toggleHold()}>
          {app.held ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />} {app.held ? 'Resume display' : 'Hold display'}
        </Tool>
        <Tool k="R" tip="Clear hits, streak and stats" onClick={trainer.restart}>
          <RotateCcw aria-hidden="true" /> Restart session
        </Tool>
        <Tool k="T" tip="Sustained sine tone at the target (or your note)" aria-pressed={app.toneOn} onClick={trainer.toggleTone}>
          <Volume2 aria-hidden="true" /> Reference tone
        </Tool>
        <Tool k="C" tip="Stay quiet for 1.5 s to set the noise gate" onClick={trainer.calibrate} disabled={app.calibrating}>
          <Gauge aria-hidden="true" /> {app.calibrating ? 'Calibrating…' : 'Calibrate noise'}
        </Tool>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        <span aria-hidden="true">🎧 </span>Wear headphones: otherwise the microphone hears the reference tone and cue beeps instead of your voice.
      </p>
    </div>
  )
}
