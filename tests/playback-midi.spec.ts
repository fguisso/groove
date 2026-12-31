import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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
  source: vi.fn(() => ({
    buffer: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    onended: null as (() => void) | null,
  })),
  gain: vi.fn(() => ({
    gain: { value: 0, setTargetAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
  output: vi.fn(() => ({
    curve: new Float32Array(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
  decode: vi.fn(async (name: string) => name),
  draw: vi.fn(),
  start: vi.fn(),
}))
vi.mock('tone', () => {
  class Synth {
    volume = { value: 0 }
    toDestination() {
      return this
    }
    dispose() {}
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
    createBufferSource: fake.source,
    createGain: fake.gain,
    createWaveShaper: fake.output,
    decodeAudioData: fake.decode,
    baseLatency: 0.01,
    outputLatency: 0.02,
    getOutputTimestamp: () => ({ contextTime: 10, performanceTime: 1000 }),
  }
  return {
    Part,
    Synth,
    start: async () => {},
    getContext: () => ({ state: 'running', rawContext: raw }),
    getTransport: () => ({ bpm: fake.bpm, start: fake.start, stop() {} }),
    getDraw: () => ({ schedule: fake.draw }),
    Time: (duration: string) => ({
      toSeconds: () => (60 / fake.bpm.value) * (duration === '4t' ? 2 / 3 : 1 / 4),
    }),
    immediate: () => raw.currentTime,
  }
})

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      arrayBuffer: async () => url.split('/').pop(),
    })),
  )
})

afterEach(() => {
  fake.bpm.value = 122
  vi.unstubAllGlobals()
  vi.clearAllMocks()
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
  const sources = fake.source.mock.results.map(({ value }) => value)
  expect(sources.map((s) => s.buffer)).toEqual(['snare-ghost.wav', 'snare.wav', 'kick.wav'])
  expect(sources[0].start.mock.calls[0][0]).toBeCloseTo(9.972)
  expect(sources[1].start).toHaveBeenCalledWith(10)
  expect(sources[2].start).toHaveBeenCalledWith(10)
  expect(fake.gain.mock.results[0].value.gain.value).toBeLessThan(
    fake.gain.mock.results[1].value.gain.value,
  )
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
  expect(fetch).not.toHaveBeenCalled()
  expect(fake.source).not.toHaveBeenCalled()
  expect(anchor.mock.calls).toEqual([[10]])
  expect(grader).not.toHaveBeenCalled()
  expect(fake.trigger.mock.calls.map(([note]) => note)).toEqual(['C6', 'C6'])
  wrapper.unmount()
})

it('decodes only used samples once and lets repeated hits overlap', async () => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove({ repeats: [3] })
  g.voices.sn[0] = g.voices.sn[1] = 1
  await playback.play(g)
  fake.callback!(10.25, fake.events[0][1])
  fake.callback!(10.375, fake.events[1][1])
  const [first, second] = fake.source.mock.results.map(({ value }) => value)
  expect(first.buffer).toBe('snare.wav')
  expect(second).not.toBe(first)
  expect(first.stop).not.toHaveBeenCalled()
  first.onended()
  expect(first.disconnect).toHaveBeenCalledOnce()
  playback.stop()
  expect(first.stop).not.toHaveBeenCalled()
  expect(second.stop).toHaveBeenCalledWith(10.2)
  g.voices.kk[1] = 2
  await playback.play(g)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fake.decode.mock.calls).toEqual([['snare.wav'], ['kick-accent.wav']])
  wrapper.unmount()
})

it.each([1, 3, 4])('cuts an open hat on the scheduled time of hi-hat state %i', async (state) => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove()
  g.voices.hh[0] = 2
  g.voices.hh[2] = state
  g.voices.sn[1] = 1
  await playback.play(g)
  fake.callback!(10.3, fake.events[0][1])
  fake.callback!(10.425, fake.events[1][1])
  const open = fake.source.mock.results[0].value
  expect(open.stop).not.toHaveBeenCalled()
  fake.callback!(10.55, fake.events[2][1])
  expect(fake.gain.mock.results[0].value.gain.setTargetAtTime).toHaveBeenCalledWith(
    0,
    10.55,
    expect.any(Number),
  )
  expect(open.stop.mock.calls[0][0]).toBeCloseTo(10.568)
  expect(fake.source.mock.results[1].value.stop).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('allows a final crash to decay naturally but fades it when leaving the view', async () => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove({ loop: false })
  g.voices.crash = [1]
  await playback.play(g)
  fake.callback!(10, fake.events[0][1])
  const crash = fake.source.mock.results[0].value
  fake.callback!(10.2, fake.events.at(-1)![1])
  fake.draw.mock.calls.at(-1)![0]()
  expect(playback.isPlaying.value).toBe(false)
  expect(crash.stop).not.toHaveBeenCalled()
  wrapper.unmount()
  expect(crash.stop).toHaveBeenCalledOnce()
})

it.each(['stop', 'unmount'])('prevents late playback after %s during decoding', async (action) => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove()
  g.voices.kk[0] = 1
  let finish!: (name: string) => void
  fake.decode.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const started = playback.play(g)
  await vi.waitFor(() => expect(fake.decode).toHaveBeenCalledOnce())
  expect(playback.isLoading.value).toBe(true)
  expect(fake.start).not.toHaveBeenCalled()
  if (action === 'stop') playback.stop()
  else wrapper.unmount()
  finish('kick.wav')
  expect(await started).toBe(false)
  expect(playback.isPlaying.value).toBe(false)
  expect(playback.isLoading.value).toBe(false)
  expect(playback.kitError.value).toBe('')
  expect(fake.start).not.toHaveBeenCalled()
  if (action === 'stop') wrapper.unmount()
})

it.each(['fetch', 'decode'])(
  'keeps the transport stopped after a %s error and retries on Play',
  async (failure) => {
    const { playback, wrapper } = mountPlayback()
    const g = emptyGroove()
    g.voices.kk[0] = 1
    if (failure === 'fetch')
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }))
    else fake.decode.mockRejectedValueOnce(new Error('invalid WAV'))
    expect(await playback.play(g)).toBe(false)
    expect(playback.kitError.value).toContain('Play')
    expect(playback.isLoading.value).toBe(false)
    expect(fake.start).not.toHaveBeenCalled()
    expect(await playback.play(g)).toBe(true)
    expect(playback.kitError.value).toBe('')
    expect(fake.start).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  },
)

it('keeps ordinary hits linear and leaves room for a click on loud chords', async () => {
  const { playback, wrapper } = mountPlayback()
  const g = emptyGroove()
  g.voices.sn[0] = 2
  await playback.play(g)
  fake.callback!(11, fake.events[0][1])
  const output = fake.output.mock.results[0].value
  expect(fake.gain.mock.results[0].value.connect).toHaveBeenCalledWith(output)
  const curve = output.curve
  const center = (curve.length - 1) / 2
  expect(curve[center]).toBe(0)
  expect(curve[center * 1.25]).toBeCloseTo(0.5)
  expect(curve[0]).toBeCloseTo(-0.82)
  expect(curve.at(-1)).toBeCloseTo(0.82)
  wrapper.unmount()
  expect(output.disconnect).toHaveBeenCalledOnce()
})
