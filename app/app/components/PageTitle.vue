<script setup lang="ts">
import { navIcon } from '#shared/lib/navigation'

// The heading of a page with the icon of its area (the same icon as in the sidebar), so every
// page is recognisable at a glance. A page may pass its own icon.
const props = defineProps<{ icon?: string }>()
const route = useRoute()
const shown = computed(() => props.icon ?? navIcon(route.path))
</script>

<template>
  <h1 class="flex items-center gap-3 text-2xl font-semibold text-highlighted">
    <span v-if="shown" class="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary" aria-hidden="true">
      <UIcon :name="shown" class="size-5" />
    </span>
    <span class="min-w-0 break-words"><slot /></span>
  </h1>
</template>
