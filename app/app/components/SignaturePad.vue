<script setup lang="ts">
import { PAD, type Stroke } from '#shared/lib/signatures'

// A field to sign in with finger, pen or mouse. The strokes are kept as points, not as a picture:
// the PDF draws them as lines, sharp at any size. Only the positions are recorded, no speed or
// pressure.
const strokes = defineModel<Stroke[]>({ required: true })
defineProps<{ label: string }>()
const pad = ref<SVGSVGElement | null>(null)
/** The finger that draws; others (a resting palm) are ignored meanwhile. */
let pointer: number | null = null

/** Points closer together than this add nothing to the line. */
const MIN_STEP = 8
function point(e: PointerEvent): [number, number] {
  const box = pad.value!.getBoundingClientRect()
  const part = (value: number, size: number, max: number) => Math.max(0, Math.min(max, Math.round(value / size * max)))
  return [part(e.clientX - box.left, box.width, PAD.width), part(e.clientY - box.top, box.height, PAD.height)]
}
function start(e: PointerEvent) {
  if (pointer !== null || e.button !== 0) return
  pointer = e.pointerId
  pad.value!.setPointerCapture(e.pointerId)
  strokes.value = [...strokes.value, [point(e)]]
}
function move(e: PointerEvent) {
  if (e.pointerId !== pointer) return
  const stroke = [...strokes.value.at(-1)!]
  // The browser bundles fast movements into one event; all of them make the line smooth.
  const events = e.getCoalescedEvents?.() ?? []
  for (const part of events.length > 0 ? events : [e]) {
    const next = point(part)
    const last = stroke.at(-1)!
    if (Math.hypot(next[0] - last[0], next[1] - last[1]) >= MIN_STEP) stroke.push(next)
  }
  strokes.value = [...strokes.value.slice(0, -1), stroke]
}
function end(e: PointerEvent) {
  if (e.pointerId === pointer) pointer = null
}
/** A single point (an i-dot) would be invisible, so it becomes a tiny line. */
const line = (stroke: Stroke) => (stroke.length === 1 ? [...stroke, [stroke[0]![0] + 1, stroke[0]![1]]] : stroke).map(p => p.join(',')).join(' ')
</script>

<template>
  <div class="space-y-1">
    <svg
      ref="pad"
      :viewBox="`0 0 ${PAD.width} ${PAD.height}`"
      class="signature-pad block aspect-[3/1] w-full touch-none select-none rounded-lg border-2 border-dashed border-accented bg-elevated/30 text-highlighted"
      role="img"
      :aria-label="label"
      @pointerdown.prevent="start"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="end"
    >
      <line x1="150" y1="800" x2="2850" y2="800" stroke="currentColor" stroke-width="6" opacity="0.25" />
      <polyline v-for="(s, i) in strokes" :key="i" :points="line(s)" fill="none" stroke="currentColor" stroke-width="20" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <div class="flex items-center justify-between gap-2 text-xs text-muted">
      <span>Mit dem Finger oder Stift unterschreiben. Im Querformat ist mehr Platz.</span>
      <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-eraser" :disabled="strokes.length === 0" @click="strokes = []">
        Löschen
      </UButton>
    </div>
  </div>
</template>
