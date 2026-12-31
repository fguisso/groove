import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import GrooveGrid from '@/components/groove/GrooveGrid.vue'
import MidiPanel from '@/components/groove/MidiPanel.vue'
import { useMidiCatch } from '@/composables/useMidiCatch'
import type { PlayOptions } from '@/composables/usePlayback'
import { encode } from '@/lib/codec'
import { MidiTake } from '@/lib/midi-catch'
import { DIVISIONS, emptyGroove, type Groove } from '@/lib/model'
import { useGrooveStore } from '@/stores/groove'
import { useMidiStore } from '@/stores/midi'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

it('offers MIDI Catch only in Settings and prevents starting during playback', async () => {
  const midi = useMidiStore()
  midi.supported = true
  midi.openPanel()
  const grid = mount(GrooveGrid)
  expect(grid.text()).not.toContain('MIDI Catch')
  const panel = mount(MidiPanel, { props: { isPlaying: true } })
  const button = panel.findAll('button').find((b) => b.text() === 'MIDI Catch')!
  expect(button.element.disabled).toBe(true)
  await panel.setProps({ isPlaying: false })
  expect(button.element.disabled).toBe(false)
  await button.trigger('click')
  expect(panel.emitted('catchMidi')).toHaveLength(1)
  panel.unmount()
  grid.unmount()
})

describe('MIDI Catch timing', () => {
  it.each(DIVISIONS)(
    'snaps to the nearest cell across loop boundaries at division %i',
    (division) => {
      for (const beats of [4, 8]) {
        const g = emptyGroove({ timeSig: [beats, 4], tempo: 120, division, measures: 2 })
        const take = new MidiTake(g, 1)
        const bar = beats * 0.5
        const width = (division * beats) / 4
        take.hit('sn', 38, 10)
        take.startSec = 10
        take.hit('sn', 38, 10 - take.stepSec * 0.6)
        expect(take.notes.size).toBe(0)
        take.hit('sn', 38, 10 + bar - take.stepSec * 0.6)
        expect(take.notes.get('sn-' + (2 * width - 1))?.step).toBe(2 * width - 1)
        take.hit('sn', 38, 10 + bar - take.stepSec * 0.4)
        take.hit('sn', 38, 10 + bar + take.stepSec * 0.1)
        expect(take.notes.get('sn-' + width)).toMatchObject({
          step: width,
          strength: 1,
          lastPass: 1,
        })
        for (let i = 2; i <= 5; i++) take.hit('sn', 38, 10 + bar * i)
        expect(take.notes.get('sn-' + width)?.strength).toBe(3)
        expect(take.notes.size).toBe(2)
      }
    },
  )

  it('preserves existing notes and distinguishes open, pedal and closed hats and rim aliases', () => {
    const g = emptyGroove({ tempo: 60, division: 4 })
    g.voices.kk[0] = 2
    const take = new MidiTake(g, 0)
    take.startSec = 1
    take.hit('kk', 36, 1)
    take.hit('sn', 37, 1)
    take.hit('hh', 46, 1)
    take.hit('hh', 44, 2)
    take.hit('hh', 42, 3)
    expect([...take.notes.values()].map((n) => n.state)).toEqual([1, 2, 4, 1])
    take.hit('hh', 42, 5)
    expect(take.notes.get('hh-0')).toMatchObject({ state: 1, strength: 1 })
  })
})

function setupCapture() {
  const store = useGrooveStore()
  const midi = useMidiStore()
  midi.connected = true
  midi.latencyMs = 90
  const g = emptyGroove({
    timeSig: [8, 4],
    measures: 2,
    tempo: 120,
    repeats: [4, 3],
    loop: false,
    swing: 35,
    countIn: true,
  })
  g.voices.sn[32] = 4
  store.replace(g)
  store.setSelectedMeasure(1)
  const isPlaying = ref(false)
  const player = {
    isPlaying,
    currentStep: ref(-1),
    audibleTime: (atMs = 0) => atMs / 1000,
    play: vi.fn(async (_g: Groove, opts?: PlayOptions) => {
      isPlaying.value = true
      opts?.onCaptureStart?.(10)
      return true
    }),
    stop: vi.fn(() => {
      isPlaying.value = false
    }),
  }
  let capture!: ReturnType<typeof useMidiCatch>
  const wrapper = mount(
    defineComponent({
      setup() {
        capture = useMidiCatch(player)
        return () => null
      },
    }),
  )
  function chord(atMs: number) {
    for (const [voiceId, rawNote] of [
      ['hh', 46],
      ['sn', 38],
      ['t3', 43],
    ] as const) {
      midi.lastHit = { voiceId, rawNote, velocity: 1, atMs }
    }
  }
  return { store, midi, player, capture, wrapper, chord }
}

