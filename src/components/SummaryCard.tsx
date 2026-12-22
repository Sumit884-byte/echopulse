import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ShineBorder } from '@/components/ui/shine-border'
import { BlurFade } from '@/components/ui/blur-fade'
import { Ticker as NumberTicker } from './Ticker'
import { trainer, type Summary } from '@/lib/trainer'
import { noteName } from '@/lib/pitch'

const fmt = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

export function SummaryCard({ summary }: { summary: Summary }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [summary])

  const items: { label: string; value: React.ReactNode }[] = [
    { label: 'Peak note', value: summary.peak == null ? '—' : noteName(summary.peak) },
    { label: 'Duration', value: fmt(summary.durationMs) },
    { label: 'Target hits', value: <NumberTicker value={summary.hits} className="text-hit" /> },
    { label: 'Best streak', value: <NumberTicker value={summary.bestStreak} className="text-hit" /> },
    { label: 'Longest hold', value: `${(summary.bestHoldMs / 1000).toFixed(1)} s` },
    { label: 'Best stability', value: summary.bestStability == null ? '—' : <><NumberTicker value={summary.bestStability} className="text-hit" /><span className="text-lg"> / 100</span></> },
  ]

  return (
    <BlurFade>
      <Card role="region" aria-labelledby="summary-heading" className="relative overflow-hidden border-2 border-hit/40">
        <ShineBorder borderWidth={3} shineColor={['#00e5ff', '#3dff7a', '#ffd60a']} />
        <CardHeader>
          <CardTitle><h2 id="summary-heading" ref={heading} tabIndex={-1} className="text-xl font-bold">Session summary</h2></CardTitle>
          <CardAction>
            <Button variant="outline" size="touch-sm" className="border-2" onClick={() => { trainer.dismissSummary(); document.querySelector<HTMLElement>('[aria-keyshortcuts="Space M"]')?.focus() }}>
              <X aria-hidden="true" /> Dismiss
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {items.map((it, i) => (
              <BlurFade key={it.label} delay={0.05 * i}>
                <div className="rounded-xl border-2 border-border bg-black px-4 py-3">
                  <dt className="text-sm font-semibold text-muted-foreground">{it.label}</dt>
                  <dd className="text-3xl font-black text-hit tabular-nums">{it.value}</dd>
                </div>
              </BlurFade>
            ))}
          </dl>
        </CardContent>
      </Card>
    </BlurFade>
  )
}
