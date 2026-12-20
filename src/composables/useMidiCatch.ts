import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { MidiTake } from '@/lib/midi-catch'
import { emptyGroove } from '@/lib/model'
import { useGrooveStore } from '@/stores/groove'
import { useMidiStore } from '@/stores/midi'
import type { usePlayback } from './usePlayback'

type CapturePlayer = Pick<
  ReturnType<typeof usePlayback>,
  'currentStep' | 'isPlaying' | 'audioBlocked' | 'audibleTime' | 'play' | 'stop'
>

export function useMidiCatch(playback: CapturePlayer) {
  const store = useGrooveStore()
  const midi = useMidiStore()
  const take = ref<MidiTake | null>(null)
  const error = ref('')
  const activeStep = computed(() => {
    const step = playback.currentStep.value
    return take.value && step >= 0 ? take.value.offset + step : step
  })

  async function start() {
    if (take.value || playback.isPlaying.value) return
    error.value = ''
    take.value = new MidiTake(store.groove, store.selectedMeasure)
    const current = take.value
    if (!midi.connected) await midi.connect()
    if (current !== take.value) return
    if (!midi.connected) {
      error.value = midi.error ?? 'Connect a MIDI kit to start MIDI Catch.'
      take.value = null
      return
    }

    const { division, timeSig, tempo } = current.groove
    const click = emptyGroove({ division, timeSig, tempo, metronome: true })
    try {
      await playback.play(click, { onCaptureStart: (atSec) => (current.startSec = atSec) })
      if (current === take.value && playback.audioBlocked.value) throw new Error('Audio blocked')
    } catch {
      if (current !== take.value) return
      finish(false)
      error.value = 'Could not start the metronome. Check browser audio and try again.'
    }
  }

  function finish(keep: boolean) {
    const current = take.value
    if (!current) return
    take.value = null
    playback.stop()
    if (!keep || current.groove !== store.groove || !current.notes.size) return
    store.beginStroke()
    try {
      for (const { voiceId, step, state } of current.notes.values()) {
        if (!store.groove.voices[voiceId]?.[step]) store.setCell(voiceId, step, state)
      }
    } finally {
      store.endStroke()
    }
    midi.clearMarkers()
  }

  watch(
    () => midi.lastHit,
    (hit) => {
      if (!hit || !take.value || !midi.connected) return
      take.value.hit(
        hit.voiceId,
        hit.rawNote,
        playback.audibleTime(hit.atMs) - midi.latencyMs / 1000,
      )
    },
    { flush: 'sync' },
  )

  watch(
    () => store.groove,
    () => finish(false),
    { flush: 'sync' },
  )
  watch(
    () => midi.connected,
    (connected) => {
      if (connected || !take.value) return
      finish(true)
      error.value = 'MIDI disconnected. Capture stopped and any new notes were kept.'
    },
    { flush: 'sync' },
  )
  watch(playback.isPlaying, (playing) => {
    if (!playing && take.value) finish(true)
  })
  onBeforeUnmount(() => finish(false))

  return { take, activeStep, error, start, finish }
}
