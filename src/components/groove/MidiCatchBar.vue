<script setup lang="ts">
import { Square } from 'lucide-vue-next'
import { FULL_STRENGTH, type MidiTake } from '@/lib/midi-catch'
import Button from '@/components/ui/Button.vue'

defineProps<{ take: MidiTake; pass: number }>()
const emit = defineEmits<{ (e: 'finish', keep: boolean): void }>()
</script>

<template>
  <section aria-label="MIDI Catch" class="panel sticky top-2 z-20 space-y-2 bg-card p-3">
    <div class="flex flex-wrap items-center gap-3">
      <h2 class="inline-flex items-center gap-2 font-semibold text-sm">
        <span class="h-2.5 w-2.5 rounded-full bg-destructive" />
        MIDI Catch
      </h2>
      <span class="font-mono text-xs tabular">
        Measure {{ take.measure + 1 }} · {{ take.groove.timeSig.join('/') }} ·
        {{ take.groove.tempo }} BPM
      </span>
      <span class="font-mono text-xs text-primary tabular">
        {{
          take.startSec == null
            ? 'Connecting...'
            : `Pass ${pass} · ${take.notes.size} new ${take.notes.size === 1 ? 'note' : 'notes'}`
        }}
      </span>
      <div class="ml-auto flex items-center gap-2">
        <Button variant="outline" @click="emit('finish', false)">Cancel</Button>
        <Button :disabled="take.startSec == null" @click="emit('finish', true)">
          <Square class="h-3 w-3" fill="currentColor" />
          Stop &amp; keep
        </Button>
      </div>
    </div>
    <p class="text-xs text-muted-foreground">
      Play along with the click. New notes brighten over {{ FULL_STRENGTH }} passes. Stop keeps even
      single hits. Existing notes stay in place.
    </p>
  </section>
</template>
