import { stepsPerMeasure, type Groove } from './model'
import { VOICE_BY_ID, type VoiceId } from './voices'

export const FULL_STRENGTH = 3

export interface CaughtNote {
  voiceId: VoiceId
  step: number
  state: number
  strength: number
  lastPass: number
}

export class MidiTake {
  readonly notes = new Map<string, CaughtNote>()
  readonly width: number
  readonly offset: number
  readonly stepSec: number
  startSec: number | null = null

  constructor(
    readonly groove: Groove,
    readonly measure: number,
  ) {
    this.width = stepsPerMeasure(groove)
    this.offset = measure * this.width
    this.stepSec = ((60 / groove.tempo) * groove.timeSig[0]) / this.width
  }

  hit(voiceId: VoiceId, rawNote: number, atSec: number) {
    if (this.startSec == null || !Number.isFinite(atSec)) return
    // Round before wrapping so a slightly early downbeat lands on the next pass.
    const position = Math.round((atSec - this.startSec) / this.stepSec)
    if (position < 0) return
    const step = this.offset + (position % this.width)
    if (this.groove.voices[voiceId]?.[step]) return
    const pass = Math.floor(position / this.width)
    const key = `${voiceId}-${step}`
    const previous = this.notes.get(key)
    if (previous && previous.lastPass >= pass) return
    const states = VOICE_BY_ID[voiceId].states
    // The first matching state is the ordinary strike, including open and pedal hats.
    // Input-only aliases such as a rim shot use the lane's normal strike.
    const state = Math.max(
      1,
      states.findIndex((s) => s.midi === rawNote),
    )
    const strength = previous?.state === state ? Math.min(FULL_STRENGTH, previous.strength + 1) : 1
    this.notes.set(key, { voiceId, step, state, lastPass: pass, strength })
  }
}
