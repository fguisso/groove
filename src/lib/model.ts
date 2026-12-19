import { VOICE_BY_ID, VOICE_IDS, type VoiceId } from './voices'

export type HatValue = 0 | 1 | 2 | 3 | 4
export type NoteValue = 0 | 1 | 2 | 3
export type Sticking = '-' | 'R' | 'L' | 'B'

export const HAT_STATES: HatValue[] = [0, 1, 2, 3, 4]
export const NOTE_STATES: NoteValue[] = [0, 1, 2, 3]
export const STICK_STATES: Sticking[] = ['-', 'R', 'L', 'B']

export type Division = 4 | 6 | 8 | 12 | 16 | 24 | 32
export const DIVISIONS: Division[] = [4, 6, 8, 12, 16, 24, 32]

// Voice cells keyed by voice id. hh, sn, kk are always pre-allocated for the
// editor; toms/ride are populated on demand.
export type DefaultVoiceId = 'hh' | 'sn' | 'kk'
export type Voices = Record<DefaultVoiceId, number[]> & Partial<Record<VoiceId, number[]>>

// Upper bound on a single measure's repeat count. 16 is what four bits hold,
// which is what the codec spends per measure.
export const MAX_REPEAT = 16

export interface Groove {
  v: 1
  title?: string
  author?: string
  timeSig: [number, number]
  division: Division
  measures: number
  tempo: number
  swing: number
  metronome: boolean
  countIn: boolean
  loop: boolean
  voices: Voices
  sticking: Sticking[]
  // How many times each measure sounds before the next one starts. Always
  // `measures` long, every entry 1..MAX_REPEAT; 1 means no repeat.
  repeats: number[]
}

export function normalizeRepeats(repeats: number[] | undefined, measures: number): number[] {
  const out: number[] = new Array(Math.max(0, measures)).fill(1)
  if (!repeats) return out
  for (let i = 0; i < out.length; i++) {
    const r = Math.round(repeats[i] ?? 1)
    if (!Number.isFinite(r)) continue
    out[i] = Math.max(1, Math.min(MAX_REPEAT, r))
  }
  return out
}

type GridSize = Pick<Groove, 'division'> & Partial<Pick<Groove, 'timeSig'>>

export function isEightFour(g: Partial<Pick<Groove, 'timeSig'>>): boolean {
  return g.timeSig?.[0] === 8 && g.timeSig[1] === 4
}

// Division counts cells per whole note. Older callers without a signature use 4/4.
export function stepsPerMeasure(g: GridSize): number {
  return isEightFour(g) ? 2 * g.division : g.division
}

export function stepCount(g: GridSize & Pick<Groove, 'measures'>): number {
  return stepsPerMeasure(g) * g.measures
}

const DEFAULT_VOICES: VoiceId[] = ['hh', 'sn', 'kk']

export function emptyGroove(overrides: Partial<Groove> = {}): Groove {
  const division: Division = overrides.division ?? 16
  const measures = overrides.measures ?? 1
  const n = stepCount({ division, measures, timeSig: overrides.timeSig })
  const voices: Partial<Record<VoiceId, number[]>> = {}
  for (const id of DEFAULT_VOICES) {
    voices[id] = overrides.voices?.[id] ?? new Array(n).fill(0)
  }
  for (const id of VOICE_IDS) {
    if (DEFAULT_VOICES.includes(id)) continue
    if (overrides.voices?.[id]) voices[id] = overrides.voices[id]
  }
  return {
    v: 1,
    title: overrides.title ?? '',
    author: overrides.author ?? '',
    timeSig: overrides.timeSig ?? [4, 4],
    division,
    measures,
    tempo: overrides.tempo ?? 90,
    swing: overrides.swing ?? 0,
    metronome: overrides.metronome ?? false,
    countIn: overrides.countIn ?? false,
    loop: overrides.loop ?? true,
    voices: voices as Voices,
    sticking: overrides.sticking ?? new Array(n).fill('-'),
    repeats: normalizeRepeats(overrides.repeats, measures),
  }
}

export interface PartialGroove extends Omit<Groove, 'voices' | 'repeats'> {
  voices: Partial<Record<VoiceId, number[]>>
  repeats?: number[]
}

export function resizeArrays(g: Groove | PartialGroove): Groove {
  const n = stepCount(g)
  const voices: Partial<Record<VoiceId, number[]>> = {}
  for (const id of VOICE_IDS) {
    const arr = g.voices[id]
    if (!arr) continue
    if (arr.length === n) voices[id] = arr
    else if (arr.length < n) voices[id] = [...arr, ...new Array(n - arr.length).fill(0)]
    else voices[id] = arr.slice(0, n)
  }
  for (const id of DEFAULT_VOICES) {
    if (!voices[id]) voices[id] = new Array(n).fill(0)
  }
  const sticking =
    g.sticking.length === n
      ? g.sticking
      : g.sticking.length < n
        ? [...g.sticking, ...new Array(n - g.sticking.length).fill('-' as Sticking)]
        : g.sticking.slice(0, n)
  return {
    ...g,
    voices: voices as Voices,
    sticking,
    repeats: normalizeRepeats(g.repeats, g.measures),
  }
}

export function hasSecondHalfContent(g: Groove): boolean {
  const width = stepsPerMeasure(g)
  const inSecondHalf = (i: number) => i % width >= g.division
  return (
    g.sticking.some((value, i) => value !== '-' && inSecondHalf(i)) ||
    Object.values(g.voices).some((lane) => lane.some((value, i) => value !== 0 && inSecondHalf(i)))
  )
}

export function changeMeter(g: Groove, beats: 4 | 8): Groove {
  const timeSig: Groove['timeSig'] = [beats, 4]
  const before = stepsPerMeasure(g)
  const after = stepsPerMeasure({ division: g.division, timeSig })
  // Resize each bar independently so the next bar never moves into beats 5 to 8.
  function reflow<T>(lane: T[], empty: T): T[] {
    const out = new Array<T>(after * g.measures).fill(empty)
    for (let m = 0; m < g.measures; m++) {
      for (let i = 0; i < Math.min(before, after); i++) {
        out[m * after + i] = lane[m * before + i]
      }
    }
    return out
  }
  const voices = { ...g.voices }
  for (const id of VOICE_IDS) {
    const lane = g.voices[id]
    if (lane) voices[id] = reflow(lane, 0)
  }
  return { ...g, timeSig, voices, sticking: reflow(g.sticking, '-') }
}

export function cycleHat(v: HatValue): HatValue {
  return ((v + 1) % 5) as HatValue
}
export function cycleNote(v: NoteValue): NoteValue {
  return ((v + 1) % 4) as NoteValue
}
export function cycleSticking(v: Sticking): Sticking {
  const i = STICK_STATES.indexOf(v)
  return STICK_STATES[(i + 1) % STICK_STATES.length]
}

export function cycleVoiceCell(voiceId: VoiceId, current: number): number {
  const v = VOICE_BY_ID[voiceId]
  return (current + 1) % v.states.length
}
