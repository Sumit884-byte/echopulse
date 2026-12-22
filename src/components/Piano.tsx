import { useMemo, useState } from 'react'
import { HIGH, LOW, trainer } from '@/lib/trainer'
import { useSelect } from '@/lib/useSelect'
import { noteName, spokenName, clamp } from '@/lib/pitch'
import { cn } from '@/lib/utils'

const WHITE = [0, 2, 4, 5, 7, 9, 11]

export function Piano() {
  const target = useSelect(trainer.settings, (s) => s.target)
  const clickTarget = useSelect(trainer.settings, (s) => s.clickTarget)
  const detected = useSelect(trainer.live, (l) => l.detectedMidi)
  const [roving, setRoving] = useState<number>(target ?? 60)
  const [playing, setPlaying] = useState<number | null>(null)

  const layout = useMemo(() => {
    const whites = []
    for (let m = LOW; m <= HIGH; m++) if (WHITE.includes(m % 12)) whites.push(m)
    const ww = 100 / whites.length, bw = ww * 0.62
    let wi = 0
    const keys: { m: number; white: boolean; left: number; width: number }[] = []
    for (let m = LOW; m <= HIGH; m++) {
      const white = WHITE.includes(m % 12)
      if (white) { keys.push({ m, white, left: wi * ww, width: ww }); wi++ }
      else keys.push({ m, white, left: wi * ww - bw / 2, width: bw })
    }
    return keys
  }, [])

  const focusKey = (m: number) => {
    const k = clamp(m, LOW, HIGH)
    setRoving(k)
    const el = document.getElementById(`key-${k}`)
    el?.focus()
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowDown: -12, ArrowUp: 12 } as Record<string, number>)[e.key]
    if (step) { e.preventDefault(); focusKey(roving + step) }
    else if (e.key === 'Home') { e.preventDefault(); focusKey(LOW) }
    else if (e.key === 'End') { e.preventDefault(); focusKey(HIGH) }
  }

  const press = (m: number) => {
    setRoving(m)
    trainer.playKey(m)
    setPlaying(m)
    setTimeout(() => setPlaying((p) => (p === m ? null : p)), 450)
    if (clickTarget) trainer.setTarget(m)
  }

  return (
    <div className="mt-3 overflow-x-auto pb-2">
      <div role="group" aria-label="Piano keyboard" aria-describedby="piano-help" onKeyDown={onKeyDown}
        className="relative h-48 min-w-[980px] select-none">
        {layout.map(({ m, white, left, width }) => {
          const isTarget = m === target, isDet = m === detected
          return (
            <button
              key={m}
              id={`key-${m}`}
              type="button"
              tabIndex={m === roving ? 0 : -1}
              aria-label={`${spokenName(m)}${m === 60 ? ', middle C' : ''}${isTarget ? ', target' : ''}`}
              onClick={() => press(m)}
              style={{ left: `${left}%`, width: `${width}%` }}
              className={cn(
                'absolute top-0 flex flex-col items-center justify-end rounded-b-lg border border-black pb-1.5 text-[0.72rem] font-bold focus-visible:z-40 focus-visible:outline-offset-[-4px]',
                white ? 'z-10 h-full bg-zinc-100 text-zinc-900 hover:bg-zinc-300' : 'z-20 h-[60%] bg-zinc-900 text-white hover:bg-zinc-700',
                isDet && 'bg-warn! text-black',
                playing === m && 'bg-hit! text-black',
                isTarget && 'z-30 shadow-[inset_0_0_0_4px_var(--color-hit)]',
              )}
            >
              <span aria-hidden="true" className="text-lg leading-none">{isTarget ? '🎯' : ''}</span>
              <span aria-hidden="true">{m % 12 === 0 ? noteName(m) : ''}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