describe('MIDI Catch session', () => {
  it('previews simultaneous calibrated hits, keeps single hits and saves one undo step', async () => {
    const { store, player, capture, wrapper, chord } = setupCapture()
    const before = encode(store.groove)
    await capture.start()
    expect(player.play.mock.calls[0][0]).toMatchObject({
      loop: true,
      countIn: false,
      metronome: true,
      measures: 1,
      repeats: [1],
      swing: 0,
      tempo: 120,
      timeSig: [8, 4],
    })
    player.currentStep.value = 2
    expect(capture.activeStep.value).toBe(34)
    const grid = mount(GrooveGrid, { props: { take: capture.take.value, isPlaying: true } })
    chord(10090)
    chord(10091)
    expect(capture.take.value!.notes.size).toBe(2)
    const hat = grid.get('[data-voice="hh"][data-step="32"]')
    for (let pass = 1; pass <= 3; pass++) {
      if (pass > 1) chord(10090 + (pass - 1) * 4000)
      await nextTick()
      expect(Number((hat.element as HTMLElement).style.opacity)).toBeCloseTo(pass / 3)
    }
    chord(21965)
    expect(encode(store.groove)).toBe(before)
    expect(store.canUndo).toBe(false)
    capture.finish(true)
    expect(player.stop).toHaveBeenCalledOnce()
    expect(store.groove.voices.hh[32]).toBe(2)
    expect(store.groove.voices.sn[32]).toBe(4)
    expect(store.groove.voices.sn[63]).toBe(1)
    expect(store.groove.voices.t3?.[63]).toBe(1)
    expect(store.groove.voices.hh[0]).toBe(0)
    store.undo()
    expect(encode(store.groove)).toBe(before)
    expect(store.canUndo).toBe(false)
    store.redo()
    expect(store.groove.voices.t3?.[63]).toBe(1)
    grid.unmount()
    wrapper.unmount()
  })

  it('drops a cancelled preview and ignores late hits after stopping', async () => {
    const { store, capture, wrapper, chord } = setupCapture()
    const original = encode(store.groove)
    await capture.start()
    chord(10090)
    capture.finish(false)
    chord(14090)
    expect(capture.take.value).toBeNull()
    expect(encode(store.groove)).toBe(original)
    expect(store.canUndo).toBe(false)
    wrapper.unmount()
  })

  it('keeps the last hit when the device disconnects in the same tick', async () => {
    const { store, midi, player, capture, wrapper, chord } = setupCapture()
    await capture.start()
    chord(10590)
    midi.disconnect()
    await nextTick()
    expect(capture.take.value).toBeNull()
    expect(player.stop).toHaveBeenCalledOnce()
    expect(store.groove.voices.hh[36]).toBe(2)
    expect(store.groove.voices.sn[36]).toBe(1)
    expect(store.groove.voices.t3?.[36]).toBe(1)
    wrapper.unmount()
  })

  it('keeps a different groove untouched if a new link opens mid-take', async () => {
    const { store, player, capture, wrapper, chord } = setupCapture()
    await capture.start()
    chord(10590)
    store.replace(emptyGroove())
    await nextTick()
    expect(player.stop).toHaveBeenCalledOnce()
    expect(store.groove).toEqual(emptyGroove())
    wrapper.unmount()
  })

  it('clears the take if the audio context cannot start', async () => {
    const { player, capture, wrapper } = setupCapture()
    player.play.mockResolvedValueOnce(false)
    await capture.start()
    expect(capture.take.value).toBeNull()
    expect(capture.error.value).toContain('metronome')
    expect(player.stop).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('does not start the metronome when access fails', async () => {
    const { midi, player, capture, wrapper } = setupCapture()
    midi.connected = false
    midi.supported = false
    await capture.start()
    expect(player.play).not.toHaveBeenCalled()
    expect(capture.error.value).toContain('not supported')
    expect(capture.take.value).toBeNull()
    wrapper.unmount()
  })
})
