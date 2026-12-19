import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import GrooveGrid from '@/components/groove/GrooveGrid.vue'
import { decode, encode } from '@/lib/codec'
import {
  DIVISIONS,
  emptyGroove,
  hasSecondHalfContent,
  stepCount,
  stepsPerMeasure,
} from '@/lib/model'
import { expandTimeline, playedStepCount } from '@/lib/playback-order'
import { applyPreset, PRESETS } from '@/lib/presets'
import { renderScore } from '@/lib/vex-builder'
import { useGrooveStore } from '@/stores/groove'

beforeEach(() => setActivePinia(createPinia()))

describe('time signature', () => {
  it('defaults to 4/4 and retains the original URL after switching back', () => {
    const store = useGrooveStore()
    expect(store.groove.timeSig).toEqual([4, 4])
    const payload = 'BFAAAEQBJAcggggggggAgACAQQAEAA'
    store.replace(decode(payload)!)
    store.setMeter(8)
    expect(store.groove.voices.hh.slice(16)).toEqual(new Array(16).fill(0))
    store.setMeter(4)
    expect(encode(store.groove)).toBe(payload)
  })

  it('extends each measure independently, including optional voices and sticking', () => {
    const store = useGrooveStore()
    const g = emptyGroove({ division: 4, measures: 2, repeats: [2, 3] })
    g.voices.kk[3] = 1
    g.voices.ride = [0, 0, 0, 0, 2, 0, 0, 1]
    g.sticking[4] = 'L'
    store.replace(g)
    store.setSelectedMeasure(1)
    store.setMeter(8)
    expect(store.groove.voices.kk[3]).toBe(1)
    expect(store.groove.voices.ride).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0])
    expect(store.groove.sticking[8]).toBe('L')
    expect(store.groove.repeats).toEqual([2, 3])
    expect(store.selectedMeasure).toBe(1)
    expect(hasSecondHalfContent(store.groove)).toBe(false)
    store.setCell('crash', 15, 1)
    expect(hasSecondHalfContent(store.groove)).toBe(true)
    store.setMeter(4)
    expect(store.groove.sticking).toEqual(g.sticking)
    expect(store.groove.voices.ride).toEqual(g.voices.ride)
    store.undo()
    expect(store.groove.voices.crash?.[15]).toBe(1)
    store.redo()
    expect(store.groove.timeSig).toEqual([4, 4])
  })

  it.each(DIVISIONS)('round-trips both halves of each 8/4 bar at division %i', (division) => {
    const g = emptyGroove({
      division,
      timeSig: [8, 4],
      measures: 2,
      repeats: [2, 1],
      title: 'Test',
    })
    expect(stepsPerMeasure(g)).toBe(2 * division)
    expect(stepCount(g)).toBe(4 * division)
    g.sticking[4 * division - 1] = 'B'
    expect(hasSecondHalfContent(g)).toBe(true)
    g.voices.sn[2 * division - 1] = 2
    g.voices.hh[4 * division - 1] = 3
    expect(decode(encode(g))).toEqual(g)
    const track = expandTimeline(g)
    expect(playedStepCount(g)).toBe(6 * division)
    expect(track).toHaveLength(6 * division)
    expect(track[2 * division]).toEqual({ step: 0, pass: 2, measure: 0 })
    expect(track[4 * division]).toEqual({ step: 2 * division, pass: 1, measure: 1 })
    const score = renderScore(document.createElement('div'), g, { width: 980 })
    expect(score.measureBounds).toHaveLength(2)
    expect(score.stepMarkers).toHaveLength(4 * division)
    expect(score.stepMarkers.every((marker) => Number.isFinite(marker.x))).toBe(true)
    const bar = score.measureBounds[1]
    const last = score.stepMarkers.at(-1)!
    expect(last.x).toBeGreaterThan(bar.x + bar.width * 0.8)
    expect(last.x + last.width).toBeLessThan(bar.x + bar.width)
  })

  it('keeps all eight beat groups spaced across a dense 32nd-note grid', () => {
    const g = emptyGroove({ division: 32, timeSig: [8, 4] })
    g.voices.hh = g.voices.hh.map((_, i) => (i % 2 === 0 ? 1 : 0))
    g.voices.kk[3] = 1
    const { stepMarkers } = renderScore(document.createElement('div'), g, { width: 1150 })
    for (let i = 8; i < 64; i += 8) {
      expect(stepMarkers[i].x - stepMarkers[i - 8].x).toBeGreaterThan(100)
    }
  })

  it.each(PRESETS)('tiles $label only in the selected 8/4 bar', (preset) => {
    const original = applyPreset(emptyGroove(), preset, 0)
    const g = emptyGroove({ timeSig: [8, 4], measures: 2 })
    g.voices.hh[31] = 3
    const result = applyPreset(g, preset, 1)
    expect(result.droppedNotes).toBe(0)
    expect(result.voices.hh?.[31]).toBe(3)
    for (const { voice } of preset.lanes) {
      const pattern = original.voices[voice]!
      expect(result.voices[voice]?.slice(32)).toEqual([...pattern, ...pattern])
    }
  })

  it('labels all eight beats and edits the last cell of the selected bar', async () => {
    const store = useGrooveStore()
    store.setMeter(8)
    store.setMeasures(2)
    store.setSelectedMeasure(1)
    const wrapper = mount(GrooveGrid)
    expect(wrapper.findAll('.beat-ruler span').map((el) => el.text())).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
    ])
    expect(wrapper.findAll('[data-voice="hh"]')).toHaveLength(32)
    expect(wrapper.findAll('[data-voice="hh"].beat')).toHaveLength(8)
    await wrapper.get('[data-voice="hh"][data-step="63"]').trigger('click')
    expect(store.groove.voices.hh[63]).toBe(1)
    expect(store.groove.voices.hh[31]).toBe(0)
    wrapper.unmount()
  })
})
