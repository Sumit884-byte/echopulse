import { useId, useRef } from 'react'
import { FileAudio, Headphones, Minus, Pause, Play, Plus, RotateCcw, Square, Music } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Kbd } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useStore } from '@/lib/store'
import { song, formatTime } from '@/lib/songPlayer'
import { melodyRange } from '@/lib/song'
import { SongLane } from './SongLane'

const SOURCE_LABEL = { audio: 'Audio · melody detected', midi: 'MIDI · exact notes', demo: 'Demo · public domain' } as const

export function SongPanel() {
  const s = useStore(song.state)
  const file = useRef<HTMLInputElement>(null)
  const helpId = useId()
  const m = s.melody
  const range = m ? melodyRange(m.notes) : null
  const now = m ? song.describeNow(s.time) : null
  const pct = s.judged ? Math.round((s.hit / s.judged) * 100) : null

  return (
    <Card role="region" aria-labelledby="song-heading" className="border-2 bg-card/95">
      <CardHeader>
        <CardTitle><h2 id="song-heading" className="text-xl font-bold">Sing along with a song</h2></CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <p id={helpId} className="text-muted-foreground">
          Load a song you're allowed to use, such as a royalty-free, Creative Commons or public-domain track. While it plays, the target follows the melody, so every
          kind of feedback guides you note by note. MIDI files give exact notes. With audio, EchoPulse finds the melody itself: a solo voice or single
          instrument works best, and a full band mix may follow the bass or another instrument instead.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <input ref={file} id="song-file" type="file" accept="audio/*,.mid,.midi" className="sr-only" aria-describedby={helpId}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void song.loadFile(f); e.target.value = '' }} />
          <Button size="touch" className="border-2" onClick={() => file.current?.click()}>
            <FileAudio aria-hidden="true" /> Choose a song file
          </Button>
          <Button variant="secondary" size="touch" className="border-2" onClick={() => song.loadDemo()}>
            <Music aria-hidden="true" /> Try the demo: Ode to Joy
          </Button>
          <span className="text-sm text-muted-foreground">MP3, WAV, OGG, M4A or MIDI. The file stays on your device.</span>
        </div>

        {s.loading && (
          <div className="grid gap-2" role="status">
            <span className="font-semibold">{s.loading}</span>
            <Progress value={s.progress * 100} aria-label="Melody analysis progress" />
          </div>
        )}
        {s.error && <p className="rounded-xl border-2 border-bad bg-bad/10 px-4 py-3 font-semibold text-bad">{s.error}</p>}

        {m && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-lg font-bold">{m.name}</span>
              <Badge variant="secondary" className="border-2">{SOURCE_LABEL[m.source]}</Badge>
              <span className="text-muted-foreground">{m.notes.length} notes · {formatTime(m.duration)}{range ? ` · range ${range.label}` : ''}</span>
            </div>

            {s.tracks.length > 1 && (
              <div className="grid max-w-md gap-1.5">
                <Label htmlFor="song-track" className="font-semibold">Melody track</Label>
                <Select value={String(s.trackIndex)} onValueChange={(v) => song.useTrack(Number(v))}>
                  <SelectTrigger id="song-track" className="h-11! w-full border-2 text-base"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {s.tracks.map((t) => <SelectItem key={t.index} value={String(t.index)}>{t.name} ({t.count} notes)</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button size="touch" className="min-w-36 border-2" aria-keyshortcuts="G" onClick={song.toggle}>
                {s.playing ? <><Pause aria-hidden="true" /> Pause</> : <><Play aria-hidden="true" /> Sing along</>} <Kbd aria-hidden="true">G</Kbd>
              </Button>
              <Button variant="secondary" size="touch" className="border-2" onClick={() => song.restart()}>
                <RotateCcw aria-hidden="true" /> From the start
              </Button>
              <Button variant="secondary" size="touch" className="border-2" onClick={() => song.stop()} disabled={!s.playing && s.time === 0}>
                <Square aria-hidden="true" /> Stop
              </Button>
              <span className="font-mono text-lg tabular-nums" aria-label={`Position ${formatTime(Math.max(0, s.time))} of ${formatTime(m.duration)}`}>
                {formatTime(Math.max(0, s.time))} / {formatTime(m.duration)}
              </span>
            </div>

            <SongLane />

            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl border-2 border-border p-3">
                <div className="text-xs font-bold tracking-widest text-muted-foreground uppercase">Now</div>
                <div className="text-2xl font-extrabold text-hit">{now?.now ?? 'Rest'}</div>
              </div>
              <div className="rounded-xl border-2 border-border p-3">
                <div className="text-xs font-bold tracking-widest text-muted-foreground uppercase">Next</div>
                <div className="text-2xl font-extrabold">{now?.next ?? '—'}{now?.nextIn != null && s.playing && <span className="ml-2 text-base font-semibold text-muted-foreground">in {now.nextIn.toFixed(1)} s</span>}</div>
              </div>
              <div className="rounded-xl border-2 border-border p-3">
                <div className="text-xs font-bold tracking-widest text-muted-foreground uppercase">Notes matched</div>
                <div className="text-2xl font-extrabold">{s.hit} / {s.judged}{pct != null && <span className="ml-2 text-base font-semibold text-good">{pct}%</span>}</div>
              </div>
            </div>

            {s.result && (
              <div role="status" className="rounded-xl border-2 border-good bg-good/10 px-4 py-3">
                <p className="text-lg font-bold">Song finished: {s.result.hit} of {s.result.total} notes matched ({s.result.pct}%).</p>
                {s.result.avgCents != null && <p className="text-muted-foreground">On average you were {s.result.avgCents} cents from the melody.</p>}
              </div>
            )}

            <div className="grid gap-5 md:grid-cols-2">
              <div className="grid content-start gap-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="song-speed" className="font-semibold">Practice speed</Label>
                  <Select value={String(s.rate)} onValueChange={(v) => song.setRate(Number(v))}>
                    <SelectTrigger id="song-speed" className="h-11! w-48 border-2 text-base"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0.5">50% (slow)</SelectItem>
                      <SelectItem value="0.75">75%</SelectItem>
                      <SelectItem value="1">100% (original)</SelectItem>
                    </SelectContent>
                  </Select>
                  <span className="text-sm text-muted-foreground">Audio keeps its pitch when slowed down.</span>
                </div>
                <div className="grid gap-1.5">
                  <span id="transpose-label" className="font-semibold">Key for you</span>
                  <div role="group" aria-labelledby="transpose-label" className="flex items-center gap-2">
                    <Button variant="secondary" size="touch-sm" className="border-2" aria-label="Lower the targets one semitone" onClick={() => song.setTranspose(s.transpose - 1)}><Minus aria-hidden="true" /></Button>
                    <output aria-live="polite" className="w-28 text-center font-mono text-lg">{s.transpose > 0 ? '+' : ''}{s.transpose} semitone{Math.abs(s.transpose) === 1 ? '' : 's'}</output>
                    <Button variant="secondary" size="touch-sm" className="border-2" aria-label="Raise the targets one semitone" onClick={() => song.setTranspose(s.transpose + 1)}><Plus aria-hidden="true" /></Button>
                  </div>
                  <span className="text-sm text-muted-foreground">Moves the targets and the guide melody to suit your voice. The song audio itself isn't shifted.</span>
                </div>
              </div>
              <div className="grid content-start gap-4">
                <div className="flex items-start gap-3">
                  <Switch id="song-guide" checked={s.guide} onCheckedChange={(v) => song.setGuide(v)} className="mt-0.5" aria-describedby="song-guide-hint" />
                  <div className="grid gap-0.5">
                    <Label htmlFor="song-guide">Guide melody</Label>
                    <span id="song-guide-hint" className="text-sm text-muted-foreground">Plays each melody note as a soft tone.</span>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Switch id="song-speak" checked={s.speakNotes} onCheckedChange={(v) => song.setSpeakNotes(v)} className="mt-0.5" aria-describedby="song-speak-hint" />
                  <div className="grid gap-0.5">
                    <Label htmlFor="song-speak">Announce each note</Label>
                    <span id="song-speak-hint" className="text-sm text-muted-foreground">The screen reader says every note name. Best at slow speed.</span>
                  </div>
                </div>
                {m.source === 'audio' && (
                  <div className="grid gap-2">
                    <div className="flex justify-between"><span className="text-sm font-semibold" id="song-vol-label">Song volume</span><span className="text-sm">{s.songVolume}%</span></div>
                    <Slider value={[s.songVolume]} min={0} max={100} step={5} onValueChange={([v]) => song.setSongVolume(v)} thumbLabel="Song volume" thumbValueText={`${s.songVolume} percent`} />
                  </div>
                )}
                <p className="flex items-start gap-2 text-sm text-warn">
                  <Headphones aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  Wear headphones. Otherwise the microphone hears the song and the guide melody, and scores them instead of you.
                </p>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
