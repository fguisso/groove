import { expect, it } from 'vitest'
import { drumTrack } from '@/lib/drum-kit'
import { emptyGroove } from '@/lib/model'
import { VOICES } from '@/lib/voices'

it('maps every audible brush to a bundled WAV, including all four hi-hat articulations', () => {
  const g = emptyGroove()
  for (const voice of VOICES) g.voices[voice.id] = voice.states.map((_, i) => i)
  const track = drumTrack(g)
  expect(track[0]).toEqual([])
  const strokes = track.flat()
  expect(strokes.filter((s) => s.note.voiceId === 'hh').map((s) => s.sample)).toEqual([
    'hat',
    'hat-open',
    'hat-accent',
    'hat-pedal',
  ])
  expect(strokes.filter((s) => s.grace).map((s) => s.sample)).toEqual([
    'snare-ghost',
    'tom1-ghost',
    'tom2-ghost',
    'floor-ghost',
  ])
  const files = Object.keys(import.meta.glob('/public/sounds/big-rusty/*.wav'))
  const expected = new Set(strokes.map((hit) => '/public/sounds/big-rusty/' + hit.sample + '.wav'))
  expect(expected.size).toBe(24)
  expect(expected).toEqual(new Set(files))
})
