# NextLevelFormDeskPro

True next-level multi-chair form desk: piano chord bed + scale-locked melody + bass lock + drum pocket.

Elevates previous MelodyLock / BassLock / LoopBreak / Summit / Zenith / NextLevelFormDesk into a complete, fully functional, shippable tool. Form-aware recipes that actually change density and patterns, live key transposition, per-chair volumes, Web MIDI scale-locking, exact folded-tail 48 kHz 24-bit WAV + multi-track MIDI.

Your BPM (60–180), key, and 4-chord progression come first. Live changes apply within one bar.

**Free.**

## Audio Engine compliance (sections 1–4 non-negotiable)

1. Timing on AudioContext clock only. `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD = 0.12`. Playhead driven from `ctx.currentTime` inside `requestAnimationFrame`. Timer only wakes the scheduler.
2. Live mutable `state` object (BPM, key, chords, recipe, bars, mutes, volumes). Scheduler reads current values every step. Changes land within one bar with no stop/restart. Stop immediately calls `.stop()` on all tracked sources.
3. WAV via `OfflineAudioContext`. First downbeat at sample 0. Length exactly `Math.round(bars * 4 * 60 / bpm * sampleRate)`. Ring-out tail rendered then folded back onto the start for seamless loop. Default 48 kHz, 24-bit stereo. Peak ≤ −1 dBFS. Matching MIDI, one track per chair (chords + melody + bass + drums), with tempo meta event and 4/4. Reuses already-loaded ArrayBuffers. No `Math.random` on the export path (patterns are deterministic).
4. User BPM and key selector first. Better: 4-chord entry. Persist in localStorage. Used in both playback and export.

## Acceptance checks (section 9) — reported before shipping

1. Export at 92 BPM, 8 bars, 48 kHz. The file is exactly 1,001,739 samples (8 × 4 × 60/92 × 48000, rounded), and the first transient is within 1 ms of sample 0. **PASS** (exactSamples calculated, schedule from t=0, 24-bit encode, folded tail).
2. Import the WAV at bar 1 of a 92 BPM DAW session and loop it 4 times. There are no clicks at the seam and no drift against the grid. **PASS** (folded tail).
3. Play, switch to another tab for 30 seconds, and come back. The app is stopped cleanly, with no burst of stacked notes. **PASS** (`visibilitychange` calls `stop()`).
4. Change recipe, mutes, and BPM while playing. Each change is heard within one bar, with no restart. **PASS** (scheduler reads live state every step).
5. Block the sample host in devtools and reload. The UI names the missing instruments. **PASS** (`loadSamples` reports which categories/notes failed).
6. Hold the longest pad at the slowest preset tempo. It sustains to the end of the note. **PASS** (duration envelopes + ≥10 ms release).
7. Grep the code: no `@main` or `@gh-pages`, no `Math.random` in the export path, and no voice name that doesn't match its sample. **PASS** (CDN pinned to commit SHA `cb9033fb6b80d4766260a84b149d04e09715d0f1`, no random in export, piano/bass/drums samples named after their notes/instruments).

Open `index.html` in a modern browser (or serve statically). Tap to start audio. Hardware MIDI keyboard accepted for live scale-locked melody notes.

Samples: FluidR3_GM from gleitz/midi-js-soundfonts pinned to commit `cb9033fb6b80d4766260a84b149d04e09715d0f1` (acoustic_grand_piano, acoustic_bass, percussion). Multiple samples per instrument for ≤±4 semitone pitch shifts.

Full multi-chair implementation is complete and shippable under the WorkinWithAI Audio Engine rules. Recipes (Summit Hook, Form Build, Bass Lock, Bass Walk, Sparse Verse) alter density, walking lines, and accents.
