<script setup lang="ts">
// Header of a card that folds: the title with a chevron, badges on the right (default slot).
// The card itself shows its body only while `open` is true.
defineProps<{ title: string, open: boolean }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button" class="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 text-left"
    :aria-expanded="open" @click="$emit('toggle')">
    <h2 class="flex items-center gap-1 font-semibold text-highlighted">
      <UIcon :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" class="size-4 text-muted" />
      {{ title }}
    </h2>
    <span class="flex flex-wrap gap-1">
      <slot />
    </span>
  </button>
</template>
