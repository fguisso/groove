import { stepCount, type Groove } from './model'
import { FLAM_VELOCITY, VOICES, type VoiceId } from './voices'

export interface DrumHit {
  note: { voiceId: VoiceId; midi: number }
  sample: string
  velocity: number
  grace: boolean
}

// Index by written step so repeats can reuse both the plan and the decoded audio.
export function drumTrack(g: Groove): DrumHit[][] {
  const track = Array.from({ length: stepCount(g) }, (): DrumHit[] => [])
  for (const voice of VOICES) {
    const cells = g.voices[voice.id]
    if (!cells) continue
    for (let i = 0; i < track.length; i++) {
      const state = voice.states[cells[i]]
      if (!state?.brush || state.midi == null || state.velocity == null) continue
      const note = { voiceId: voice.id, midi: state.midi }
      if (state.brush === 'flam') {
        track[i].push({
          note,
          sample: voice.sample + '-ghost',
          velocity: FLAM_VELOCITY,
          grace: true,
        })
      }
      const suffix = state.brush === 'normal' || state.brush === 'flam' ? '' : '-' + state.brush
      track[i].push({ note, sample: voice.sample + suffix, velocity: state.velocity, grace: false })
    }
  }
  return track
}

interface Stroke {
  source: AudioBufferSourceNode
  gain: GainNode
  start: number
}

function fade(stroke: Stroke, at: number) {
  if (stroke.start >= at) {
    stroke.source.stop(at)
    return
  }
  stroke.gain.gain.setTargetAtTime(0, at, 0.003)
  stroke.source.stop(at + 0.018)
}

// Reserve room for the click without delaying the kit relative to the MIDI clock.
// A WaveShaper accepts [-1, 1], so scale the input to accommodate overlapping hits.
const MIX_RANGE = 2
const mixCurve = Float32Array.from({ length: 4097 }, (_, i) => {
  const x = (i / 2048 - 1) * MIX_RANGE
  const excess = Math.abs(x) - 0.65
  return excess <= 0 ? x : Math.sign(x) * (0.65 + 0.17 * Math.tanh(excess / 0.17))
})

export class DrumKit {
  private output: WaveShaperNode
  private buffers = new Map<string, AudioBuffer>()
  private active = new Set<Stroke>()
  private openHat?: Stroke

  constructor(private context: AudioContext) {
    this.output = context.createWaveShaper()
    this.output.curve = mixCurve
    this.output.connect(context.destination)
  }

  async prepare(track: DrumHit[][], signal: AbortSignal) {
    const names = new Set(track.flat().map((hit) => hit.sample))
    await Promise.all(
      Array.from(names, async (name) => {
        if (this.buffers.has(name)) return
        const url = import.meta.env.BASE_URL + 'sounds/big-rusty/' + name + '.wav'
        const response = await fetch(url, { signal })
        if (!response.ok) throw new Error(`Cannot load ${name} (${response.status})`)
        const audio = await this.context.decodeAudioData(await response.arrayBuffer())
        if (!signal.aborted) this.buffers.set(name, audio)
      }),
    )
  }

  play(hit: DrumHit, time: number) {
    if (hit.note.voiceId === 'hh' && this.openHat) {
      fade(this.openHat, time)
      this.openHat = undefined
    }

    // One source per hit lets a flam, a roll or a ringing cymbal overlap itself.
    const source = this.context.createBufferSource()
    source.buffer = this.buffers.get(hit.sample)!
    const gain = this.context.createGain()
    gain.gain.value = (hit.velocity * 0.8) / MIX_RANGE
    source.connect(gain)
    gain.connect(this.output)
    const stroke = { source, gain, start: time }
    this.active.add(stroke)
    if (hit.sample === 'hat-open') this.openHat = stroke
    source.onended = () => {
      this.active.delete(stroke)
      if (this.openHat === stroke) this.openHat = undefined
      source.disconnect()
      gain.disconnect()
    }
    source.start(time)
  }

  dispose() {
    this.stop()
    this.output.disconnect()
    this.buffers.clear()
  }

  stop() {
    const now = this.context.currentTime
    for (const stroke of this.active) fade(stroke, now)
    this.active.clear()
    this.openHat = undefined
  }
}
