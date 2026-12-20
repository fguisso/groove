import { Midi } from '@tonejs/midi'
import { stepsPerMeasure, type Groove } from './model'
import { expandTimeline } from './playback-order'
import { FLAM_VELOCITY, flamLead, VOICES } from './voices'

function stepDurationSec(g: Groove): number {
  const beatsPerSec = g.tempo / 60
  const stepsPerBeat = stepsPerMeasure(g) / g.timeSig[0]
  return 1 / (beatsPerSec * stepsPerBeat)
}

export function buildMidi(g: Groove) {
  const midi = new Midi()
  midi.header.setTempo(g.tempo)
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: g.timeSig })
  const track = midi.addTrack()
  track.channel = 9 // GM drum channel (0-indexed)
  track.name = g.title || 'Groove'

  const step = stepDurationSec(g)
  const dur = step * 0.9
  // Repeats are written out rather than left implicit: a MIDI file has no
  // repeat sign, so the export has to sound like the app does.
  const slots = expandTimeline(g)

  for (const voice of VOICES) {
    const arr = g.voices[voice.id]
    if (!arr) continue
    for (let i = 0; i < slots.length; i++) {
      const state = arr[slots[i].step] ?? 0
      if (state === 0) continue
      const def = voice.states[state]
      if (!def || def.midi == null || def.velocity == null) continue
      let time = step * i
      if (def.brush === 'flam') {
        const lead = flamLead(step)
        // A MIDI file has no negative ticks. Leave space for a grace note at tick zero.
        time = Math.max(time, lead)
        track.addNote({
          midi: def.midi,
          time: time - lead,
          duration: lead * 0.7,
          velocity: FLAM_VELOCITY,
        })
      }
      const next = slots[i + 1]
      const beforeFlam = next && voice.states[arr[next.step]]?.brush === 'flam'
      track.addNote({
        midi: def.midi,
        time,
        duration: Math.min(dur, (i + 1) * step - time - (beforeFlam ? flamLead(step) : 0)),
        velocity: def.velocity,
      })
    }
  }

  return midi
}

export async function exportMidi(g: Groove) {
  const midi = buildMidi(g)
  const blob = new Blob([midi.toArray()], { type: 'audio/midi' })
  download(blob, `${(g.title || 'groove').replace(/\s+/g, '_')}.mid`)
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
