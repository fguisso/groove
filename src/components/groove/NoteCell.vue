<script setup lang="ts">
import { computed } from 'vue'
import { cn } from '@/lib/utils'
import { VOICE_BY_ID, type VoiceId } from '@/lib/voices'
import type { LiveMarkerGrade } from '@/stores/midi'
import { FULL_STRENGTH, type CaughtNote } from '@/lib/midi-catch'
import { GRADE_LABELS } from '@/lib/midi-practice'

const props = defineProps<{
  value: number
  kind: 'hat' | 'note' | 'sticking'
  voiceId?: VoiceId
  active?: boolean
  beat?: boolean
  downbeat?: boolean
  beatStart?: boolean
  label?: string
  liveHit?: boolean
  caught?: CaughtNote
  liveMarker?: LiveMarkerGrade
  // The active brush cannot paint this lane (a sticking brush over a note lane,
  // or "open" over a snare). Dimmed and non-interactive so a tap that would do
  // nothing never looks like it should have worked.
  inertLane?: boolean
}>()

const cellValue = computed(() => props.caught?.state ?? props.value)
const symbol = computed(() => {
  if (props.kind === 'sticking') return props.label ?? ''
  if (props.voiceId) {
    return VOICE_BY_ID[props.voiceId].states[cellValue.value]?.symbol ?? ''
  }
  if (props.kind === 'hat') {
    return (
      ({ 0: '', 1: 'x', 2: 'o', 3: 'X', 4: 'f' } as Record<number, string>)[cellValue.value] ?? ''
    )
  }
  return ({ 0: '', 1: '●', 2: '◆', 3: '○' } as Record<number, string>)[cellValue.value] ?? ''
})

const filled = computed(() => cellValue.value !== 0 && props.kind !== 'sticking')
const accent = computed(() => {
  if (props.kind === 'sticking') return false
  if (props.voiceId) {
    return !!VOICE_BY_ID[props.voiceId].states[cellValue.value]?.articulation
  }
  return (
    (props.kind === 'hat' && cellValue.value === 3) ||
    (props.kind === 'note' && cellValue.value === 2)
  )
})

const liveMarkerClass = computed(() => {
  switch (props.liveMarker) {
    case 'perfect':
      return 'live-marker live-marker-perfect'
    case 'early':
      return 'live-marker live-marker-early'
    case 'late':
      return 'live-marker live-marker-late'
    case 'wrong-voice':
      return 'live-marker live-marker-wrong-voice'
    case 'wrong-articulation':
      return 'live-marker live-marker-wrong-voice'
    case 'missed':
      return 'live-marker live-marker-missed'
    case 'extra':
      return 'live-marker live-marker-extra'
    default:
      return ''
  }
})
</script>

<template>
  <button
    type="button"
    :disabled="inertLane"
    :style="caught ? { opacity: caught.strength / FULL_STRENGTH } : undefined"
    :title="
      caught
        ? `MIDI Catch · ${caught.strength}/${FULL_STRENGTH}`
        : liveMarker
          ? GRADE_LABELS[liveMarker]
          : undefined
    "
    :class="
      cn(
        'led-cell h-9 w-full select-none text-[11px] font-mono font-semibold',
        'flex items-center justify-center',
        beat && 'beat',
        beatStart && !downbeat && 'cell-gap',
        beatStart && downbeat && 'cell-gap-lg',
        filled && 'filled',
        filled && accent && 'accent',
        active && 'active-step',
        liveHit && 'live-hit',
        inertLane && 'inert-lane',
        liveMarkerClass,
      )
    "
  >
    <span>{{ symbol }}</span>
  </button>
</template>
