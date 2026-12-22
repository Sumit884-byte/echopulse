import { Ear, Eye, Sparkles } from 'lucide-react'
import { AuroraText } from '@/components/ui/aurora-text'
import { MagicCard } from '@/components/ui/magic-card'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Label } from '@/components/ui/label'
import { trainer, type Modality } from '@/lib/trainer'
import { useSelect } from '@/lib/useSelect'
import { cn } from '@/lib/utils'

const MODES: { value: Modality; title: string; sub: string; Icon: typeof Ear; key: string }[] = [
  { value: 'ear', title: 'Ear', sub: 'Sound cues and screen reader', Icon: Ear, key: '1' },
  { value: 'eye', title: 'Eye and touch', sub: 'High-contrast visuals and vibration', Icon: Eye, key: '2' },
  { value: 'combined', title: 'Ear and eye', sub: 'Everything on, for beginners', Icon: Sparkles, key: '3' },
]

export function Header() {
  const modality = useSelect(trainer.settings, (s) => s.modality)
  return (
    <header className="flex flex-wrap items-end justify-between gap-6 px-4 pt-6 pb-3 sm:px-8">
      <div>
        <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">
          <span aria-hidden="true">🎙️ </span>
          <AuroraText colors={['#00e5ff', '#ffd60a', '#ff5cf0', '#3dff7a']}>EchoPulse</AuroraText>
        </h1>
        <p className="mt-1 text-muted-foreground">
          One pitch engine, three ways in: <strong className="text-foreground">hear it</strong>,{' '}
          <strong className="text-foreground">see it</strong>, <strong className="text-foreground">feel it</strong>.
        </p>
      </div>

      <div role="group" aria-labelledby="mode-legend">
        <p id="mode-legend" className="mb-2 text-xs font-bold tracking-widest text-muted-foreground uppercase">Feedback mode</p>
        <RadioGroup
          value={modality}
          onValueChange={(v) => trainer.setModality(v as Modality)}
          className="flex flex-wrap gap-3"
          aria-labelledby="mode-legend"
        >
          {MODES.map(({ value, title, sub, Icon, key }) => (
            <MagicCard
              key={value}
              gradientColor="#0b3a44"
              gradientFrom="#00e5ff"
              gradientTo="#ffd60a"
              className={cn('rounded-xl', modality === value && 'ring-2 ring-hit')}
            >
              <Label htmlFor={`mode-${value}`} className="flex min-w-56 cursor-pointer items-center gap-3 px-4 py-3">
                <RadioGroupItem id={`mode-${value}`} value={value} aria-describedby={`mode-${value}-sub`} className="size-5" />
                <Icon aria-hidden="true" className={cn('size-6', modality === value ? 'text-hit' : 'text-muted-foreground')} />
                <span className="flex flex-col leading-tight">
                  <span className="font-bold">{title} <kbd aria-hidden="true" className="ml-1 rounded border px-1 text-[0.65rem] text-muted-foreground">{key}</kbd></span>
                  <span id={`mode-${value}-sub`} className="text-xs font-normal text-muted-foreground">{sub}</span>
                </span>
              </Label>
            </MagicCard>
          ))}
        </RadioGroup>
      </div>
    </header>
  )
}
