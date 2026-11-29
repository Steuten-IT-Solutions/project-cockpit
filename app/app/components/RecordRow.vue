<script setup lang="ts">
// One record in a list (an invoice, a quote, an incoming invoice): an icon in the colour of its
// state, the title and a detail line, and on the right the amount above the state. Built for
// phones first: nothing wraps into a second row, long text is cut with "…".
type Color = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'primary'
defineProps<{ to: string, icon: string, color: Color, highlighted?: boolean }>()
defineEmits<{ click: [] }>()

const TILE: Record<Color, string> = {
  neutral: 'bg-elevated text-muted',
  info: 'bg-info/15 text-info',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning',
  error: 'bg-error/15 text-error',
  primary: 'bg-primary/15 text-primary',
}
</script>

<template>
  <NuxtLink
    :to="to"
    class="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 transition hover:bg-elevated/50"
    :class="highlighted ? 'bg-primary/10 ring-1 ring-primary/40' : ''"
    @click="$emit('click')"
  >
    <span class="grid size-9 shrink-0 place-items-center rounded-lg" :class="TILE[color]" aria-hidden="true">
      <UIcon :name="icon" class="size-[18px]" />
    </span>
    <span class="min-w-0 flex-1 text-sm">
      <span class="block truncate"><slot /></span>
      <span class="block truncate text-xs text-muted"><slot name="detail" /></span>
    </span>
    <span class="flex shrink-0 flex-col items-end gap-1 text-sm">
      <slot name="aside" />
    </span>
  </NuxtLink>
</template>
