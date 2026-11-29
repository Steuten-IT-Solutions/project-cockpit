<script setup lang="ts">
// Looks like a search field, opens the search window (GlobalSearch) when clicked. A real input
// would only duplicate the window's own field; this way typing always happens in one place.
defineProps<{ large?: boolean }>()
const open = useSearchWindow()
</script>

<template>
  <button
    type="button"
    class="flex w-full items-center gap-2 rounded-lg border border-primary/40 bg-elevated/40 text-left text-muted transition hover:border-primary hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
    :class="large ? 'px-4 py-3 text-base' : 'px-3 py-1.5 text-sm'"
    aria-label="Suchen (Strg+K)"
    @click="open = true"
  >
    <UIcon name="i-lucide-search" class="size-5 shrink-0" />
    <span class="min-w-0 flex-1 truncate">Kunde, Rechnung, Beleg suchen …</span>
    <span v-if="!large" class="hidden items-center gap-0.5 md:flex">
      <UKbd value="meta" />
      <UKbd value="K" />
    </span>
  </button>
</template>
