<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useGrooveStore } from '@/stores/groove'
import { useMidiStore } from '@/stores/midi'
import { renderScore, type MeasureBounds, type StepMarker } from '@/lib/vex-builder'
import type { VoiceId } from '@/lib/voices'
import { stepsPerMeasure } from '@/lib/model'
import { repeatFor } from '@/lib/playback-order'
import { followOffset } from '@/lib/score-layout'
import { useScoreViewStore } from '@/stores/scoreView'
import { resultLabel } from '@/lib/midi-practice'

const props = withDefaults(
  defineProps<{
    activeStep?: number
    activePass?: number
    isPlaying?: boolean
    selectable?: boolean
  }>(),
  { selectable: true, activePass: 1 },
)

const store = useGrooveStore()
const { groove, selectedMeasure } = storeToRefs(store)
const midi = useMidiStore()
const { markers } = storeToRefs(midi)
const hostRoot = ref<HTMLDivElement | null>(null)
const host = ref<HTMLDivElement | null>(null)
const stepMarkers = ref<StepMarker[]>([])
const voiceY = ref<Record<VoiceId, number>>({} as Record<VoiceId, number>)
const measureBounds = ref<MeasureBounds[]>([])
const { followPlayhead } = storeToRefs(useScoreViewStore())
const following = computed(() => props.isPlaying && followPlayhead.value)
const viewportWidth = ref(0)
const scoreWidth = ref(0)
const activeMeasure = computed(() =>
  Math.floor((props.activeStep ?? -1) / stepsPerMeasure(groove.value)),
)
const activeRepeat = computed(() => repeatFor(groove.value, activeMeasure.value))

function availableWidth(): number {
  // The track can be wider than its viewport; never size the score from it.
  const root = hostRoot.value
  if (!root) return 720
  const cs = getComputedStyle(root)
  const padL = parseFloat(cs.paddingLeft) || 0
  const padR = parseFloat(cs.paddingRight) || 0
  return Math.max(0, root.clientWidth - padL - padR)
}

function redraw() {
  if (!host.value) return
  try {
    viewportWidth.value = availableWidth()
    const res = renderScore(host.value, groove.value, {
      width: viewportWidth.value,
      singleRow: following.value,
    })
    stepMarkers.value = res.stepMarkers
    voiceY.value = res.voiceY
    measureBounds.value = res.measureBounds
    scoreWidth.value = Number(res.svg?.getAttribute('width')) || availableWidth()
  } catch (e) {
    console.warn('[score] render failed', e)
  }
}

let ro: ResizeObserver | null = null

onMounted(() => {
  redraw()
  window.addEventListener('resize', redraw)
  if (hostRoot.value && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => redraw())
    ro.observe(hostRoot.value)
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', redraw)
  ro?.disconnect()
})
watch(groove, redraw, { deep: true })

watch(following, () => {
  redraw()
  if (hostRoot.value) hostRoot.value.scrollLeft = 0
})

const marker = computed(() => {
  const i = props.activeStep ?? -1
  if (!props.isPlaying || i < 0 || i >= stepMarkers.value.length) return null
  return stepMarkers.value[i]
})

const trackOffset = computed(() => {
  if (!following.value || !marker.value) return 0
  return followOffset(marker.value.x + marker.value.width / 2, viewportWidth.value)
})

interface MarkerPosition {
  id: number
  x: number
  y: number
  cls: string
  title: string
  symbol: string
}

const markerPositions = computed<MarkerPosition[]>(() => {
  const out: MarkerPosition[] = []
  const latest = new Map<string, (typeof markers.value)[number]>()
  for (const m of markers.value) latest.set(`${m.voiceId}:${m.step}`, m)
  for (const m of latest.values()) {
    const sm = stepMarkers.value[m.step]
    if (!sm) continue
    const y = voiceY.value[m.voiceId]
    if (y == null) continue
    out.push({
      id: m.id,
      title: resultLabel(m),
      symbol:
        m.grade === 'extra'
          ? '+'
          : m.grade === 'missed'
            ? '○'
            : m.grade === 'early'
              ? '‹'
              : m.grade === 'late'
                ? '›'
                : m.grade.startsWith('wrong')
                  ? '◇'
                  : '',
      x: sm.x + sm.width / 2,
      // voiceY is the row-0 baseline; sm.y shifts it down to the step's row.
      y: y + sm.y,
      cls: `score-live-marker score-live-marker--${m.grade}`,
    })
  }
  return out
})

defineExpose({
  getSvg: () => host.value?.querySelector('svg') as SVGSVGElement | null,
})
</script>

