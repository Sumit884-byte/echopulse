import { Play, Square, SkipBack } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { BlurFade } from '@/components/ui/blur-fade'
import { trainer } from '@/lib/trainer'
import { useStore } from '@/lib/store'
import { useSelect } from '@/lib/useSelect'
import { clamp } from '@/lib/pitch'
import { cn } from '@/lib/utils'

function Stage() {
  const lyrics = useSelect(trainer.live, (l) => l.lyrics)
  const beatIndex = useSelect(trainer.live, (l) => l.beat.index)
  return (
    <div aria-hidden="true" className="flex min-h-64 flex-col items-center justify-center rounded-2xl border-2 border-border bg-black px-5 py-4 text-center">
      <div className="mb-3 flex gap-2.5">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn('size-4 rounded-full border-2 border-border', beatIndex === i && (i === 0 ? 'border-bad bg-bad' : 'border-warn bg-warn'))} />
        ))}
      </div>
      <div className="min-h-8 text-xl text-muted-foreground">{lyrics.prev || '\u00a0'}</div>
      <BlurFade key={lyrics.seq + lyrics.cur} duration={0.25} offset={8}>
        <div className="my-1 text-[clamp(2.5rem,6vw,4.5rem)] leading-tight font-black text-warn">{lyrics.cur}</div>
      </BlurFade>
      <div className="min-h-8 text-xl text-muted-foreground">{lyrics.next || '\u00a0'}</div>
      <div className="mt-4 h-2 w-full overflow-hidden rounded bg-secondary">
        <div className="h-full bg-hit transition-[width] duration-200" style={{ width: `${lyrics.progress * 100}%` }} />
      </div>
    </div>
  )
}

export function CuesPanel() {
  const s = useStore(trainer.settings)
  const running = useSelect(trainer.app, (a) => a.cuesRunning)
  return (
    <Card role="region" aria-labelledby="cues-heading" className="border-2 bg-card/95">
      <CardHeader><CardTitle><h2 id="cues-heading" className="text-xl font-bold">Beat and word cues</h2></CardTitle></CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div className="grid content-start gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="lyrics" className="font-semibold">Lyrics or syllables (separate words with spaces)</Label>
            <Textarea id="lyrics" rows={3} spellCheck={false} value={s.lyrics} onChange={(e) => trainer.update({ lyrics: e.target.value })} className="border-2 text-base" />
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="bpm" className="font-semibold">Tempo (BPM)</Label>
              <Input id="bpm" type="number" min={40} max={200} defaultValue={s.bpm} key={s.bpm} className="h-11 w-28 border-2 text-base"
                onBlur={(e) => trainer.update({ bpm: clamp(Number(e.target.value) || 80, 40, 200) })}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lyrics-mode" className="font-semibold">Advance words</Label>
              <Select value={s.lyricsMode} onValueChange={(v) => trainer.update({ lyricsMode: v as 'beat' | 'onset' })}>
                <SelectTrigger id="lyrics-mode" className="h-11! w-52 border-2 text-base"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="beat">On each beat</SelectItem>
                  <SelectItem value="onset">On each sung note</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button size="touch" variant={running ? 'destructive' : 'default'} aria-pressed={running} aria-keyshortcuts="L" onClick={trainer.toggleCues}>
              {running ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />} {running ? 'Stop cues' : 'Start cues'} <Kbd aria-hidden="true">L</Kbd>
            </Button>
            <Button size="touch" variant="secondary" className="border-2" onClick={trainer.resetCues}>
              <SkipBack aria-hidden="true" /> Back to first word
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="announce-words" checked={s.announceWords} onCheckedChange={(v) => trainer.update({ announceWords: v })} />
            <Label htmlFor="announce-words">Announce each word to the screen reader</Label>
          </div>
        </div>
        <Stage />
      </CardContent>
    </Card>
  )
}
