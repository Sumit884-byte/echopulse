import { Minus, Play, Plus, Crosshair } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HIGH, LOW, trainer } from '@/lib/trainer'
import { useStore } from '@/lib/store'
import { noteName, SPOKEN_NAMES } from '@/lib/pitch'
import { Piano } from './Piano'

const OPTIONS = Array.from({ length: HIGH - LOW + 1 }, (_, i) => {
  const m = LOW + i, n = noteName(m)
  return { m, text: (n.includes('♯') ? `${n} (${SPOKEN_NAMES[m % 12]})` : n) + (m === 60 ? ', middle C' : '') }
})

export function TargetPanel() {
  const s = useStore(trainer.settings)
  return (
    <Card role="region" aria-labelledby="target-heading" className="border-2 bg-card/95">
      <CardHeader><CardTitle><h2 id="target-heading" className="text-xl font-bold">Target note</h2></CardTitle></CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="target-select" className="font-semibold">Target</Label>
            <Select value={s.target == null ? 'none' : String(s.target)} onValueChange={(v) => trainer.setTarget(v === 'none' ? null : Number(v))}>
              <SelectTrigger id="target-select" className="h-11! w-56 border-2 text-base"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-80">
                <SelectItem value="none">None (free singing)</SelectItem>
                {OPTIONS.map((o) => <SelectItem key={o.m} value={String(o.m)}>{o.text}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button variant="secondary" size="touch-sm" className="border-2" aria-keyshortcuts="[" aria-label="Target down one semitone" onClick={() => trainer.nudgeTarget(-1)}>
            <Minus aria-hidden="true" /> <span aria-hidden="true">semitone</span> <Kbd aria-hidden="true">[</Kbd>
          </Button>
          <Button variant="secondary" size="touch-sm" className="border-2" aria-keyshortcuts="]" aria-label="Target up one semitone" onClick={() => trainer.nudgeTarget(1)}>
            <Plus aria-hidden="true" /> <span aria-hidden="true">semitone</span> <Kbd aria-hidden="true">]</Kbd>
          </Button>
          <Button variant="secondary" size="touch-sm" className="border-2" aria-keyshortcuts="P" onClick={() => trainer.playTarget()}>
            <Play aria-hidden="true" /> Play target <Kbd aria-hidden="true">P</Kbd>
          </Button>
          <Button variant="secondary" size="touch-sm" className="border-2" aria-keyshortcuts="N" onClick={() => trainer.targetFromVoice()}>
            <Crosshair aria-hidden="true" /> Use note I'm singing <Kbd aria-hidden="true">N</Kbd>
          </Button>
        </div>
        <div className="mt-4 flex flex-wrap gap-6">
          <div className="flex items-center gap-2">
            <Switch id="any-octave" checked={s.anyOctave} onCheckedChange={(v) => trainer.update({ anyOctave: v })} />
            <Label htmlFor="any-octave">Accept any octave</Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="click-target" checked={s.clickTarget} onCheckedChange={(v) => trainer.update({ clickTarget: v })} />
            <Label htmlFor="click-target">Clicking a key sets the target</Label>
          </div>
        </div>
        <p id="piano-help" className="mt-4 text-sm text-muted-foreground">
          Piano, C2 to B6. Tab to it, then use the left and right arrow keys for semitones and up and down for octaves. Enter or Space plays the key.
        </p>
        <Piano />
      </CardContent>
    </Card>
  )
}
