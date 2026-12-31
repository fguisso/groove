# Architecture

Snapshot of the current state. Update this when modules move, the data flow shifts, or the voice schema changes.

## Module map

### `src/lib/` (no Vue or Tone)

- `score-layout.ts`: shared wrapped/follow score geometry and center-relative track translation. Follow notation stays at native scale as song length grows.

- `drum-kit.ts` maps written steps to WAV names and MIDI practice notes. Its Web Audio player loads the required [Big Rusty recordings](../public/sounds/big-rusty/README.md) from the site, caches decoded buffers per context, schedules independent strokes and chokes open hats. A shared waveshaper softens loud peaks without adding lookahead.
- `voices.ts` defines each drum's cell width, MIDI mapping, notation, sample name and editor group. Its brush helpers map musical intent to supported states. For example, the open brush applies only to the hi-hat. `voiceForMidiNote()` also handles input aliases such as a snare rim hit.
- `model.ts` — `Groove` shape; `Voices` type guarantees `hh`/`sn`/`kk` are present; toms and ride are optional. Also owns `repeats`, one count per measure (1..`MAX_REPEAT`), normalized by `resizeArrays` the same way the cell arrays are. Uses `voices.ts` for cycle helpers.
- `codec.ts` packs the URL using the registry's positional eight-voice bitmap. Version 4 stores two bits per cell except for the three-bit hi-hat. Version 5 widens snare and toms to three bits and is emitted only for flams. Both versions use flag bit 7 for optional four-bit repeat counts after sticking. The v3 reader still maps legacy `t4` to `t3` and `cy` to `ride`.
- `midi-catch.ts` quantizes pad hits against the first audible click of a fixed-tempo loop. Its temporary notes track the last pass and strength per voice and step.
- `vex-builder.ts` — turns a `Groove` into a VexFlow staff by iterating the registry. A measure with `repeats > 1` gets `|: … :|` barlines plus a hand-drawn `×N` pinned to the closing sign. Beam grouping is hardcoded for simple meters (1/4 beat group); 6/8 falls back to straight 8ths. `renderScore(..., { singleRow })` lays every measure on one horizontal row (used during playback so the chart can scroll behind a centered playhead); paused, it wraps measures onto rows for readability.
- `playback-order.ts` — expands `repeats` into the track that actually sounds. `expandTimeline(g)` returns one slot per sounding position, each carrying the grid `step` it reads from plus its `measure` and 1-based `pass`. With every repeat at 1 it is the identity over the step range, which is why playback, the MIDI export and the score need no special case for "no repeats".
- `presets.ts` — groove presets. Patterns are declared in beat offsets, not cells, so one definition applies at any division; `applyPreset` renders them into cell arrays for a single measure and reports how many notes the division was too coarse to hold.
- `export-midi.ts` — `exportMidi(g)` writes a GM drum track (channel 10) via `@tonejs/midi`, looking up notes/velocities from the registry.
- `export-png.ts` — score → PNG download.
- `utils.ts` — `cn` class-merge helper.

- `midi-clock.ts` maps MIDI performance timestamps to audible audio time. `midi-practice.ts` owns pure one-to-one association, bounded timing windows, delivery grace, omissions, extras and result labels.

### `src/composables/`

- `useMidiCatch.ts` runs a single measure with a click, applies the calibrated MIDI timestamp offset, and writes a kept take as a single stroke. The preview stays outside the groove and URL until then.

- `usePlayback.ts` unlocks audio on the user gesture, waits for the kit, then schedules repeats, swing and metronome clicks with Tone.js. MIDI Catch skips kit loading. Stop cancels pending loads and fades sounding notes. Natural completion lets the last hits decay. The `setOnScheduledStep` hook supplies exact attack times, notes, pass and cycle to the practice evaluator. `audibleTime(eventMs)` maps performance timestamps to audio output time.
- `useUrlSync.ts` — keeps the `Groove` store in sync with the hash payload. Editor writes back; embed does not.
- `useWakeLock.ts` — Screen Wake Lock wrapper. Keeps the phone awake while a groove plays; re-acquires on `visibilitychange` (the browser auto-releases when the page is hidden). Both views drive it via `watch(isPlaying)`. No-ops where the API is unsupported.

- `useMidiPractice.ts` connects scheduled slots, MIDI events and a cleanup-safe timer to the pure evaluator. The MIDI watch uses synchronous flushing to retain chords.

### `src/stores/`

- `scoreView.ts`: session-only Follow preference shared by Transport and Score. It defaults off and only changes notation layout while playback is active.

