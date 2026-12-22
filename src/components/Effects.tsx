import { useEffect, useRef } from 'react'
import { Particles } from '@/components/ui/particles'
import { Confetti, type ConfettiRef } from '@/components/ui/confetti'
import { trainer } from '@/lib/trainer'
import { useSelect } from '@/lib/useSelect'

/** Decorative Magic UI layers. Hidden from assistive tech; switchable in settings and off under reduced motion. */
export function Effects() {
  const effects = useSelect(trainer.settings, (s) => s.effects)
  const holdSeq = useSelect(trainer.live, (l) => l.holdSeq)
  const confetti = useRef<ConfettiRef>(null)

  useEffect(() => {
    if (!holdSeq || !effects) return
    void confetti.current?.fire({ particleCount: 90, spread: 75, origin: { x: 0.3, y: 0.35 }, colors: ['#00e5ff', '#3dff7a', '#ffd60a', '#ff5cf0'], disableForReducedMotion: true })
  }, [holdSeq, effects])

  return (
    <>
      <div className="mood-layer" aria-hidden="true" />
      {effects && <Particles aria-hidden="true" className="pointer-events-none fixed inset-0 -z-1" quantity={70} ease={70} size={0.6} color="#b8c7ff" refresh={false} />}
      <Confetti ref={confetti} manualstart aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 size-full" />
    </>
  )
}
