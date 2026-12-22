import { useEffect } from 'react'
import { trainer, type Modality } from '@/lib/trainer'
import { song } from '@/lib/songPlayer'

/**
 * Hands-free shortcuts. Ignored while typing in text fields or using a list/combobox.
 * Space keeps its native meaning on focused controls (buttons, switches, sliders, radios).
 */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      const t = e.target as HTMLElement
      if (t.closest('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable=true], [role=combobox], [role=listbox], [role=option]')) return
      if (e.code === 'Space' || e.key === ' ') {
        if (t.closest('button, input, a, [role=button], [role=switch], [role=slider], [role=radio], [role=checkbox], [role=tab]')) return
        e.preventDefault(); void trainer.toggleMic(); return
      }
      const mode = (m: Modality) => () => trainer.setModality(m)
      const map: Record<string, () => unknown> = {
        m: trainer.toggleMic, h: () => trainer.toggleHold(), r: trainer.restart, t: trainer.toggleTone,
        c: trainer.calibrate, p: () => trainer.playTarget(), n: () => trainer.targetFromVoice(),
        s: trainer.speakReading, l: trainer.toggleCues, g: () => (song.state.get().melody ? song.toggle() : trainer.announce('Load a song first, in the Sing along panel.')),
        '[': () => trainer.nudgeTarget(-1), ']': () => trainer.nudgeTarget(1),
        '1': mode('ear'), '2': mode('eye'), '3': mode('combined'),
      }
      const fn = map[e.key.toLowerCase()]
      if (fn) { e.preventDefault(); void fn() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
