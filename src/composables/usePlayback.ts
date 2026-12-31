import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import * as Tone from 'tone'
import { isEightFour, stepsPerMeasure, type Groove } from '@/lib/model'
import { expandTimeline, type PlaySlot } from '@/lib/playback-order'
import { flamLead } from '@/lib/voices'
import { DrumKit, drumTrack, type DrumHit } from '@/lib/drum-kit'
import { audibleTimeAt } from '@/lib/midi-clock'
import type { PracticeSlot } from '@/lib/midi-practice'

export interface PlayOptions {
  // Silent gap inserted between loop iterations (in seconds). The countdown
  // is exposed via `practiceTimerVal` so the UI can render numbers without
  // any metronome click - pure visual review time.
  practicePauseSec?: number
  // A capture runs a silent drum track and anchors input to the first audible click.
  onCaptureStart?: (atSec: number) => void
}

export function usePlayback() {
  const isPlaying = ref(false)
  const currentStep = ref(-1)
  // Which repetition of the sounding measure is playing, 1-based (0 = stopped).
  // Without it the fourth pass through a repeated bar looks exactly like the
  // first, since `currentStep` is a grid step and comes round again unchanged.
  const currentPass = ref(0)
  const countInBeat = ref(0)
  const practiceTimerVal = ref(0)
  // Completed passes through the track since play() started. Speed training
  // watches this to decide when to nudge the tempo.
  const loopCount = ref(0)
  // True when Play ran but the audio context refused to start. Surfaced so the
  // user is told "there is no sound" instead of watching a silent playhead.
  const audioBlocked = ref(false)
  const part = shallowRef<Tone.Part | null>(null)
  const isLoading = ref(false)
  const kitError = ref('')
  let pending: AbortController | null = null
  let kit: DrumKit | null = null
  let metronome: Tone.Synth | null = null
  let onEnded: ((atSec: number) => void) | null = null

  let onScheduledStep: ((slot: PracticeSlot) => void) | null = null
  function setOnScheduledStep(fn: typeof onScheduledStep) {
    onScheduledStep = fn
  }

  function audibleTime(eventMs = performance.now()): number {
    const ctx = rawContext()
    if (!ctx) return Tone.immediate()
    return audibleTimeAt(eventMs, {
      currentTime: ctx.currentTime,
      performanceMs: performance.now(),
      baseLatency: ctx.baseLatency,
      outputLatency: ctx.outputLatency,
      outputTimestamp: ctx.getOutputTimestamp?.(),
    })
  }

  // Fires once when a non-looping track reaches its end and tears itself down,
  // so the view can reset the editor (back to the first bar) and drop the wake
  // lock. Manual stop() does NOT call this - it has its own teardown path.
  function setOnEnded(fn: ((atSec: number) => void) | null) {
    onEnded = fn
  }

  function click(time: number, velocity: number) {
    if (!metronome) {
      metronome = new Tone.Synth({
        oscillator: { type: 'square' },
        envelope: { attack: 0.001, decay: 0.03, sustain: 0, release: 0.02 },
      }).toDestination()
      metronome.volume.value = -16
    }
    const note = velocity >= 0.9 ? 'C6' : 'G5'
    metronome.triggerAttackRelease(note, '32n', time, Math.min(velocity, 0.85))
  }

  function applySwing(g: Groove) {
    Tone.getTransport().swing = Math.max(0, Math.min(0.5, g.swing / 200))
    Tone.getTransport().swingSubdivision = g.division >= 16 ? '16n' : '8n'
  }

  function subdivision(g: Groove): string {
    switch (g.division) {
      case 4:
        return '4n'
      case 6:
        return isEightFour(g) ? '4t' : '8t'
      case 8:
        return '8n'
      case 12:
        return '8t'
      case 16:
        return '16n'
      case 24:
        return '16t'
      case 32:
        return '32n'
    }
  }

  // Backgrounding Safari kills audio, and not always recoverably. iOS suspends
  // the AudioContext, and WebKit has a third state beyond running/suspended,
  // `interrupted`, which a plain resume() outside a user gesture will not lift.
  // Once a context is stuck there it stays dead for the rest of the page's life:
  // the transport keeps counting, the UI keeps saying "playing", and nothing
  // sounds. So: try the cheap fixes first, and if the context is still not
  // running, throw it away and build a new one.
  function audioState(): string {
    // WebKit reports a fourth state, `interrupted`, that the DOM typings do not
    // know about. Read it as a plain string rather than lying to the compiler.
    return Tone.getContext().state as string
  }

  function audioRunning(): boolean {
    return audioState() === 'running'
  }

  type RawContext = AudioContext & { resume?: () => Promise<void>; close?: () => Promise<void> }

  function rawContext(): RawContext | null {
    try {
      return Tone.getContext().rawContext as unknown as RawContext
    } catch {
      return null
    }
  }

  // Playing a one-sample silent buffer is the gesture iOS actually accepts as
  // "the user asked for audio". resume() alone is not always enough, especially
  // for a context coming back from `interrupted`.
  function pokeSilentBuffer(ctx: RawContext) {
    try {
      const buf = ctx.createBuffer(1, 1, 22050)
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(ctx.destination)
      src.start(0)
    } catch {
      // Context already gone; the caller will swap it.
    }
  }

  // Swap in a brand new context, dropping the nodes that belonged to the old
  // one. Must run synchronously inside a gesture: constructing an AudioContext
  // outside one gives you a context that starts suspended and stays there.
  function swapContext() {
    const old = rawContext()
    try {
      part.value?.dispose()
    } catch {
      // Belonged to the dead context; nothing to salvage.
    }
    part.value = null
    kit?.dispose()
    kit = null
    metronome?.dispose()
    metronome = null
    try {
      const fresh = new Tone.Context({ latencyHint: 'interactive' })
      Tone.setContext(fresh)
      const raw = fresh.rawContext as unknown as RawContext
      void raw.resume?.()
      pokeSilentBuffer(raw)
    } catch {
      return
    }
    // Safari caps how many contexts a page may hold, so the corpse has to go or
    // a few backgrounding cycles would exhaust the budget.
    void old?.close?.().catch(() => {})
  }

  /**
   * Everything that must happen in the SAME TASK as the user's gesture.
   *
   * This is the whole fix: iOS only honours audio unlocking synchronously
   * inside the handler. The previous attempt did its repair work after
   * `await Tone.start()`, by which point the activation is spent, so a context
   * stuck in `interrupted` stayed stuck and the app was silent for good.
   * Call this first, before any await, then let play() do the async parts.
   */
  function unlockAudioSync() {
    const state = audioState()
    if (state === 'running') return
    if (state === 'closed') {
      swapContext()
      return
    }
    const ctx = rawContext()
    if (!ctx) return
    void ctx.resume?.()
    pokeSilentBuffer(ctx)
  }

  async function resumeAudio(): Promise<boolean> {
    if (audioRunning()) return true
    try {
      await Tone.getContext().resume()
    } catch {
      // Needs a gesture, or the context is interrupted. Fall through.
    }
    if (audioRunning()) return true
    try {
      await rawContext()?.resume?.()
    } catch {
      // Nothing more to try without rebuilding.
    }
    return audioRunning()
  }

  function onVisibility() {
    if (document.visibilityState !== 'visible') return
    void resumeAudio().then((ok) => {
      // Coming back to a dead context while the UI still says "playing" is the
      // worst state to leave the user in: Stop looks like the only control and
      // pressing it does not fix anything. Tear playback down so the Play
      // button comes back, and let the next press rebuild the audio.
      if (!ok && isPlaying.value) stop()
    })
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility)
    onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisibility))
  }

  let lastIndexDrawn = -1
  let generation = 0

  async function play(g: Groove, opts: PlayOptions = {}) {
    const run = ++generation
    pending?.abort()
    kitError.value = ''
    audioBlocked.value = false
    isLoading.value = true
    const request = new AbortController()
    pending = request
    let track: DrumHit[][] = []
    try {
      // iOS needs the unlock in the original gesture, before any await.
      unlockAudioSync()
      await Tone.start()
      if (!(await resumeAudio()) && run === generation) {
        swapContext()
        await Tone.start()
        await resumeAudio()
      }
      if (run !== generation) return false
      const ctx = rawContext()
      if (!ctx || !audioRunning()) {
        audioBlocked.value = true
        return false
      }
      if (!opts.onCaptureStart) {
        track = drumTrack(g)
        kit ??= new DrumKit(ctx)
        await kit.prepare(track, request.signal)
      }
    } catch {
      if (run === generation) {
        request.abort()
        if (!audioRunning()) audioBlocked.value = true
        else kitError.value = 'Could not load the drum sounds. Press Play to try again.'
      }
      return false
    } finally {
      if (run === generation) {
        pending = null
        isLoading.value = false
      }
    }
    if (run !== generation) return false
    stopInternal()
    kit?.stop()
    loopCount.value = 0
    lastIndexDrawn = -1
    Tone.getTransport().bpm.value = g.tempo
    applySwing(g)

    // The track that actually sounds: a measure with `repeats[m] = 4` appears
    // four times here, so everything below counts expanded positions while
    // `slot.step` still points back at the one set of cells the editor holds.
    const slots = expandTimeline(g)
    const n = slots.length
    const stepDur = opts.onCaptureStart && g.division === 6 ? '4t' : subdivision(g)
    const beatsPerMeasure = g.timeSig[0]
    const measureSteps = stepsPerMeasure(g)
    const stepsPerBeat = measureSteps / beatsPerMeasure

    const beatSec = 60 / g.tempo
    const stepSec = Tone.Time(stepDur).toSeconds()
    const countInLen = g.countIn ? beatsPerMeasure * beatSec : 0
    const trackEnd = countInLen + stepSec * n

    // Practice pause is only meaningful when looping - it's the review window
    // before the next iteration kicks off.
    const pauseSec = g.loop ? Math.max(0, Math.floor(opts.practicePauseSec ?? 0)) : 0

    // Single Part that contains count-in beats, track steps, and (optionally)
    // a per-second timer countdown. Looping replays everything cleanly.
    type Ev =
      | { kind: 'count'; beat: number }
      | { kind: 'click' }
      | { kind: 'step'; index: number; slot: PlaySlot }
      | { kind: 'timer'; secLeft: number }
      | { kind: 'end' }
    const events: [string, Ev][] = []
    if (g.countIn) {
      for (let i = 0; i < beatsPerMeasure; i++) {
        events.push([i * beatSec + '', { kind: 'count', beat: i + 1 }])
      }
    }
    for (let i = 0; i < n; i++) {
      events.push([countInLen + stepSec * i + '', { kind: 'step', index: i, slot: slots[i] }])
    }
    // Quarter-note triplets put every other click between two cells.
    if ((isEightFour(g) || opts.onCaptureStart) && g.division === 6) {
      for (let i = 1; i < n / stepsPerBeat; i += 2) {
        events.push([countInLen + beatSec * i + '', { kind: 'click' }])
      }
    }
    for (let i = 0; i < pauseSec; i++) {
      events.push([trackEnd + i + '', { kind: 'timer', secLeft: pauseSec - i }])
    }
    // Without a loop the transport would keep running silently after the last
    // step, leaving the UI stuck in "playing". Schedule an explicit end one
    // step past the final note so we tear down and reset to the top.
    if (!g.loop) {
      events.push([trackEnd + '', { kind: 'end' }])
    }

    let cycle = 0
    const newPart = new Tone.Part((time, ev: Ev) => {
      if (run !== generation) return
      if (ev.kind === 'click') {
        if (g.metronome) click(time, 0.55)
        return
      }

      if (ev.kind === 'count') {
        click(time, ev.beat === 1 ? 1 : 0.6)
        Tone.getDraw().schedule(() => {
          if (run !== generation) return
          countInBeat.value = ev.beat
          practiceTimerVal.value = 0
          currentStep.value = -1
          currentPass.value = 0
        }, time)
        return
      }

      if (ev.kind === 'timer') {
        Tone.getDraw().schedule(() => {
          if (run !== generation) return
          practiceTimerVal.value = ev.secLeft
          countInBeat.value = 0
          currentStep.value = -1
          currentPass.value = 0
        }, time)
        return
      }

      if (ev.kind === 'end') {
        Tone.getDraw().schedule(() => {
          if (run !== generation) return
          // A final cymbal can ring beyond the last written step.
          finishPlayback()
          onEnded?.(time)
        }, time)
        return
      }

      const step = ev.slot.step
      if (ev.index === 0) cycle++
      if (opts.onCaptureStart) {
        if (cycle === 1 && ev.index === 0) opts.onCaptureStart(time)
      } else {
        const duration = Tone.Time(stepDur).toSeconds()
        const lead = flamLead(duration)
        const notes: PracticeSlot['notes'] = []
        const graceNotes: PracticeSlot['notes'] = []
        for (const hit of track[step]) {
          kit!.play(hit, hit.grace ? time - lead : time)
          if (hit.grace) graceNotes.push(hit.note)
          else notes.push(hit.note)
        }
        const slot = { step, pass: ev.slot.pass, cycle, stepSec: duration }
        if (graceNotes.length) onScheduledStep?.({ ...slot, atSec: time - lead, notes: graceNotes })
        onScheduledStep?.({ ...slot, atSec: time, notes })
      }

      if (g.metronome && step % stepsPerBeat === 0) {
        const isDownbeat = step % measureSteps === 0
        click(time, isDownbeat ? 1 : 0.55)
      }

      Tone.getDraw().schedule(() => {
        if (run !== generation) return
        // Wrapping back to the top of the expanded track having already played
        // past it means the Part restarted, which is one completed loop. This
        // watches the expanded index, not the grid step: a repeated bar brings
        // step 0 round again in the middle of a single pass.
        if (ev.index === 0 && lastIndexDrawn > 0) loopCount.value++
        lastIndexDrawn = ev.index
        countInBeat.value = 0
        practiceTimerVal.value = 0
        currentStep.value = step
        currentPass.value = ev.slot.pass
      }, time)
    }, events)

    newPart.loop = g.loop
    newPart.loopEnd = trackEnd + pauseSec + 's'
    newPart.start(0)
    part.value = newPart

    Tone.getTransport().stop()
    Tone.getTransport().position = 0
    Tone.getTransport().start()
    isPlaying.value = true
    return true
  }

  function stopInternal() {
    if (part.value) {
      part.value.stop()
      part.value.dispose()
      part.value = null
    }
    Tone.getTransport().stop()
  }

  function finishPlayback() {
    generation++
    stopInternal()
    isPlaying.value = false
    currentStep.value = -1
    currentPass.value = 0
    countInBeat.value = 0
    practiceTimerVal.value = 0
  }

  function stop() {
    pending?.abort()
    pending = null
    isLoading.value = false
    kit?.stop()
    metronome?.dispose()
    metronome = null
    finishPlayback()
  }

  onBeforeUnmount(() => {
    stop()
    kit?.dispose()
  })

  function updateRuntime(g: Groove) {
    if (!isPlaying.value) return
    Tone.getTransport().bpm.value = g.tempo
    applySwing(g)
  }

  watch(isPlaying, (v) => {
    if (!v) {
      currentStep.value = -1
      currentPass.value = 0
    }
  })

  return {
    isPlaying,
    isLoading,
    kitError,
    currentStep,
    currentPass,
    countInBeat,
    practiceTimerVal,
    loopCount,
    play,
    stop,
    updateRuntime,
    setOnEnded,
    setOnScheduledStep,
    audibleTime,
    resumeAudio,
    audioBlocked,
    audioState,
  }
}