- `groove.ts` — Pinia store wrapping the current `Groove` plus a few editor-only flags. `selectedMeasure` (UI-only, not encoded in URL) drives the GrooveGrid single-measure mode and the Score click-to-select overlay. Also owns the editing model: `brush` (what a tap paints), `brushValueFor` / `brushStickingFor` (what the brush resolves to in a given cell, or null when it does not apply there), and an undo/redo history of JSON snapshots. `beginStroke` / `endStroke` suspend history so a drag across twenty cells is one undo step; every note-mutating action pushes history itself.
- `speedTrainer.ts` — practice-only store: raise the tempo by N BPM every M loops up to a target. `tempoAfterLoops(loopsDone, currentTempo)` returns the new tempo or null; the views call it from a `watch` on `usePlayback`'s `loopCount`. Persisted to `localStorage`, never to the URL.
- `midi.ts`: Web MIDI access, synchronous receipt timestamp capture, calibration/tolerance preferences, UI settings, and in-memory results. Results contain voice, grid step, pass, cycle, signed timing and category. They persist until the next Play.

### `src/views/`

- `EditorView.vue` — main editor screen.
- `EmbedView.vue` — iframe-friendly screen. Adds `is-embed` class and posts `groove:resize` to `window.parent`.

### `src/components/`

- `groove/` — domain components: `Score.vue`, `Transport.vue`, `GrooveGrid.vue` (single + stack modes via `isPlaying`; also owns the pointer painting: pointerdown opens a stroke, pointermove resolves the cell under the finger with `elementFromPoint` and interpolates over any steps the sampling skipped), `StateBar.vue` (sticky bottom bar: the brush palette, plus Play / tempo / undo on a phone and in lesson mode, where the transport panel hides its own copies), `PresetPicker.vue` (fills the selected measure from `presets.ts`), `MeasureTabs.vue` (measure switcher with `+` button), the cell grid, etc.
- `shell/`, `ui/`, `icons/` — chrome and primitives.

### `src/styles/`

- `tailwind.css` — design tokens via CSS variables (light at `:root`, dark at `.dark`), Tailwind base/components/utilities, embed override, score-host gradient, LED cell, transport play styles. Touch adaptations hang off `@media (pointer: coarse)` rather than a width breakpoint (the distinction is finger-versus-mouse, not screen size): `.touch-target` grows to 44 px, `.note-grid` widens `--cell-min` / `--lane-label-w`, `.led-cell` gets a 44 px floor, and switches gain an invisible `::before` hitbox. `.app-shell` carries the `100svh` viewport and the bottom safe-area inset.

### `src/router.ts`

Hash router. Routes:

- `/` and `/g/:payload` → `EditorView`
- `/embed` and `/embed/g/:payload` → `EmbedView`
- catch-all redirects to `/`

### PWA

`public/manifest.webmanifest` plus the icon set and iOS meta tags in `index.html` make the editor installable (`display: standalone`). There is no service worker, so it is installable but not offline: a fresh load still needs the network.

### `src/main.ts`

Applies the `dark` and `is-embed` classes synchronously before mounting Vue (Safari requires this; see `docs/progress.md` 2026-04-25).

## Data flow

```
URL hash payload
  ↓ (codec.decode on load)
Pinia store (Groove)
  ↓ (reactive bindings)
  ├─→ Score.vue → vex-builder → VexFlow SVG
  └─→ Transport.vue + usePlayback → Tone.js Part → audio + currentStep

Editor edits
  ↓ (mutate store)
useUrlSync watch
  ↓ (codec.encode)
URL hash (replaceState)
```

Embed view reads URL but never writes back.

## Voice schema today

The table follows `src/lib/voices.ts` and shows version 5 cell widths.

| Key      | States                               | Bits | Wired in UI? | Notes                    |
| -------- | ------------------------------------ | ---- | ------------ | ------------------------ |
| `hh`     | 5 (off, closed, open, accent, pedal) | 3    | yes          | hi-hat                   |
| `sn`     | 5 (off, normal, accent, ghost, flam) | 3    | yes          | snare                    |
| `kk`     | 4 (off, normal, accent, ghost)       | 2    | yes          | kick                     |
| `t1`     | 5 (off, normal, accent, ghost, flam) | 3    | yes          | high tom                 |
| `t2`     | 5 (off, normal, accent, ghost, flam) | 3    | yes          | mid tom                  |
| `t3`     | 5 (off, normal, accent, ghost, flam) | 3    | yes          | floor tom                |
| `ride`   | 4 (off, normal, accent, ghost)       | 2    | yes          | ride cymbal              |
| `crash`  | 3 (off, normal, accent)              | 2    | yes          | crash cymbal             |
| sticking | 4 (-, R, L, B)                       | 2    | yes          | per step, not a voice    |
| repeats  | 1..16                                | 4    | yes          | per measure, not a voice |

## Known limitations

- **Beam grouping assumes simple meters.** Compound meters render as straight eighths (`vex-builder.ts` TODO).

MIDI diagnosis, current result semantics, primary API references and validation limits are documented in `docs/midi-diagnosis-2026-11-07.md`. The earlier MIDI grader design is historical; the live evaluator is `midi-practice.ts`.
