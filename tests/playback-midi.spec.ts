import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { usePlayback } from '@/composables/usePlayback'
import { emptyGroove } from '@/lib/model'
import type { PracticeSlot } from '@/lib/midi-practice'

const fake = vi.hoisted(() => ({
  callback: null as null | ((time: number, event: unknown) => void),
  events: [] as [string, { kind: string; index?: number }][],
  bpm: { value: 122 },
  trigger: vi.fn(),
}))
vi.mock('tone', () => {
  class Synth {
    volume = { value: 0 }
    toDestination() {
      return this
    }
    chain() {}
    triggerAttackRelease = fake.trigger
  }
  class Part {
    constructor(callback: typeof fake.callback, events: typeof fake.events) {
      fake.callback = callback
      fake.events = events
    }
    start() {}
    stop() {}
    dispose() {}
  }
  const raw = {
    currentTime: 10.2,
    baseLatency: 0.01,
    outputLatency: 0.02,
    getOutputTimestamp: () => ({ contextTime: 10, performanceTime: 1000 }),
  }
  return {
    Part,
    MembraneSynth: Synth,
    NoiseSynth: Synth,
    Filter: Synth,
    Synth,
    getDestination: () => ({}),
    start: async () => {},
    getContext: () => ({ state: 'running', rawContext: raw }),
    getTransport: () => ({ bpm: fake.bpm, start() {}, stop() {} }),
    getDraw: () => ({ schedule() {} }),
    Time: (duration: string) => ({
      toSeconds: () => (60 / fake.bpm.value) * (duration === '4t' ? 2 / 3 : 1 / 4),
    }),
    immediate: () => raw.currentTime,
  }
})

afterEach(() => {
  fake.bpm.value = 122
  fake.trigger.mockClear()
})

function mountPlayback() {
  let playback!: ReturnType<typeof usePlayback>
  const wrapper = mount(
    defineComponent({
      setup() {
        playback = usePlayback()
        return () => null
      },
    }),
  )
  return { playback, wrapper }
}

it('forwards the exact scheduler audio times and expanded repeat identities, independent of drawing', async () => {
  const { playback, wrapper } = mountPlayback()
  const scheduled: PracticeSlot[] = []
  playback.setOnScheduledStep((slot) => scheduled.push(slot))
  const g = emptyGroove({ tempo: 122, countIn: true, repeats: [2] })
  g.voices.hh[0] = 2
  await playback.play(g)
  const steps = fake.events.filter(([, e]) => e.kind === 'step')
  const count = fake.events.find(([, e]) => e.kind === 'count')!
  fake.callback!(8, count[1])
  expect(scheduled).toEqual([])
  fake.callback!(10, steps[0]![1])
  fake.bpm.value = 130
  fake.callback!(12.1234, steps[16]![1])
  fake.callback!(15.6789, steps[0]![1])
  expect(scheduled.map((s) => [s.atSec, s.step, s.pass, s.cycle])).toEqual([
    [10, 0, 1, 1],
    [12.1234, 0, 2, 1],
    [15.6789, 0, 1, 2],
  ])
  expect(scheduled[0]!.notes).toEqual([{ voiceId: 'hh', midi: 46 }])
  expect(scheduled[1]!.stepSec).toBeCloseTo(60 / 130 / 4)
  expect(playback.audibleTime(1050)).toBeCloseTo(10.05)
  playback.stop()
  wrapper.unmount()
})

it('counts in eight beats and schedules a full 8/4 measure before repeating', async () => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove({ timeSig: [8, 4], tempo: 120, countIn: true, repeats: [2], loop: false })
  g.voices.hh[31] = 2
  const scheduled: PracticeSlot[] = []
  playback.setOnScheduledStep((slot) => scheduled.push(slot))
  await playback.play(g)
  const steps = fake.events.filter(([, e]) => e.kind === 'step')
  expect(fake.events.filter(([, e]) => e.kind === 'count')).toHaveLength(8)
  expect(steps).toHaveLength(64)
  expect(Number(steps[0][0])).toBe(4)
  expect(Number(steps[32][0])).toBe(8)
  expect(Number(fake.events.find(([, e]) => e.kind === 'end')![0])).toBe(12)
  fake.callback!(7.875, steps[31][1])
  expect(scheduled[0]).toMatchObject({ step: 31, pass: 1, notes: [{ voiceId: 'hh', midi: 46 }] })
  playback.stop()
  wrapper.unmount()
})

it.each([6, 16] as const)(
  'places eight metronome clicks at division %i in 8/4',
  async (division) => {
    const { playback, wrapper } = mountPlayback()
    const g = emptyGroove({ timeSig: [8, 4], tempo: 120, division, metronome: true, loop: false })
    await playback.play(g)
    for (const [time, event] of fake.events) {
      if (event.kind !== 'end') fake.callback!(Number(time), event)
    }
    const clicks = fake.trigger.mock.calls.sort((a, b) => a[2] - b[2])
    expect(clicks.map((call) => call[2])).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5])
    expect(clicks.map((call) => call[0])).toEqual(['C6', ...new Array(7).fill('G5')])
    playback.stop()
    wrapper.unmount()
  },
)

it('plays and grades the grace stroke before a flam without shifting the rest of the chord', async () => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove({ tempo: 120 })
  g.voices.sn[0] = 4
  g.voices.kk[0] = 1
  const slots: PracticeSlot[] = []
  playback.setOnScheduledStep((s) => slots.push(s))
  await playback.play(g)
  fake.callback!(10, fake.events[0][1])
  expect(slots).toHaveLength(2)
  expect(slots[0].atSec).toBeCloseTo(9.972)
  expect(slots[0].notes).toEqual([{ voiceId: 'sn', midi: 38 }])
  expect(slots[1].atSec).toBe(10)
  expect(slots[1].notes).toEqual([
    { voiceId: 'sn', midi: 38 },
    { voiceId: 'kk', midi: 36 },
  ])
  expect(fake.trigger.mock.calls[0][1]).toBeCloseTo(9.972)
  expect(fake.trigger.mock.calls[0][2]).toBeLessThan(fake.trigger.mock.calls[2][2])
  playback.stop()
  wrapper.unmount()
})

it('anchors a capture to the audible click once, without grading, drum playback or stale events', async () => {
  const { playback, wrapper } = mountPlayback()
  const anchor = vi.fn()
  const grader = vi.fn()
  playback.setOnScheduledStep(grader)
  const g = emptyGroove({ metronome: true })
  g.voices.kk[0] = 1
  await playback.play(g, { onCaptureStart: anchor })
  const downbeat = fake.events[0][1]
  fake.callback!(10, downbeat)
  fake.callback!(12, downbeat)
  playback.stop()
  fake.callback!(14, downbeat)
  expect(anchor.mock.calls).toEqual([[10]])
  expect(grader).not.toHaveBeenCalled()
  expect(fake.trigger.mock.calls.map(([note]) => note)).toEqual(['C6', 'C6'])
  wrapper.unmount()
})
