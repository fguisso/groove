import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MeasureTabs from '@/components/groove/MeasureTabs.vue'
import { decode, encode } from '@/lib/codec'
import { buildMidi } from '@/lib/export-midi'
import { emptyGroove, stepsPerMeasure } from '@/lib/model'
import { renderScore } from '@/lib/vex-builder'
import { stateForBrush, voicesForBrush } from '@/lib/voices'
import { useGrooveStore } from '@/stores/groove'

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.restoreAllMocks())

describe('removing a measure', () => {
  it.each([4, 8])(
    'cuts only the selected middle bar in %i/4 and restores it with undo',
    (beats) => {
      const store = useGrooveStore()
      const g = emptyGroove({ timeSig: [beats, 4], measures: 3, repeats: [2, 3, 4] })
      const width = stepsPerMeasure(g)
      g.voices.sn[width - 1] = 1
      g.voices.sn[width] = 2
      g.voices.sn[2 * width] = 3
      g.voices.t1 = new Array(width * 3).fill(0)
      g.voices.t1[3 * width - 1] = 2
      g.sticking[width + 1] = 'R'
      g.sticking[2 * width + 1] = 'L'
      const original = encode(g)
      store.replace(g)
      store.setSelectedMeasure(1)
      store.removeMeasure()
      expect(store.selectedMeasure).toBe(1)
      expect(store.groove.repeats).toEqual([2, 4])
      expect(store.groove.voices.sn.slice(width - 1, width + 1)).toEqual([1, 3])
      expect(store.groove.voices.t1).toHaveLength(2 * width)
      expect(store.groove.voices.t1?.at(-1)).toBe(2)
      expect(store.groove.sticking[width + 1]).toBe('L')
      expect(decode(encode(store.groove))).toEqual(store.groove)
      store.undo()
      expect(encode(store.groove)).toBe(original)
      store.redo()
      expect(store.groove.measures).toBe(2)
    },
  )

  it('removes an accidental blank bar immediately and keeps the final bar', async () => {
    const store = useGrooveStore()
    const confirm = vi.spyOn(window, 'confirm')
    const wrapper = mount(MeasureTabs)
    await wrapper.get('[aria-label="Add measure"]').trigger('click')
    await wrapper.get('[aria-label="Remove measure 2"]').trigger('click')
    expect(confirm).not.toHaveBeenCalled()
    expect(store.selectedMeasure).toBe(0)
    expect(wrapper.get('[aria-label="Remove measure 1"]').attributes('disabled')).toBeDefined()
    store.removeMeasure()
    expect(store.groove.measures).toBe(1)
    wrapper.unmount()
  })

  it('allows cancelling deletion of a bar with only sticking', async () => {
    const store = useGrooveStore()
    store.replace(emptyGroove({ measures: 2 }))
    store.groove.sticking[1] = 'B'
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    const wrapper = mount(MeasureTabs)
    const button = wrapper.get('[aria-label="Remove measure 1"]')
    await button.trigger('click')
    expect(store.canUndo).toBe(false)
    await button.trigger('click')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(store.groove.measures).toBe(1)
    wrapper.unmount()
  })
})

describe('flams', () => {
  it('supports snare and toms and retains the old URL when erased', () => {
    const store = useGrooveStore()
    const original = 'BFAAAEQBJAcggggggggAgACAQQAEAA'
    store.replace(decode(original)!)
    expect(voicesForBrush('flam')).toEqual(['sn', 't1', 't2', 't3'])
    store.setBrush({ kind: 'state', value: 'flam' })
    expect(store.brushValueFor('kk', 1)).toBeNull()
    store.setCell('sn', 1, store.brushValueFor('sn', 1)!)
    expect(store.brushValueFor('sn', 1)).toBe(0)
    store.setCell('sn', 1, 0)
    expect(encode(store.groove)).toBe(original)
  })

  it.each([4, 8])('round-trips grace chords, repeats and sticking in %i/4', (beats) => {
    const g = emptyGroove({ timeSig: [beats, 4], repeats: [3], title: 'Flams' })
    const width = stepsPerMeasure(g)
    g.sticking[0] = 'R'
    g.voices.hh[1] = 4
    g.voices.kk[0] = 1
    for (const id of voicesForBrush('flam')) {
      g.voices[id] = new Array(width).fill(0)
      g.voices[id]![0] = stateForBrush(id, 'flam')!
      g.voices[id]![width - 1] = 3
    }
    expect(decode(encode(g))).toEqual(g)
    const score = renderScore(document.createElement('div'), g)
    expect(score.stepMarkers).toHaveLength(width)
    expect(score.svg?.querySelectorAll('.vf-notehead').length).toBeGreaterThanOrEqual(13)
  })

  it('exports a quieter stroke before each main hit, even at tick zero and on repeats', () => {
    const g = emptyGroove({ tempo: 120, repeats: [2] })
    g.voices.sn[0] = g.voices.sn[4] = stateForBrush('sn', 'flam')!
    const notes = buildMidi(g).tracks[0].notes
    expect(notes).toHaveLength(8)
    expect(notes[0].time).toBe(0)
    for (let i = 0; i < notes.length; i += 2) {
      expect(notes[i].velocity).toBeLessThan(notes[i + 1].velocity)
      expect(notes[i + 1].time - notes[i].time).toBeCloseTo(0.028, 2)
      expect(notes[i].time + notes[i].duration).toBeLessThan(notes[i + 1].time)
    }
    expect(notes[3].time).toBeCloseTo(0.5)
    expect(notes[5].time).toBeCloseTo(2)
  })
})
