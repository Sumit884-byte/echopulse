import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { canVibrate, trainer, type AnnounceMode, type Settings } from '@/lib/trainer'
import { useStore } from '@/lib/store'
import { clamp, type SmoothingMode } from '@/lib/pitch'

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid content-start gap-4 rounded-xl border-2 border-border p-4">
      <legend className="px-1.5 font-bold">{title}</legend>
      {children}
    </fieldset>
  )
}

function Toggle({ id, k, label, hint }: { id: string; k: keyof Settings; label: string; hint?: string }) {
  const s = useStore(trainer.settings)
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={s[k] as boolean} onCheckedChange={(v) => trainer.update({ [k]: v } as Partial<Settings>)} aria-describedby={hint ? `${id}-hint` : undefined} className="mt-0.5" />
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint && <span id={`${id}-hint`} className="text-sm text-muted-foreground">{hint}</span>}
      </div>
    </div>
  )
}

export function SettingsPanel() {
  const s = useStore(trainer.settings)
  return (
    <Card role="region" aria-labelledby="settings-heading" className="border-2 bg-card/95">
      <CardHeader><CardTitle><h2 id="settings-heading" className="text-xl font-bold">Engine and feedback settings</h2></CardTitle></CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Group title="Pitch engine">
          <div className="grid gap-2">
            <Label htmlFor="a4" className="font-semibold">A4 tuning (Hz)</Label>
            <div className="flex items-center gap-3">
              <Slider min={400} max={480} step={1} value={[s.a4]} onValueChange={([v]) => trainer.update({ a4: v })}
                thumbLabel="A4 tuning" thumbValueText={`${s.a4} hertz`} />
              <Input id="a4" type="number" min={400} max={480} key={s.a4} defaultValue={s.a4} className="h-11 w-24 border-2 text-base"
                onBlur={(e) => trainer.update({ a4: clamp(Math.round(Number(e.target.value) || 440), 400, 480) })}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            </div>
          </div>
          <div role="group" aria-labelledby="smoothing-label" className="grid gap-2">
            <span id="smoothing-label" className="text-sm font-semibold">Smoothing</span>
            <RadioGroup value={s.smoothing} onValueChange={(v) => trainer.update({ smoothing: v as SmoothingMode })} aria-labelledby="smoothing-label" className="flex flex-wrap gap-4">
              {([['fast', 'Fast', 'raw'], ['normal', 'Normal', '3 frames'], ['smooth', 'Smooth', '8 frames']] as const).map(([v, l, h]) => (
                <div key={v} className="flex items-center gap-2">
                  <RadioGroupItem id={`sm-${v}`} value={v} className="size-5" />
                  <Label htmlFor={`sm-${v}`}>{l} <span className="text-muted-foreground">({h})</span></Label>
                </div>
              ))}
            </RadioGroup>
          </div>
          <div className="grid gap-2">
            <div className="flex justify-between">
              <span className="text-sm font-semibold" id="gate-label">Sensitivity: noise gate</span>
              <output className="font-bold tabular-nums">−{Math.abs(s.gate)} dB</output>
            </div>
            <Slider min={-90} max={-20} step={1} value={[s.gate]} onValueChange={([v]) => trainer.update({ gate: v })}
              thumbLabel="Sensitivity: noise gate" thumbValueText={`${s.gate} decibels`} thumbDescribedBy="gate-help" />
            <p id="gate-help" className="text-sm text-muted-foreground">
              Sounds quieter than this are ignored. Move it left to pick up softer singing, or right in a noisy room. Calibrate noise (C) sets it for you.
            </p>
          </div>
        </Group>

        <Group title="Feedback channels">
          <Toggle id="opt-beeps" k="beeps" label="Audio guidance beeps" hint="They speed up as you get closer." />
          <div className="grid gap-1.5">
            <Label htmlFor="opt-announce" className="font-semibold">Screen reader pitch announcements</Label>
            <Select value={s.announce} onValueChange={(v) => trainer.update({ announce: v as AnnounceMode })}>
              <SelectTrigger id="opt-announce" className="h-11! w-full border-2 text-base"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="off">Off</SelectItem>
                <SelectItem value="changes">When note or tuning changes</SelectItem>
                <SelectItem value="periodic">Changes, plus a repeat every 2 seconds</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Toggle id="opt-haptics" k="haptics" label="Vibration" hint={canVibrate ? undefined : "This device can't vibrate, so an on-screen pulse is shown instead."} />
          <Toggle id="opt-click" k="click" label="Metronome click" />
          <Toggle id="opt-mood" k="mood" label="Mood colours follow loudness" />
          <Toggle id="opt-effects" k="effects" label="Celebration effects" hint="Confetti when you hold a note, and floating particles." />
          <Toggle id="opt-large" k="large" label="Extra-large text" />
        </Group>

        <Group title="Reference tone">
          <RadioGroup value={s.refSource} onValueChange={(v) => trainer.update({ refSource: v as Settings['refSource'] })} aria-label="Reference tone source" className="grid gap-3">
            <div className="flex items-center gap-2"><RadioGroupItem id="ref-target" value="target" className="size-5" /><Label htmlFor="ref-target">Play the target note</Label></div>
            <div className="flex items-center gap-2"><RadioGroupItem id="ref-detected" value="detected" className="size-5" /><Label htmlFor="ref-detected">Follow the note I'm singing</Label></div>
          </RadioGroup>
          <div className="grid gap-2">
            <span className="text-sm font-semibold">Output volume</span>
            <Slider min={0} max={100} step={1} value={[s.volume]} onValueChange={([v]) => trainer.update({ volume: v })} thumbLabel="Output volume" thumbValueText={`${s.volume} percent`} />
          </div>
          <div className="grid gap-2">
            <span className="text-sm font-semibold">Cue beep volume</span>
            <Slider min={0} max={100} step={1} value={[s.cueVolume]} onValueChange={([v]) => trainer.update({ cueVolume: v })} thumbLabel="Cue beep volume" thumbValueText={`${s.cueVolume} percent`} />
          </div>
        </Group>
      </CardContent>
    </Card>
  )
}
