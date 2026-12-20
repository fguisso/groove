import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MeasureTabs from '@/components/groove/MeasureTabs.vue'
import { decode, encode } from '@/lib/codec'
import { emptyGroove, stepsPerMeasure } from '@/lib/model'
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
