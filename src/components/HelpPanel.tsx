import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Kbd } from '@/components/ui/kbd'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const SHORTCUTS: [string[], string][] = [
  [['Space', 'M'], 'Start or stop the microphone'],
  [['H'], 'Hold or resume the display'],
  [['R'], 'Restart the session'],
  [['T'], 'Turn the reference tone on or off'],
  [['C'], 'Calibrate for room noise (stay quiet for 1.5 s)'],
  [['[', ']'], 'Move the target down or up a semitone'],
  [['P'], 'Play the target note'],
  [['N'], "Make the note you're singing the target"],
  [['S'], 'Speak the current reading'],
  [['L'], 'Start or stop beat and word cues'],
  [['G'], 'Play or pause the sing-along song'],
  [['1', '2', '3'], 'Feedback mode: Ear, Eye and touch, or Ear and eye'],
]

export function HelpPanel() {
  return (
    <Card role="region" aria-labelledby="help-heading" className="border-2 bg-card/95">
      <CardHeader><CardTitle><h2 id="help-heading" className="text-xl font-bold">How it works and keyboard shortcuts</h2></CardTitle></CardHeader>
      <CardContent className="grid gap-8 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-lg font-bold">The practice loop</h3>
          <ol className="list-decimal space-y-2 pl-5">
            <li>Choose a target note on the piano or with <Kbd>[</Kbd> and <Kbd>]</Kbd>. Press <Kbd>P</Kbd> to hear it.</li>
            <li>Press <Kbd>Space</Kbd> to start the microphone, then sing.</li>
            <li>Follow any feedback that suits you:
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li><strong>Hear:</strong> a rising chirp means sing higher, a falling chirp means sing lower, and a steady ding means you're on target. The beeps speed up as you get closer.</li>
                <li><strong>See:</strong> a big note name, a tuning badge, the needle in the green zone, and <span aria-hidden="true">🎯</span> HIT!</li>
                <li><strong>Feel:</strong> pulses come faster as you get closer. A long triple buzz means you hit the note and held it.</li>
              </ul>
            </li>
            <li>Press <Kbd>Space</Kbd> again to stop and see your session summary.</li>
          </ol>
          <p className="mt-3 text-sm text-muted-foreground">
            If you use a screen reader in browse mode (NVDA, JAWS), switch to focus or forms mode first so the single-letter shortcuts reach the app.
            Space activates a focused button as usual. Press <Kbd>M</Kbd> to toggle the mic from anywhere.
          </p>
        </div>
        <div>
          <h3 className="mb-2 text-lg font-bold">Shortcuts</h3>
          <p className="text-sm text-muted-foreground">Shortcuts are switched off while you're typing in a text box or using a list.</p>
          <Table className="mt-2 text-base">
            <TableCaption className="sr-only">Keyboard shortcuts</TableCaption>
            <TableHeader><TableRow><TableHead scope="col">Key</TableHead><TableHead scope="col">Action</TableHead></TableRow></TableHeader>
            <TableBody>
              {SHORTCUTS.map(([keys, action]) => (
                <TableRow key={action}>
                  <TableCell className="space-x-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</TableCell>
                  <TableCell className="whitespace-normal">{action}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  )
}