<template>
  <div class="min-w-0 space-y-2">
    <span
      v-if="props.isPlaying && activeMeasure >= 0"
      class="text-xs text-muted-foreground tabular"
    >
      Bar {{ activeMeasure + 1 }} / {{ groove.measures }}
      <template v-if="activeRepeat > 1">
        · Pass {{ props.activePass }} / {{ activeRepeat }}</template
      >
    </span>
    <div
      ref="hostRoot"
      class="score-host w-full overflow-x-auto text-center"
      :class="{ 'score-host--following': following, 'score-host--phone-scroll': props.selectable }"
    >
      <div
        class="score-wrap"
        :style="{
          width: scoreWidth + 'px',
          transform: following ? `translateX(${trackOffset}px)` : undefined,
        }"
      >
        <div ref="host" />
        <button
          v-for="(b, m) in measureBounds"
          v-show="props.selectable"
          :key="'mh-' + m"
          type="button"
          class="score-measure-hit"
          :class="{ 'is-selected': !props.isPlaying && m === selectedMeasure }"
          :style="{
            left: b.x + 'px',
            top: b.y + 'px',
            width: b.width + 'px',
            height: b.height + 'px',
          }"
          :disabled="props.isPlaying"
          :aria-label="`Select measure ${m + 1}`"
          @click="store.setSelectedMeasure(m)"
        />
        <div
          v-if="marker"
          class="score-marker"
          :style="{
            left: marker.x + 'px',
            top: marker.y + 'px',
            width: marker.width + 'px',
            height: marker.height + 'px',
          }"
        />
        <div
          v-for="m in markerPositions"
          :key="m.id"
          :class="m.cls"
          :title="m.title"
          :aria-label="m.title"
          role="img"
          :style="{ left: m.x + 'px', top: m.y + 'px' }"
        >
          {{ m.symbol }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.score-wrap {
  position: relative;
  min-width: 100%;
}

.score-wrap :deep(svg) {
  max-width: none;
}

.score-host--following {
  overflow: clip;
}
/* Long arrangements should not push every editor control below the first
   phone screen. Keep the full score available via native vertical scrolling. */
@media (max-width: 639px) {
  .score-host--phone-scroll:not(.score-host--following) {
    max-height: 40svh;
    overflow-y: auto;
  }
}

.score-host--following .score-marker {
  transition: none;
}

.score-marker {
  position: absolute;
  top: 0;
  background: hsl(var(--primary) / 0.22);
  border-left: 1px solid hsl(var(--primary) / 0.6);
  border-right: 1px solid hsl(var(--primary) / 0.6);
  pointer-events: none;
  transition:
    left 60ms linear,
    width 60ms linear;
  border-radius: 2px;
}

.score-measure-hit {
  position: absolute;
  top: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  transition: background 120ms ease-out;
  z-index: 1;
}
.score-measure-hit:hover:not(:disabled) {
  background: hsl(var(--primary) / 0.05);
}
.score-measure-hit.is-selected {
  background: hsl(var(--primary) / 0.08);
  box-shadow: inset 0 -2px 0 0 hsl(var(--primary) / 0.55);
}
.score-measure-hit:disabled {
  cursor: default;
}

/* Live MIDI marker - sits on top of the actual notehead so the user can read
   "I hit this note" at a glance. Semi-transparent on purpose: lets the
   notehead glyph beneath show through, and avoids covering accents/dots. */
.score-live-marker {
  position: absolute;
  width: 18px;
  height: 18px;
  margin-left: -9px;
  margin-top: -9px;
  border-radius: 50%;
  pointer-events: auto;
  display: grid;
  place-items: center;
  font:
    bold 18px/1 ui-monospace,
    monospace;
  color: hsl(var(--foreground));
  animation: score-marker-appear 220ms ease-out;
  z-index: 2;
}
.score-live-marker--perfect {
  background: hsl(160 70% 45% / 0.55);
  box-shadow: 0 0 14px hsl(160 70% 45% / 0.7);
}
.score-live-marker--early {
  background: hsl(200 85% 58% / 0.55);
  box-shadow: 0 0 14px hsl(200 85% 58% / 0.7);
}
.score-live-marker--late {
  background: hsl(28 90% 56% / 0.55);
  box-shadow: 0 0 14px hsl(28 90% 56% / 0.7);
}
.score-live-marker--wrong-voice,
.score-live-marker--wrong-articulation {
  background: hsl(285 65% 55% / 0.3);
}
.score-live-marker--extra {
  background: hsl(var(--destructive) / 0.55);
  box-shadow: 0 0 14px hsl(var(--destructive) / 0.7);
}

.score-live-marker--missed {
  color: hsl(var(--muted-foreground));
  background: hsl(var(--card));
}

@keyframes score-marker-appear {
  0% {
    opacity: 0;
    transform: scale(2.2);
  }
  60% {
    opacity: 1;
    transform: scale(1.2);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
