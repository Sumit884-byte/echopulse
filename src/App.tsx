import { useEffect, useRef } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Header } from '@/components/Header'
import { Transport } from '@/components/Transport'
import { LivePanel } from '@/components/LivePanel'
import { SummaryCard } from '@/components/SummaryCard'
import { TargetPanel } from '@/components/TargetPanel'
import { SongPanel } from '@/components/SongPanel'
import { CuesPanel } from '@/components/CuesPanel'
import { SettingsPanel } from '@/components/SettingsPanel'
import { HelpPanel } from '@/components/HelpPanel'
import { Effects } from '@/components/Effects'
import { useShortcuts } from '@/hooks/useShortcuts'
import { trainer } from '@/lib/trainer'
import { useSelect } from '@/lib/useSelect'

export default function App() {
  const status = useRef<HTMLDivElement>(null)
  const pitch = useRef<HTMLDivElement>(null)
  const alert = useRef<HTMLDivElement>(null)
  const summary = useSelect(trainer.app, (a) => a.summary)
  const error = useSelect(trainer.app, (a) => a.error)

  useEffect(() => { trainer.attachLiveRegions({ status: status.current, pitch: pitch.current, alert: alert.current }) }, [])
  useShortcuts()

  return (
    <TooltipProvider delayDuration={400}>
      <a href="#live-heading" className="absolute -top-16 left-4 z-50 rounded-lg bg-warn px-4 py-2 font-bold text-black focus:top-4">Skip to live pitch</a>
      <Effects />

      {/* Live regions: status = actions, pitch = singing feedback, alert = errors */}
      <div ref={status} role="status" aria-live="polite" aria-atomic="true" className="sr-only" />
      <div ref={pitch} aria-live="polite" aria-atomic="true" className="sr-only" />
      <div ref={alert} role="alert" aria-atomic="true" className="sr-only" />

      <Header />
      <Transport />
      <main className="grid gap-5 px-4 pt-5 pb-8 sm:px-8">
        {error && <p className="rounded-xl border-2 border-bad bg-bad/10 px-4 py-3 font-semibold text-bad">{error}</p>}
        <LivePanel />
        {summary && <SummaryCard summary={summary} />}
        <TargetPanel />
        <SongPanel />
        <CuesPanel />
        <SettingsPanel />
        <HelpPanel />
      </main>
      <footer className="pb-8 text-center text-muted-foreground">
        <span aria-hidden="true">🔒 </span>Everything runs in your browser. Audio never leaves your device.
      </footer>
    </TooltipProvider>
  )
}
