# EchoPulse: inclusive pitch trainer

**Live app:** https://echopulse-six.vercel.app · **Demo video (3 min):** https://youtu.be/e6aANWrCATQ

A browser-only singing and pitch trainer built on **one engine, three modalities**. A single real-time YIN pitch engine drives three kinds of feedback at once:

| Modality | For | Output |
|---|---|---|
| 👂 Ear | Blind and low-vision singers | Guidance beeps that speed up as you get closer (a rising chirp means sing higher, a falling chirp means sing lower, a steady ding means on target), a sine reference tone, ARIA live announcements, and full keyboard control |
| 👁️ Eye and touch | Deaf and hard-of-hearing singers | A large note name, a tuning badge, a ±50 ¢ needle meter with a ±10 ¢ target zone, an oscilloscope, a C2–B6 piano, mood colours that follow loudness, word cues, and `navigator.vibrate` pulses mirrored on screen |
| ✨ Ear and eye | Beginners | Everything at once |

There is no build step, no dependencies and no server-side code. Audio never leaves the device.

## Stack

React 19 · Vite · Tailwind CSS v4 · **shadcn/ui** (Radix, Nova preset) · **Magic UI**. The pitch engine is plain TypeScript with no framework dependency.

| Library | Used for |
|---|---|
| shadcn/ui | Card, Button (with an added 44 px `touch` size), Select, Slider (thumb gets an accessible name), Switch, RadioGroup, Badge, Progress, Tooltip, Kbd, Table, Input, Textarea, Label |
| Magic UI | AuroraText (title), MagicCard (feedback-mode cards), ShimmerButton and PulsatingButton (mic start and stop), BorderBeam (live panel while listening, recoloured on a hit), Ripple (behind the note on a hit), AnimatedCircularProgressBar (stability gauge), NumberTicker (stats), ShineBorder and BlurFade (summary, word cues), Confetti (hit-and-hold), Particles (background) |

The decorative effects are `aria-hidden`, respect `prefers-reduced-motion`, and can be switched off with **Celebration effects** in the settings. Animated numbers always come with the exact value for screen readers.

## Run

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # static output in dist/ (host anywhere)
npm test           # pitch engine accuracy tests (Vitest)
```

The microphone needs a secure context (localhost or https). **Wear headphones**, otherwise the mic picks up the reference tone and the cue beeps.

The original no-build vanilla version is kept in `legacy/` for reference.

## Practice loop

1. Pick a target note: click a piano key, use the dropdown, or press `[` / `]`. Press `P` to hear it.
2. Press `Space` (or `M`) and sing.
3. Get audio, visual and haptic feedback together. A hit counts after 200 ms within ±10 ¢. Holding for 1 s triggers the triple-buzz and chime "held" signature.
4. Press `Space` again to stop and see the session summary: peak note, duration, hits, best streak, longest hold and best stability.

## Sing along with a song

Load a song you have the rights to use (royalty-free, Creative Commons or public domain), or try the built-in demo (*Ode to Joy*, public domain). While it plays, the target follows the melody note by note, so beeps, speech, vibration, the badges and the piano all guide you, and each melody note is scored.

- **MIDI** (`.mid`) gives exact notes. EchoPulse picks the likeliest melody track, and you can choose another one.
- **Audio** (MP3, WAV, OGG, M4A): the melody is found in your browser with the same YIN detector, band-limited to the vocal range, then cleaned up (median filter, octave-jump repair, semitone quantisation, splitting repeated notes). A solo voice or single instrument works best; with a full band mix it may follow the bass or another instrument.
- **Practice options:** 50/75/100% speed (audio keeps its pitch), transposing the targets ±12 semitones, a guide melody, and announcing each note.
- **Scoring:** a note counts as matched when at least half of its frames are within 50 cents of the melody, allowing about 0.1–0.3 s for late or early entries.
- **Headphones:** wear them, or the microphone hears the song instead of you.
- **Shortcut:** `G` plays or pauses.

## Shortcuts

`Space`/`M` mic · `H` hold display · `R` restart · `T` reference tone · `C` calibrate noise · `[` `]` move target · `P` play target · `N` make the sung note the target · `S` speak reading · `L` beat/word cues · `1` `2` `3` feedback mode. Shortcuts are ignored while you type in a text field or use a list. Screen reader users in browse mode should switch to focus or forms mode first.

## Engine details

- **Capture:** `getUserMedia` (echo cancellation, noise suppression and auto gain off) → `MediaStreamAudioSourceNode` → `AnalyserNode` with a 2048-sample buffer, analysed every 30 ms.
- **Output:** a separate `AudioContext` for every `OscillatorNode` sound (reference tones, cues, metronome).
- **YIN** ([js/yin.js](js/yin.js)): difference function → CMND → absolute threshold 0.15 (first dip, then descend to its local minimum) → parabolic interpolation on the raw difference function. Detection confidence is 1 − CMND.
- **Note math:** `midi = 69 + 12·log2(f / A4)`, with A4 adjustable from 400 to 480 Hz.
- **Smoothing** works in the MIDI (log) domain with linear weights, newest frame heaviest. Fast = raw. Normal = 3 frames. Smooth = 8 frames, reset on leaps over 150 ¢.
- **Noise gate:** frames quieter than the gate are ignored. Auto-calibrate samples 1.5 s of silence and sets the gate to the 90th-percentile level + 6 dB.
- **Stability:** standard deviation of the last 30 readings of the current sustained note, mapped to `100 − 2·sd` and clamped to 0–100.

## Tests

`npm test` sweeps every semitone from C2 to B6 at 44.1 kHz and 48 kHz with sine, bright and weak-fundamental ("breathy") voices, all 13 ¢ off-grid. Worst-case error is about 1.3 ¢, with no octave errors. It also checks noise rejection, smoothing weights and leap reset, A4 retuning, octave-wrapped target distance, stability scoring and the calibration percentile.

## Files

```
src/lib/pitch.ts        pure pitch core: YIN, note maths, smoother, stability
src/lib/engine.ts       PitchEngine: mic → AnalyserNode → YIN → frames, noise calibration
src/lib/tone.ts         ToneOutput: reference tones, cues, clicks (separate AudioContext)
src/lib/trainer.ts      the one controller: practice loop, announcements, haptics, guidance, cues
src/lib/store.ts        tiny external store, so 30 fps updates don't re-render the whole tree
src/components/         Header, Transport, LivePanel, SummaryCard, TargetPanel, Piano, CuesPanel, SettingsPanel, HelpPanel, Effects
src/components/ui/      shadcn/ui and Magic UI components (generated by the shadcn CLI)
tests/pitch.test.ts     detector accuracy tests
```

## License

MIT. See [LICENSE](LICENSE).
